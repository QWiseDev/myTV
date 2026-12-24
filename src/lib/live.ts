import { createHash } from 'node:crypto';

import { runWithConcurrency } from '@/lib/concurrency';
import { getConfig, mergeLatestConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { readResponseTextWithLimit, safeFetch } from '@/lib/url-safety';

import type { AdminConfig } from './admin.types';
import { readPublished } from './cache-pool.server';
import { dedupeInFlight } from './dedupe-in-flight';
import { cacheSeconds, canCompute, managed, policy } from './deployment.server';
import { filterAliveChannels, runChannelSpeedTest } from './live-health';
import { buildFetchViaProxyUrl, resolveSegmentProxy } from './live-proxy';

export { getBaseUrl, resolveUrl } from './url-resolve';

const defaultUA = 'AptvPlayer/1.4.10';
const LIVE_M3U_FETCH_TIMEOUT_MS = 15_000;
const inFlightLiveRefreshes = new Map<string, Promise<LiveChannels>>();
type LiveSource = NonNullable<AdminConfig['LiveConfig']>[number];
const LIVE_CACHE_SECONDS = 26 * 60 * 60;
const LOCAL_CACHE_MS = 60_000;

export function getLiveRefreshIntervalMs() {
  const parsed = parseFloat(process.env.LIVE_REFRESH_INTERVAL_HOURS || '12');
  const hours = Number.isFinite(parsed) && parsed >= 0 ? parsed : 12;
  return hours * 60 * 60 * 1000;
}

export interface LiveChannels {
  channelNumber: number;
  channels: {
    id: string;
    legacyId?: string;
    tvgId: string;
    name: string;
    logo: string;
    group: string;
    url: string;
    /** 最近一次测速的下载速度 KB/s（0 = 死链） */
    speed?: number;
  }[];
  epgUrl: string;
  epgs: {
    [key: string]: {
      start: string;
      end: string;
      title: string;
    }[];
  };
}

type LiveSnapshot = {
  fingerprint: string;
  data: LiveChannels;
  cooldowns: [string, number][];
  refreshedAt: number;
  epgRefreshedAt?: number;
};
const MAX_LOCAL_CHANNELS = 100;
const localChannels = new Map<
  string,
  { snapshot: LiveSnapshot; until: number }
>();

function setLocalChannel(key: string, snapshot: LiveSnapshot) {
  const now = Date.now();
  if (localChannels.has(key)) {
    localChannels.delete(key);
  } else if (localChannels.size >= MAX_LOCAL_CHANNELS) {
    for (const [entryKey, entry] of localChannels) {
      if (entry.until <= now) {
        localChannels.delete(entryKey);
      }
    }
    while (localChannels.size >= MAX_LOCAL_CHANNELS) {
      const oldestKey = localChannels.keys().next().value;
      if (oldestKey === undefined) break;
      localChannels.delete(oldestKey);
    }
  }
  localChannels.set(key, { snapshot, until: now + LOCAL_CACHE_MS });
}

function fingerprint(value: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(value))
    .digest('hex')
    .slice(0, 24);
}

function sourceFingerprint(source: LiveSource, config: AdminConfig) {
  return fingerprint([
    source.url,
    source.ua || defaultUA,
    source.epg,
    ...(managed()
      ? []
      : [
          resolveSegmentProxy(config),
          process.env.LIVE_HEALTH_CHECK,
          process.env.LIVE_HEALTH_DEAD_COOLDOWN_MS,
        ]),
  ]);
}

function liveCacheKey(key: string) {
  return 'live:channels:' + key;
}

export function clearLiveMemory() {
  localChannels.clear();
}

export async function deleteCachedLiveChannels(key: string) {
  localChannels.delete(key);
  await db.deleteCache(liveCacheKey(key)).catch(() => undefined);
}

async function readSnapshot(key: string, identity: string) {
  const local = localChannels.get(key);
  if (
    local &&
    local.until > Date.now() &&
    local.snapshot.fingerprint === identity
  )
    return local.snapshot;
  const stored: LiveSnapshot | null = await db.getCache(liveCacheKey(key));
  if (stored?.fingerprint !== identity || !Array.isArray(stored.data?.channels))
    return null;
  setLocalChannel(key, stored);
  return stored;
}

async function saveSnapshot(key: string, snapshot: LiveSnapshot) {
  const retention = managed()
    ? Math.max(
        LIVE_CACHE_SECONDS,
        (await cacheSeconds('live')).retention,
        (await cacheSeconds('epg')).retention,
      )
    : LIVE_CACHE_SECONDS;
  await db.setCache(liveCacheKey(key), snapshot, retention);
  setLocalChannel(key, snapshot);
}

async function saveChannelCounts(sources: LiveSource[]) {
  if (!sources.length) return;
  await mergeLatestConfig((current) => {
    for (const update of sources) {
      const target = current.LiveConfig?.find(
        (item) => item.key === update.key,
      );
      if (
        target &&
        !target.disabled &&
        target.url === update.url &&
        target.ua === update.ua
      ) {
        target.channelNumber = update.channelNumber;
      }
    }
  });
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
  const ua = liveInfo.ua || defaultUA;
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

  // 按测速结果重建缓存频道（附带速度字段），死链与慢源剔除
  const cached = { ...loaded };
  const speedByUrl = new Map(results.map((r) => [r.url, r.speedKBps]));
  const keptUrls = new Set(kept.map((r) => r.url));
  cached.channels = cached.channels
    .filter((c) => managed() || keptUrls.has(c.url))
    .map((c) => ({ ...c, speed: speedByUrl.get(c.url) }));
  if (managed())
    cached.channels.sort((a, b) => (b.speed ?? 0) - (a.speed ?? 0));
  cached.channelNumber = cached.channels.length;
  const identity = sourceFingerprint(liveInfo, config);
  const previous = await readSnapshot(sourceKey, identity);
  await saveSnapshot(sourceKey, {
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

  // 回写频道数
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
    const local = localChannels.get(key);
    return local?.snapshot.fingerprint === identity && local.until > Date.now()
      ? local.snapshot.data
      : null;
  }
  const data = await dedupeInFlight(
    inFlightLiveRefreshes,
    key + ':' + identity,
    async () => {
      const snapshot = await readSnapshot(key, identity);
      const interval = getLiveRefreshIntervalMs();
      if (
        !managed() &&
        snapshot &&
        (!interval || Date.now() - snapshot.refreshedAt < interval)
      )
        return snapshot.data;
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
    headers: { 'User-Agent': source.ua || defaultUA },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return null;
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
    : await readSnapshot(liveInfo.key, sourceFingerprint(liveInfo, config));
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
  const ua = liveInfo.ua || defaultUA;
  const ttl = managed() && !ignoreCooldown ? (await policy()).ttl : null;
  const lastGuide = previous?.epgRefreshedAt ?? previous?.refreshedAt ?? 0;
  const freshGuide = ttl && Date.now() - lastGuide < ttl.epg * 1000;
  if (ttl && previous && Date.now() - previous.refreshedAt < ttl.live * 1000) {
    if (!previous.data.epgUrl || freshGuide) return previous.data;
    // 节目单到期时复用原频道列表，不重复全量探活，也不延长频道有效期。
    const epgs = await readProgramGuide(previous.data, ua);
    if (!Object.keys(epgs).length) return previous.data;
    const data = { ...previous.data, epgs };
    await saveSnapshot(liveInfo.key, {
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
    throw new Error(`拉取直播源失败: HTTP ${response.status}`);
  }
  const data = await readResponseTextWithLimit(response, 10 * 1024 * 1024);
  const result = parseM3U(liveInfo.key, data);
  if (!result.channels.length) throw new Error('直播源未返回有效的频道列表');

  // 健康检查：并发探测频道地址，自动剔除死链。
  // 配置了独立分片代理时经其 /fetch 通道探测，使探活路径与真实播放路径一致
  // （主站探活通过但分片代理与源不通的频道，同样会被剔除）。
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
  if (!managed() && !aliveChannels.length)
    throw new Error('直播源没有可用频道');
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
    await saveSnapshot(liveInfo.key, snapshot);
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
      if (liveInfo.channelNumber !== nums)
        updates.push({ ...liveInfo, channelNumber: nums });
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

const MAX_EPG_BYTES = 32 * 1024 * 1024; // 32MB 上限，防止恶意/超大 EPG XML 触发 OOM
const MAX_EPG_LINE_CHARS = 64 * 1024;

function normalizeTvgId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-_\s财经高清卫视电视台]/g, '')
    .replace(/cctv(\d+)/g, 'cctv$1');
}

// 智能匹配 tvg-id 的函数
function createTvgIdMatcher(tvgIds: string[]) {
  const exactMatch = new Set(tvgIds);
  const normalizedMap = new Map<string, string>();

  // 创建标准化映射（建表与查询共用同一归一化规则）
  tvgIds.forEach((tvgId) => {
    const normalized = normalizeTvgId(tvgId);
    if (normalized) {
      normalizedMap.set(normalized, tvgId);
    }
  });

  return {
    // 精确匹配
    hasExact: (channelId: string) => exactMatch.has(channelId),

    // 智能匹配
    findMatch: (channelId: string): string | null => {
      // 1. 先尝试精确匹配
      if (exactMatch.has(channelId)) {
        return channelId;
      }

      // 2. 尝试标准化匹配
      const normalizedChannel = normalizeTvgId(channelId);
      if (!normalizedChannel) {
        return null;
      }

      const direct = normalizedMap.get(normalizedChannel);
      if (direct) {
        return direct;
      }

      // 部分匹配：处理常见的频道名称变体（如 北京卫视 <-> 北京）
      if (normalizedChannel.length >= 2) {
        for (const [normalizedTvg, originalTvg] of normalizedMap.entries()) {
          if (
            normalizedTvg.length >= 2 &&
            (normalizedTvg.includes(normalizedChannel) ||
              normalizedChannel.includes(normalizedTvg))
          ) {
            return originalTvg;
          }
        }
      }

      return null;
    },
  };
}

async function parseEpg(
  epgUrl: string,
  ua: string,
  tvgIds: string[],
): Promise<{
  [key: string]: {
    start: string;
    end: string;
    title: string;
  }[];
}> {
  if (!epgUrl) {
    return {};
  }

  // 创建智能匹配器
  const matcher = createTvgIdMatcher(tvgIds);
  const result: {
    [key: string]: { start: string; end: string; title: string }[];
  } = {};
  const channelMapping = new Map<string, string>(); // EPG频道ID -> M3U tvg-id 的映射

  try {
    const response = await safeFetch(epgUrl, {
      allowHttp: true,
      headers: {
        'User-Agent': ua,
      },
      // 添加超时设置
      signal: AbortSignal.timeout(30000), // 30秒超时
    });

    if (!response.ok) {
      return {};
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_EPG_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return {};
    }

    // 使用 ReadableStream 逐行处理，避免将整个文件加载到内存
    const reader = response.body?.getReader();
    if (!reader) {
      return {};
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let totalBytes = 0;
    let currentEpgChannelId = '';
    let currentMappedTvgId = '';
    let currentProgram: { start: string; end: string; title: string } | null =
      null;
    let shouldSkipCurrentProgram = false;

    const processLine = (line: string) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return;

      // 解析 <channel> 标签，建立映射关系
      if (trimmedLine.startsWith('<channel id="')) {
        const channelIdMatch = trimmedLine.match(/id="([^"]*)"/);
        if (channelIdMatch) {
          const epgChannelId = channelIdMatch[1];
          const matchedTvgId = matcher.findMatch(epgChannelId);

          if (matchedTvgId) {
            channelMapping.set(epgChannelId, matchedTvgId);
          }
        }
      }
      // 解析 <programme> 标签
      else if (trimmedLine.startsWith('<programme')) {
        // 提取 channel 属性（EPG中的频道ID）
        const channelMatch = trimmedLine.match(/channel="([^"]*)"/);
        currentEpgChannelId = channelMatch ? channelMatch[1] : '';

        // 查找对应的 M3U tvg-id
        currentMappedTvgId = channelMapping.get(currentEpgChannelId) || '';

        // 提取开始时间
        const startMatch = trimmedLine.match(/start="([^"]*)"/);
        const start = startMatch ? startMatch[1] : '';

        // 提取结束时间
        const endMatch = trimmedLine.match(/stop="([^"]*)"/);
        const end = endMatch ? endMatch[1] : '';

        if (currentMappedTvgId && start && end) {
          currentProgram = { start, end, title: '' };
          shouldSkipCurrentProgram = false;
        } else {
          shouldSkipCurrentProgram = true;
        }
      }
      // 解析 <title> 标签 - 只有在需要解析当前节目时才处理
      else if (
        trimmedLine.startsWith('<title') &&
        currentProgram &&
        !shouldSkipCurrentProgram &&
        currentMappedTvgId
      ) {
        // 处理带有语言属性的title标签，如 <title lang="zh">远方的家2025-60</title>
        const titleMatch = trimmedLine.match(
          /<title(?:\s+[^>]*)?>(.*?)<\/title>/,
        );
        if (titleMatch && currentProgram) {
          currentProgram.title = titleMatch[1];

          // 使用映射后的 M3U tvg-id 作为键
          if (!result[currentMappedTvgId]) {
            result[currentMappedTvgId] = [];
          }
          result[currentMappedTvgId].push({ ...currentProgram });

          currentProgram = null;
        }
      }
      // 处理 </programme> 标签
      else if (trimmedLine === '</programme>') {
        currentProgram = null;
        currentEpgChannelId = '';
        currentMappedTvgId = '';
        shouldSkipCurrentProgram = false; // 重置跳过标志
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.length > 0 && buffer.length <= MAX_EPG_LINE_CHARS) {
            processLine(buffer);
          }
          break;
        }

        totalBytes += value.byteLength;
        if (totalBytes > MAX_EPG_BYTES) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > MAX_EPG_LINE_CHARS && !buffer.includes('\n')) {
          break;
        }

        const lines = buffer.split('\n');
        // 保留最后一行（可能不完整）
        buffer = lines.pop() || '';

        for (const line of lines) {
          processLine(line);
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch {
    return {};
  }

  return result;
}

/**
 * 解析M3U文件内容，提取频道信息
 * @param m3uContent M3U文件的内容字符串
 * @returns 频道信息数组
 */
function parseM3U(sourceKey: string, m3uContent: string) {
  const channels: LiveChannels['channels'] = [];
  const identities = new Map<string, number>();

  const lines = m3uContent
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let tvgUrl = '';
  let channelIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 检查是否是 #EXTM3U 行，提取 tvg-url
    if (line.startsWith('#EXTM3U')) {
      // 支持两种格式：x-tvg-url 和 url-tvg
      const tvgUrlMatch = line.match(/(?:x-tvg-url|url-tvg)="([^"]*)"/);
      tvgUrl = tvgUrlMatch ? tvgUrlMatch[1].split(',')[0].trim() : '';
      continue;
    }

    // 检查是否是 #EXTINF 行
    if (line.startsWith('#EXTINF:')) {
      // 提取 tvg-id
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/);
      const tvgId = tvgIdMatch ? tvgIdMatch[1] : '';

      // 提取 tvg-name
      const tvgNameMatch = line.match(/tvg-name="([^"]*)"/);
      const tvgName = tvgNameMatch ? tvgNameMatch[1] : '';

      // 提取 tvg-logo
      const tvgLogoMatch = line.match(/tvg-logo="([^"]*)"/);
      const logo = tvgLogoMatch ? tvgLogoMatch[1] : '';

      // 提取 group-title
      const groupTitleMatch = line.match(/group-title="([^"]*)"/);
      const group = groupTitleMatch ? groupTitleMatch[1] : '无分组';

      // 提取标题（#EXTINF 行最后的逗号后面的内容）
      const titleMatch = line.match(/,([^,]*)$/);
      const title = titleMatch ? titleMatch[1].trim() : '';

      // 优先使用 tvg-name，如果没有则使用标题
      const name = title || tvgName || '';

      // 检查下一行是否是URL
      if (i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
        const url = lines[i + 1];

        // 只有当有名称和URL时才添加到结果中
        if (name && url) {
          const id = fingerprint(
            tvgId.trim() ? ['tvg', tvgId.trim()] : ['name', group, name],
          );
          identities.set(id, (identities.get(id) ?? 0) + 1);
          channels.push({
            id,
            legacyId: sourceKey + '-' + channelIndex,
            tvgId,
            name,
            logo,
            group,
            url,
          });
          channelIndex++;
        }

        // 跳过下一行，因为已经处理了
        i++;
      }
    }
  }

  // 同一节目可能有多条线路，重排时用线路身份区分，旧序号仅用于兼容旧链接。
  const unique = new Map<string, LiveChannels['channels'][number]>();
  for (const channel of channels) {
    const suffix =
      identities.get(channel.id) === 1
        ? ''
        : '-' + fingerprint([channel.group, channel.name, channel.url]);
    channel.id = sourceKey + '-ch-' + channel.id + suffix;
    unique.set(channel.id, channel);
  }
  return { tvgUrl, channels: Array.from(unique.values()) };
}
