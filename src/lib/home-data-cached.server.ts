import { cacheLife, cacheTag } from 'next/cache';

import { getServerInitialHomeData } from '@/lib/home-data.server';
import type { HomeData } from '@/lib/home-data-types';

import { managed } from './deployment.server';

/**
 * 基于 Next.js 16 Cache Components (`'use cache'`) 的首页公共首屏数据缓存层：
 * - 60s 内客户端直接命中 stale，300s 后台 SWR 刷新，1h 兜底过期；
 * - 底层仍复用 home-data.server 的 Redis/Kvrocks 跨实例持久化与超时熔断保护。
 */
export async function getCachedServerInitialHomeData(): Promise<HomeData> {
  return managed() ? getServerInitialHomeData() : readSingleNodeHome();
}
async function readSingleNodeHome() {
  'use cache';
  cacheLife({ stale: 60, revalidate: 300, expire: 3600 });
  cacheTag('home-initial-data');

  return getServerInitialHomeData();
}
