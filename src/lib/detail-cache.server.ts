import { readPublished } from './cache-pool.server';
import type { ApiSite } from './config';
import { db } from './db';
import { dedupeInFlight } from './dedupe-in-flight';
import { cacheSeconds, digest, policy } from './deployment.server';
import { getDetailFromApi } from './downstream';
import type { SearchResult } from './types';

interface Entry {
  data: SearchResult;
  written: number;
}
const memory = new Map<string, Entry>();
const pending = new Map<string, Promise<Entry>>();
const maxMemoryMs = 600000;
export function detailKind(data: SearchResult) {
  if (/完结|已完|全\s*\d+\s*集|大结局/.test(data.remarks ?? ''))
    return 'finished';
  if (/更新至|连载|更新中|周更|日更/.test(data.remarks ?? '')) return 'ongoing';
  if (/电影|片$/.test(data.type_name ?? '')) return 'finished';
  return 'unknown';
}
export function detailKey(site: ApiSite, id: string) {
  return (
    'detail:' +
    digest(JSON.stringify([site.key, site.api, site.name, site.detail, id]))
  );
}
export function clearDetails() {
  memory.clear();
  pending.clear();
}
function remember(key: string, entry: Entry) {
  memory.delete(key);
  memory.set(key, entry);
  if (memory.size > 1000) memory.delete(memory.keys().next().value!);
}
export async function readDetail(site: ApiSite, id: string, force = false) {
  const key = detailKey(site, id);
  const { ttl } = await policy();
  const valid = (entry: Entry | undefined | null): entry is Entry =>
    !!entry?.data?.episodes?.length &&
    Date.now() - entry.written < ttl[detailKind(entry.data)] * 1000;
  if (!force) {
    const hit = memory.get(key);
    if (valid(hit) && Date.now() - hit.written < maxMemoryMs) return hit;
    const stored: Entry | null = await db.getCache(key);
    const entry = valid(stored) ? stored : await readPublished<Entry>(key);
    if (valid(entry)) {
      remember(key, entry);
      return entry;
    }
  }
  return dedupeInFlight(pending, key, async () => {
    const data = await getDetailFromApi(site, id);
    if (!data?.episodes?.some((url) => url?.trim()))
      throw new Error('片源未返回有效播放地址');
    const entry = { data, written: Date.now() };
    const { ttl, retention } = await cacheSeconds(detailKind(data));
    if (ttl) {
      remember(key, entry);
      await db.setCache(key, entry, retention).catch(() => undefined);
    } else if (force) {
      memory.delete(key);
      await db.deleteCache(key).catch(() => undefined);
    }
    return entry;
  });
}
