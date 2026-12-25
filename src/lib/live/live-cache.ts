import { createHash } from 'node:crypto';

import type { AdminConfig } from '@/lib/admin.types';
import { mergeLatestConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { cacheSeconds, managed } from '@/lib/deployment.server';
import { resolveSegmentProxy } from '@/lib/live-proxy';

import { LIVE_DEFAULT_UA, type LiveSnapshot, type LiveSource } from './types';

const LIVE_CACHE_SECONDS = 26 * 60 * 60;
const LOCAL_CACHE_MS = 60_000;
const MAX_LOCAL_CHANNELS = 100;

const localChannels = new Map<
  string,
  { snapshot: LiveSnapshot; until: number }
>();

export function liveFingerprint(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value))
    .digest('hex')
    .slice(0, 24);
}

export function sourceFingerprint(
  source: LiveSource,
  config: AdminConfig,
): string {
  return liveFingerprint([
    source.url,
    source.ua || LIVE_DEFAULT_UA,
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

export function liveCacheKey(key: string): string {
  return `live:channels:${key}`;
}

export function getLocalChannel(key: string): {
  snapshot: LiveSnapshot;
  until: number;
} | null {
  return localChannels.get(key) ?? null;
}

export function setLocalChannel(key: string, snapshot: LiveSnapshot): void {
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

export function clearLiveMemory(): void {
  localChannels.clear();
}

export async function deleteCachedLiveChannels(key: string): Promise<void> {
  localChannels.delete(key);
  await db.deleteCache(liveCacheKey(key)).catch(() => undefined);
}

export async function readLiveSnapshot(
  key: string,
  identity: string,
): Promise<LiveSnapshot | null> {
  const local = localChannels.get(key);
  if (
    local &&
    local.until > Date.now() &&
    local.snapshot.fingerprint === identity
  ) {
    return local.snapshot;
  }
  const stored: LiveSnapshot | null = await db.getCache(liveCacheKey(key));
  if (
    stored?.fingerprint !== identity ||
    !Array.isArray(stored.data?.channels)
  ) {
    return null;
  }
  setLocalChannel(key, stored);
  return stored;
}

export async function saveLiveSnapshot(
  key: string,
  snapshot: LiveSnapshot,
): Promise<void> {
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

export async function saveChannelCounts(sources: LiveSource[]): Promise<void> {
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
