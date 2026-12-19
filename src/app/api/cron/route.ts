/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import {
  clearConfigCache,
  getAdultApiSites,
  getAvailableApiSites,
  getConfig,
  mergeLatestConfig,
  refineConfig,
} from '@/lib/config';
import { fetchDecodedConfigSubscription } from '@/lib/config-subscription';
import { verifyCronAuth } from '@/lib/cron-auth';
import { db } from '@/lib/db';
import { aggregateGuestHomeRows } from '@/lib/guest-home.server';
import { getGuestSources } from '@/lib/guest-source';
import {
  getLiveRefreshIntervalMs,
  refreshEnabledLiveChannels,
} from '@/lib/live';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { markRequestScoped } from '@/lib/request-scope';
import {
  probeSourceCapabilities,
  type SourceWarmTarget,
  warmSourceBrowserSources,
} from '@/lib/source-browser.server';

// 强制动态渲染，避免在构建时预生成
// 同一实例内避免重入，跨实例配置写入由版本比较保护。
let isRunning = false;

export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = verifyCronAuth(request);
  if (!auth.ok) {
    console.warn(`已拦截未授权的 cron 调用: ${auth.message}`);
    return NextResponse.json(
      { success: false, message: auth.message },
      { status: auth.status },
    );
  }

  if (isRunning) {
    return NextResponse.json({
      success: false,
      message: 'Cron job already running',
      timestamp: new Date().toISOString(),
    });
  }

  const only = request.nextUrl.searchParams.get('only');
  const force = request.nextUrl.searchParams.get('force') === '1';
  isRunning = true;
  try {
    clearConfigCache();
    const timestamp = new Date().toISOString();
    if (only === 'source-probe') {
      const probe = await runSourceCapabilityProbe({
        skipThrottle: true,
        ignoreCooldown: force,
      });
      const success = probe?.writeFailed === 0 && !probe.listWriteFailed;
      return NextResponse.json(
        { success, task: only, ignoreCooldown: force, probe, timestamp },
        { status: success ? 200 : 503 },
      );
    }
    if (only === 'guest-home-rows') {
      const rows = await aggregateGuestHomeRows({ requireCacheWrite: true });
      return NextResponse.json({
        success: true,
        task: only,
        rowCount: rows.length,
        timestamp,
      });
    }
    const result = await cronJob(force);
    const success = result.failedTasks.length === 0;
    return NextResponse.json(
      {
        success,
        message: success
          ? 'Cron job executed successfully'
          : 'Cron job partially failed',
        ...result,
        timestamp,
      },
      { status: success ? 200 : 503 },
    );
  } catch (error) {
    console.error('Cron job failed:', error);
    return NextResponse.json(
      {
        success: false,
        task: only,
        error: error instanceof Error ? error.message : 'Unknown error',
        message: 'Cron job failed',
        timestamp: new Date().toISOString(),
      },
      { status: 500 },
    );
  } finally {
    isRunning = false;
  }
}

async function cronJob(force: boolean) {
  const failedTasks: string[] = [];
  async function run<T>(name: string, task: () => Promise<T>) {
    try {
      return await task();
    } catch (error) {
      failedTasks.push(name);
      console.error('定时任务失败', name, error);
    }
  }
  await run('cleanup', cleanupInactiveUsers);
  await run('subscription', refreshConfig);
  const [probe, live] = await Promise.all([
    (async () => {
      const summary = await run('source-probe', () =>
        runSourceCapabilityProbe({
          skipThrottle: force,
          ignoreCooldown: force,
        }),
      );
      if (summary?.writeFailed || summary?.listWriteFailed)
        failedTasks.push('source-probe');
      if (failedTasks.includes('source-probe') && !summary?.written)
        return summary;
      await run('warm', warmSourceBrowserCache);
      await run('guest-home-rows', () =>
        aggregateGuestHomeRows({ requireCacheWrite: true }),
      );
      return summary;
    })(),
    run('live', () =>
      refreshAllLiveChannels({ skipThrottle: force, ignoreCooldown: force }),
    ),
  ]);
  if (live?.failedCount) failedTasks.push('live');
  return { probe, live, failedTasks };
}

async function warmSourceBrowserCache() {
  const [adultSites, guestSources] = await Promise.all([
    getAdultApiSites(),
    getGuestSources(),
  ]);
  const targets: SourceWarmTarget[] = adultSites.map((source) => ({
    source,
    isAdult: true,
  }));
  for (const source of guestSources) {
    targets.push({
      source,
      isAdult: false,
      maxWarmCategories: 4,
    });
  }
  if (targets.length === 0) return;
  await warmSourceBrowserSources(targets);
}

// 能力核验节流闸门：留 5 分钟余量（55 分钟），避免与 start.js 精确 60 分钟 setInterval
// 碰撞导致前置任务稍快时隔一次跳过一次
const CAPABILITY_PROBE_INTERVAL_MS = 55 * 60 * 1000;
let lastCapabilityProbeAt = 0;

async function runSourceCapabilityProbe(options: {
  skipThrottle: boolean;
  ignoreCooldown?: boolean;
}) {
  if (
    !options.skipThrottle &&
    Date.now() - lastCapabilityProbeAt < CAPABILITY_PROBE_INTERVAL_MS
  ) {
    return;
  }

  // 所有源：片源库主模块 + 黄果模块 + 访客源集合（按键去重）
  const [mainSites, adultSites, guestSources] = await Promise.all([
    getAvailableApiSites(),
    getAdultApiSites(),
    getGuestSources(),
  ]);
  const targets: SourceWarmTarget[] = mainSites.map((source) => ({
    source,
  }));
  for (const source of adultSites) {
    targets.push({ source, isAdult: true });
  }
  for (const source of guestSources) {
    targets.push({ source });
  }
  const summary = await probeSourceCapabilities(targets, {
    ignoreCooldown: options.ignoreCooldown,
  });
  // 核验成功后再更新时间戳，避免中途抛错锁死下一轮重试
  if (!summary.writeFailed && !summary.listWriteFailed)
    lastCapabilityProbeAt = Date.now();
  return summary;
}

// 直播源定时刷新节流闸门：默认每 12 小时刷新一次（留 5 分钟余量，避免与 60 分钟 cron 碰撞），
// 避免每小时全量探活经分片代理产生大量失效源噪声；可通过 LIVE_REFRESH_INTERVAL_HOURS 覆盖。
const LIVE_REFRESH_KEY = 'live:last-refresh';

async function refreshAllLiveChannels(options?: {
  skipThrottle?: boolean;
  ignoreCooldown?: boolean;
}) {
  const intervalMs = Math.max(0, getLiveRefreshIntervalMs() - 5 * 60 * 1000);
  if (!options?.skipThrottle && intervalMs > 0) {
    const last = Number(await db.getCache(LIVE_REFRESH_KEY));
    if (last > 0 && Date.now() - last < intervalMs) return;
  }
  const config = await getConfig();
  const summary = await refreshEnabledLiveChannels(config, {
    ignoreCooldown: options?.ignoreCooldown,
  });
  if (summary.totalCount > 0 && !summary.failedCount && intervalMs > 0) {
    await db.setCache(
      LIVE_REFRESH_KEY,
      Date.now(),
      Math.ceil(intervalMs / 1000),
    );
  }
  return summary;
}

async function refreshConfig() {
  const { ConfigSubscribtion: subscription, ConfigFile } = await getConfig();
  if (!subscription?.URL || !subscription.AutoUpdate) return;
  const content = await fetchDecodedConfigSubscription(subscription.URL);
  JSON.parse(content);
  await mergeLatestConfig((current) => {
    // 下载期间用户可能已切换订阅地址或手动编辑配置。
    if (
      !current.ConfigSubscribtion?.AutoUpdate ||
      current.ConfigSubscribtion.URL !== subscription.URL ||
      current.ConfigFile !== ConfigFile
    )
      return;
    current.ConfigFile = content;
    current.ConfigSubscribtion.LastCheck = new Date().toISOString();
    refineConfig(current);
  });
}

async function cleanupInactiveUsers() {
  const config = await getConfig();

  // 清理策略：基于登入时间而不是播放记录
  // 删除条件：注册时间 >= X天 且 (从未登入 或 最后登入时间 >= X天)

  // 检查是否启用自动清理功能
  const autoCleanupEnabled =
    config.UserConfig?.AutoCleanupInactiveUsers ?? false;
  const inactiveUserDays = config.UserConfig?.InactiveUserDays ?? 7;

  if (!autoCleanupEnabled) {
    return;
  }

  const allUsers = [...config.UserConfig.Users];

  const envUsername = process.env.USERNAME;

  const cutoffTime = Date.now() - inactiveUserDays * 24 * 60 * 60 * 1000;

  const deletedUsers = new Set<string>();
  let failures = 0;

  for (const user of allUsers) {
    try {
      // 跳过管理员和owner用户
      if (user.role === 'admin' || user.role === 'owner') {
        continue;
      }

      // 跳过环境变量中的用户
      if (user.username === envUsername) {
        continue;
      }

      const userCreatedAt = user.createdAt || Date.now(); // 如果没有创建时间，使用当前时间（不会被删除）

      // 先基于时间进行预筛选，避免不必要的数据库调用
      const isOldEnough = userCreatedAt < cutoffTime;

      if (!isOldEnough) {
        continue;
      }

      // 只对时间符合的用户进行数据库检查
      let userExists = true;
      try {
        userExists = (await withAbortableTimeout(
          async () => db.checkUserExist(user.username),
          5000,
        )) as boolean;
      } catch (err) {
        failures++;
        console.error(`  ❌ 检查用户存在状态失败: ${err}, 跳过该用户`);
        continue;
      }

      if (!userExists) {
        continue;
      }

      // 获取用户统计信息（5秒超时）
      let userStats;
      try {
        userStats = (await withAbortableTimeout(
          async () => db.getUserPlayStat(user.username),
          5000,
        )) as {
          lastLoginTime?: number;
          firstLoginTime?: number;
          loginCount?: number;
          [key: string]: any;
        };
      } catch (err) {
        failures++;
        console.error(`  ❌ 获取用户统计失败: ${err}, 跳过该用户`);
        continue;
      }

      // 检查是否满足删除条件：基于登入时间而不是播放记录
      const lastLoginTime =
        userStats.lastLoginTime ||
        userStats.lastLoginDate ||
        userStats.firstLoginTime ||
        0;
      const hasNeverLoggedIn =
        lastLoginTime === 0 || (userStats.loginCount || 0) === 0;
      const loginTooOld = lastLoginTime > 0 && lastLoginTime < cutoffTime;

      // 删除条件：注册时间够久 且 (从未登入 或 最后登入时间超过阈值)
      const shouldDelete = isOldEnough && (hasNeverLoggedIn || loginTooOld);

      if (shouldDelete) {
        // 从数据库删除用户数据
        await db.deleteUser(user.username);

        deletedUsers.add(user.username);
      }
    } catch (err) {
      failures++;
      console.error(`❌ 处理用户 ${user.username} 时出错:`, err);
    }
  }

  if (deletedUsers.size) {
    await mergeLatestConfig((current) => {
      current.UserConfig.Users = current.UserConfig.Users.filter(
        (user) => !deletedUsers.has(user.username),
      );
    });
  }
  if (failures) throw new Error('部分用户的清理检查失败');
}
