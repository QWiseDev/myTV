import { runWithConcurrency } from '@/lib/concurrency';
import { getConfig } from '@/lib/config';
import { readResponseTextWithLimit, safeFetch } from '@/lib/url-safety';

import type { AdminConfig } from './admin.types';
import { readPublished } from './cache-pool.server';
import { dedupeInFlight } from './dedupe-in-flight';
import { canCompute, managed, policy } from './deployment.server';
import { parseEpg } from './live/epg-parser';
import {
  clearLiveMemory,
  deleteCachedLiveChannels,
  getLocalChannel,
  liveCacheKey,
  readLiveSnapshot,
  saveChannelCounts,
  saveLiveSnapshot,
  setLocalChannel,
  sourceFingerprint,
} from './live/live-cache';
import { parseM3U } from './live/m3u-parser';
import {
  LIVE_DEFAULT_UA,
  type LiveChannels,
  type LiveSnapshot,
  type LiveSource,
} from './live/types';
import { filterAliveChannels, runChannelSpeedTest } from './live-health';
import { buildFetchViaProxyUrl, resolveSegmentProxy } from './live-proxy';

export type { LiveChannels };
export { clearLiveMemory, deleteCachedLiveChannels };
export { getBaseUrl, resolveUrl } from './url-resolve';

const LIVE_M3U_FETCH_TIMEOUT_MS = 15_000;
const inFlightLiveRefreshes = new Map<string, Promise<LiveChannels>>();

export function getLiveRefreshIntervalMs() {
  const parsed = parseFloat(process.env.LIVE_REFRESH_INTERVAL_HOURS || '12');
  const hours = Number.isFinite(parsed) && parsed >= 0 ? parsed : 12;
  return hours * 60 * 60 * 1000;
}

/**
 * 对指定直播源的全部频道测速（经分片代理通道，与播放路径一致），
 * 自动剔除死链与低于阈值的慢源，并回写缓存与配置中的频道数。
 */
export async function runSpeedTest(sourceKey: string): Promise<{
  key: string;
  name: string;
  total: number;
  kept: number;
  deadRemoved: number;
  slowRemoved: number;
  avgKBps: number;
} | null> {
  if (!(await canCompute())) throw new Error('禁止在此节点测速');
  const loaded = await getCachedLiveChannels(sourceKey);
  if (!loaded) {
    return null;
  }
  const config = await getConfig();
  const liveInfo = config.LiveConfig?.find((live) => live.key === sourceKey);
  if (!liveInfo) {
    return null;
  }
  const ua = liveInfo.ua || LIVE_DEFAULT_UA;
  const segProxy = resolveSegmentProxy(config);
  const { results, kept, slowRemoved, deadRemoved } = await runChannelSpeedTest(
    loaded.channels.map((c) => ({ name: c.name, url: c.url })),
    {
      ua,
      probeUrl: segProxy
        ? (url: string) => buildFetchViaProxyUrl(segProxy, url, ua)
        : undefined,
    },
  );

  const cached = { ...loaded };
  const speedByUrl = new Map(results.map((r) => [r.url, r.speedKBps]));
  const keptUrls = new Set(kept.map((r) => r.url));
  cached.channels = cached.channels
    .filter((c) => managed() || keptUrls.has(c.url))
    .map((c) => ({ ...c, speed: speedByUrl.get(c.url) }));
  if (managed()) {
    cached.channels.sort((a, b) => (b.speed ?? 0) - (a.speed ?? 0));
  }
  cached.channelNumber = cached.channels.length;
  const identity = sourceFingerprint(liveInfo, config);
  const previous = await readLiveSnapshot(sourceKey, identity);
  await saveLiveSnapshot(sourceKey, {
    fingerprint: identity,
    data: cached,
    cooldowns: previous?.cooldowns ?? [],
    refreshedAt: previous?.refreshedAt ?? Date.now(),
    epgRefreshedAt: previous?.epgRefreshedAt,
  });

  const keptSpeeds = kept.map((r) => r.speedKBps).filter((s) => s > 0);
  const avgKBps = keptSpeeds.length
    ? Math.round(keptSpeeds.reduce((a, b) => a + b, 0) / keptSpeeds.length)
    : 0;

  liveInfo.channelNumber = cached.channelNumber;
  await saveChannelCounts([liveInfo]);

  console.log(
    `[LIVE] ${liveInfo.name || sourceKey} 测速完成: 共 ${results.length}，剔除死链 ${deadRemoved}、慢源 ${slowRemoved}（阈值 ${parseInt(process.env.LIVE_SPEED_MIN_KBPS || '150', 10)}KB/s），保留 ${kept.length}，均速 ${avgKBps}KB/s`,
  );

  return {
    key: sourceKey,
    name: liveInfo.name || sourceKey,
    total: results.length,
    kept: kept.length,
    deadRemoved,
    slowRemoved,
    avgKBps,
  };
}

export async function getCachedLiveChannels(
  key: string,
): Promise<LiveChannels | null> {
  const config = await getConfig();
  const source = config.LiveConfig?.find(
    (item) => item.key === key && !item.disabled,
  );
  if (!source) return null;
  const identity = sourceFingerprint(source, config);
  if (managed() && !(await canCompute())) {
    const published = await readPublished<LiveSnapshot>(liveCacheKey(key));
    if (published?.fingerprint === identity && published.data.channels.length) {
      setLocalChannel(key, published);
      return published.data;
    }
    const local = getLocalChannel(key);
    return local?.snapshot.fingerprint === identity && local.until > Date.now()
      ? local.snapshot.data
      : null;
  }
  const data = await dedupeInFlight(
    inFlightLiveRefreshes,
    `${key}:${identity}`,
    async () => {
      const snapshot = await readLiveSnapshot(key, identity);
      const interval = getLiveRefreshIntervalMs();
      if (
        !managed() &&
        snapshot &&
        (!interval || Date.now() - snapshot.refreshedAt < interval)
      ) {
        return snapshot.data;
      }
      try {
        return await loadLiveChannels(source, config, snapshot, false, false);
      } catch (error) {
        if (snapshot?.data.channels.length) return snapshot.data;
        throw error;
      }
    },
  );
  return data.channelNumber ? data : null;
}

// 播放失败时仅重新获取选中源的 M3U，跳过整组频道探活和 EPG 聚合。
export async function refreshChannelAddress(key: string, id: string) {
  const source = (await getConfig()).LiveConfig?.find(
    (item) => item.key === key && !item.disabled,
  );
  if (!source) return null;
  const response = await safeFetch(source.url, {
    allowHttp: true,
    headers: { 'User-Agent': source.ua || LIVE_DEFAULT_UA },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const list = await readResponseTextWithLimit(response, 8 * 1024 * 1024);
  return (
    parseM3U(key, list).channels.find((channel) => channel.id === id) ?? null
  );
}

export async function refreshLiveChannels(
  liveInfo: LiveSource,
  options?: { ignoreCooldown?: boolean },
): Promise<number> {
  const config = await getConfig();
  if (!(await canCompute())) throw new Error('禁止在此节点刷新频道');
  const previous = options?.ignoreCooldown
    ? null
    : await readLiveSnapshot(liveInfo.key, sourceFingerprint(liveInfo, config));
  const data = await loadLiveChannels(
    liveInfo,
    config,
    previous,
    !!options?.ignoreCooldown,
    true,
  );
  return data.channelNumber;
}

async function readProgramGuide(data: LiveChannels, ua: string) {
  const ids = data.channels
    .map((channel) => channel.tvgId)
    .filter((id) => id?.trim());
  return parseEpg(
    data.epgUrl,
    ua,
    ids.length ? ids : data.channels.map((channel) => channel.name),
  );
}

async function loadLiveChannels(
  liveInfo: LiveSource,
  config: AdminConfig,
  previous: LiveSnapshot | null,
  ignoreCooldown: boolean,
  requireWrite: boolean,
): Promise<LiveChannels> {
  const ua = liveInfo.ua || LIVE_DEFAULT_UA;
  const ttl = managed() && !ignoreCooldown ? (await policy()).ttl : null;
  const lastGuide = previous?.epgRefreshedAt ?? previous?.refreshedAt ?? 0;
  const freshGuide = ttl && Date.now() - lastGuide < ttl.epg * 1000;
  if (ttl && previous && Date.now() - previous.refreshedAt < ttl.live * 1000) {
    if (!previous.data.epgUrl || freshGuide) return previous.data;
    const epgs = await readProgramGuide(previous.data, ua);
    if (!Object.keys(epgs).length) return previous.data;
    const data = { ...previous.data, epgs };
    await saveLiveSnapshot(liveInfo.key, {
      ...previous,
      data,
      epgRefreshedAt: Date.now(),
    });
    return data;
  }
  const response = await safeFetch(liveInfo.url, {
    allowHttp: true,
    headers: {
      'User-Agent': ua,
    },
    signal: AbortSignal.timeout(LIVE_M3U_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`拉取直播源失败: HTTP ${response.status}`);
  }
  const data = await readResponseTextWithLimit(response, 10 * 1024 * 1024);
  const result = parseM3U(liveInfo.key, data);
  if (!result.channels.length) throw new Error('直播源未返回有效的频道列表');

  const segProxy = resolveSegmentProxy(config);
  const cooldowns = new Map(previous?.cooldowns);
  const healthOpts = {
    ...(segProxy
      ? { probeUrl: (url: string) => buildFetchViaProxyUrl(segProxy, url, ua) }
      : {}),
    ignoreCooldown,
    cooldowns,
  };
  const {
    alive: aliveChannels,
    deadRemoved,
    cooldownSkipped,
  } = await filterAliveChannels(result.channels, ua, healthOpts);
  if (deadRemoved > 0) {
    const cooldownNote =
      cooldownSkipped > 0 ? `（冷却跳过 ${cooldownSkipped} 个）` : '';
    console.log(
      `[LIVE] ${liveInfo.name || liveInfo.key} 频道健康检查: 共 ${result.channels.length} 个，剔除失效 ${deadRemoved} 个${cooldownNote}，保留 ${aliveChannels.length} 个${segProxy ? '（经分片代理探测）' : ''}`,
    );
  }
  if (!managed() && !aliveChannels.length) {
    throw new Error('直播源没有可用频道');
  }
  const healthy = new Set(aliveChannels.map((item) => item.url));
  result.channels = managed()
    ? [
        ...aliveChannels,
        ...result.channels.filter((item) => !healthy.has(item.url)),
      ]
    : aliveChannels;

  const epgUrl = liveInfo.epg || result.tvgUrl;

  const channels: LiveChannels = {
    channelNumber: result.channels.length,
    channels: result.channels,
    epgUrl,
    epgs: {},
  };
  const sameGuide = previous && previous.data.epgUrl === epgUrl;
  const reuseGuide =
    sameGuide &&
    freshGuide &&
    previous.data.channels.length === channels.channels.length &&
    previous.data.channels.every(
      (channel, index) =>
        channel.tvgId === channels.channels[index].tvgId &&
        channel.name === channels.channels[index].name,
    );
  const epgs = reuseGuide
    ? previous.data.epgs
    : await readProgramGuide(channels, ua);
  const keepPrevious = sameGuide && (reuseGuide || !Object.keys(epgs).length);
  channels.epgs = keepPrevious ? previous.data.epgs : epgs;
  const snapshot = {
    fingerprint: sourceFingerprint(liveInfo, config),
    data: channels,
    epgRefreshedAt: keepPrevious ? lastGuide : Date.now(),
    cooldowns: Array.from(cooldowns.entries()),
    refreshedAt: Date.now(),
  };
  try {
    await saveLiveSnapshot(liveInfo.key, snapshot);
  } catch (error) {
    if (requireWrite) throw error;
    setLocalChannel(liveInfo.key, snapshot);
    console.warn('直播缓存写入失败', error);
  }
  return channels;
}

export async function refreshEnabledLiveChannels(
  config: AdminConfig,
  options?: { ignoreCooldown?: boolean },
): Promise<{
  totalCount: number;
  successCount: number;
  failedCount: number;
}> {
  const enabledSources = (config.LiveConfig || []).filter(
    (liveInfo) => !liveInfo.disabled,
  );
  const updates: LiveSource[] = [];
  let successCount = 0;
  let failedCount = 0;

  await runWithConcurrency(enabledSources, 6, async (liveInfo) => {
    try {
      const nums = await refreshLiveChannels(liveInfo, options);
      if (liveInfo.channelNumber !== nums) {
        updates.push({ ...liveInfo, channelNumber: nums });
      }
      liveInfo.channelNumber = nums;
      successCount++;
    } catch (error) {
      console.error(
        `刷新直播源失败 [${liveInfo.name || liveInfo.key}]:`,
        error,
      );
      failedCount++;
    }
  });

  await saveChannelCounts(updates);
  return {
    totalCount: enabledSources.length,
    successCount,
    failedCount,
  };
}
