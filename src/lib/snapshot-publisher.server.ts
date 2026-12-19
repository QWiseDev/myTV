import { publishSnapshots } from './cache-pool.server';
import { getAdultApiSites, getAvailableApiSites, getConfig } from './config';
import { db } from './db';
import { deployment, digest } from './deployment.server';
import { detailKey, readDetail } from './detail-cache.server';
import { getGuestSources } from './guest-source';
import {
  HOME_CRITICAL_MOVIES_DB_KEY,
  refreshHomeSnapshot,
} from './home-data.server';
import type { GuestHomeCategoryRow } from './source-browser-shared';

export async function publishCurrentData() {
  if (!(await deployment()).active) return;
  const [config, sites, adult, guests, categories, lists, home] =
    await Promise.all([
      getConfig(),
      getAvailableApiSites(),
      getAdultApiSites(),
      getGuestSources(),
      db.getCacheHash('source-browser:categories', true),
      db.getCacheHash('source-browser:lists', true),
      refreshHomeSnapshot(),
    ]);
  const data = new Map<string, unknown>([[HOME_CRITICAL_MOVIES_DB_KEY, home]]);
  const allowed = new Map(
    [...sites, ...adult, ...guests].map((site) => [site.key, digest(site.api)]),
  );
  const valid = Object.fromEntries(
    Object.entries(categories).filter(
      ([key, record]) =>
        allowed.has(key) &&
        record.fingerprint === allowed.get(key) &&
        record.data?.length,
    ),
  );
  if (allowed.size && !Object.keys(valid).length)
    throw new Error('缺少有效分类');
  data.set('categories', valid);
  const covered = new Set<string>();
  for (const [field, record] of Object.entries(lists)) {
    const [key, , page] = field.split('|');
    if (
      page === '1' &&
      Object.hasOwn(valid, key) &&
      record.fingerprint === allowed.get(key) &&
      record.data?.items?.length
    ) {
      data.set('list:' + field, record);
      covered.add(key);
    }
  }
  if (Object.keys(valid).some((key) => !covered.has(key)))
    throw new Error('缺少分类首屏');
  if (guests.length) {
    const guest = await db.getCache('guest-home-rows');
    if (!guest?.rows?.length) throw new Error('访客首页未就绪');
    data.set('guest-home-rows', guest);
    const items = (guest.rows as GuestHomeCategoryRow[])
      .map((row) => row.items[0])
      .filter(Boolean);
    for (const item of items) {
      const site = guests.find((source) => source.key === item.sourceKey);
      if (!site) throw new Error('访客源变更');
      data.set(detailKey(site, item.id), await readDetail(site, item.id));
    }
  }
  for (const live of config.LiveConfig ?? []) {
    if (live.disabled) continue;
    const key = 'live:channels:' + live.key;
    const snapshot = await db.getCache(key);
    if (!snapshot?.data?.channels?.length) throw new Error('直播频道未就绪');
    data.set(key, { ...snapshot, cooldowns: [] });
  }
  await publishSnapshots(data);
}
