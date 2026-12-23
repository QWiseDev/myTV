/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import { poolKey, snapshotPointers, withPool } from '@/lib/cache-pool.server';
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
import type { TaskStatus } from '@/lib/deployment';
import {
  canCompute,
  deployment,
  managed,
  policy,
  withLease,
} from '@/lib/deployment.server';
import {
  aggregateGuestHomeRows,
  readCachedGuestHomeRows,
} from '@/lib/guest-home.server';
import { getGuestSources } from '@/lib/guest-source';
import {
  getLiveRefreshIntervalMs,
  refreshEnabledLiveChannels,
} from '@/lib/live';
import { withAbortableTimeout } from '@/lib/promise-timeout';
import { markRequestScoped } from '@/lib/request-scope';
import { publishCurrentData } from '@/lib/snapshot-publisher.server';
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

  if (!(await canCompute(true)))
    return NextResponse.json(
      { success: false, message: '此节点未获调度权限' },
      { status: 403 },
    );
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
    if (!managed()) return await execute(only, force);
    const response = await withLease('cron', async () => {
      const config = await deployment(true);
      if (!(await canCompute()))
        return NextResponse.json({ success: false }, { status: 403 });
      const core = db.coreStorage();
      const tasks = await core.readDeploymentHash<TaskStatus>('tasks');
      const task =
        only === 'source-probe' || only === 'guest-home-rows' ? only : 'all';
      const cycle = Math.floor(Date.now() / (config.intervalMinutes * 60000));
      const previous = tasks[task];
      if (!force && previous?.cycle === cycle) {
        const pointers = await snapshotPointers();
        const needsSnapshot =
          task === 'all' &&
          config.pool.some(
            (instance) =>
              instance.enabled &&
              (instance.id === config.active ||
                instance.id === config.standby) &&
              !pointers[poolKey(instance)],
          );
        if (!needsSnapshot)
          return NextResponse.json({ success: true, skipped: true });
        await publishCurrentData();
        return NextResponse.json({ success: true, repaired: true });
      }
      try {
        if (
          !config.active &&
          ((await policy()).cache === 'pool' ||
            ((await policy()).cache === 'env' &&
              process.env.CACHE_STORAGE_TYPE === 'upstash-pool'))
        )
          throw new Error('缓存池未就绪');
        if (config.active) await withPool(({ redis }) => redis.ping());
        const result = await execute(only, force, { tasks, cycle });
        if (!result.ok) {
          const body = await result.clone().json();
          await core.writeDeploymentField('tasks', task, {
            ...previous,
            failure: body.failedTasks?.join('、') || '任务执行失败',
          });
          return result;
        }
        if (task === 'all') await publishCurrentData();
        await core.writeDeploymentField('tasks', task, {
          success: Date.now(),
          cycle,
        });
        return result;
      } catch (error) {
        await core.writeDeploymentField('tasks', task, {
          ...previous,
          failure: '缓存池不可用或快照未完整发布',
        });
        throw error;
      }
    });
    return response ?? NextResponse.json({ success: true, skipped: true });
  } catch {
    return NextResponse.json(
      { success: false, message: '调度或快照发布失败' },
      { status: 503 },
    );
  } finally {
    isRunning = false;
  }
}
interface Schedule {
  tasks: Record<string, TaskStatus>;
  cycle: number;
}
async function execute(
  only: string | null,
  force: boolean,
  schedule?: Schedule,
) {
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
    const result = await cronJob(force, schedule);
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
  }
}

async function cronJob(force: boolean, schedule?: Schedule) {
  const failedTasks: string[] = [];
  // 每项独立记录成功周期，发布失败后重试可直接复用已完成的探测与预热。
  async function run<T>(
    name: string,
    task: () => Promise<T>,
    failed?: (value: T) => boolean,
  ) {
    const previous = schedule?.tasks[name];
    if (!force && schedule && previous?.cycle === schedule.cycle) return;
    try {
      const result = await task();
      if (failed?.(result)) failedTasks.push(name);
      else if (schedule)
        await db.coreStorage().writeDeploymentField('tasks', name, {
          success: Date.now(),
          cycle: schedule.cycle,
        });
      return result;
    } catch (error) {
      failedTasks.push(name);
      console.error('定时任务失败', name, error);
    } finally {
      if (schedule && failedTasks.includes(name))
        await db.coreStorage().writeDeploymentField('tasks', name, {
          ...previous,
          failure: '任务执行失败',
        });
    }
  }
  await run('cleanup', cleanupInactiveUsers);
  await run('subscription', refreshConfig);
  const [probe, live] = await Promise.all([
    (async () => {
      const summary = await run(
        'source-probe',
        () =>
          runSourceCapabilityProbe({
            skipThrottle: force,
            ignoreCooldown: force,
          }),
        (value) => Boolean(value?.writeFailed || value?.listWriteFailed),
      );
      if (failedTasks.includes('source-probe') && !summary?.written)
        return summary;
      await run('warm', warmSourceBrowserCache);
      await run('guest-home-rows', async () => {
        const previous =
          managed() && !force ? await readCachedGuestHomeRows() : null;
        if (previous?.rows.length && previous.freshUntil > Date.now()) return;
        await aggregateGuestHomeRows({ requireCacheWrite: true });
      });
      return summary;
    })(),
    run(
      'live',
      () =>
        refreshAllLiveChannels({ skipThrottle: force, ignoreCooldown: force }),
      (value) => Boolean(value?.failedCount),
    ),
  ]);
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
    !managed() &&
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
  // 多节点按各直播源独立判断频道、节目单是否到期。
  const intervalMs = managed()
    ? 0
    : Math.max(0, getLiveRefreshIntervalMs() - 5 * 60 * 1000);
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

  const eligibleUsers = allUsers.filter((user) => {
    // 跳过管理员、owner 与环境变量中的用户
    if (
      user.role === 'admin' ||
      user.role === 'owner' ||
      user.username === envUsername
    ) {
      return false;
    }
    const userCreatedAt = user.createdAt || Date.now();
    // 先基于注册时间进行预筛选，避免不必要的数据库调用
    return userCreatedAt < cutoffTime;
  });

  const CLEANUP_BATCH_SIZE = 6;
  for (let i = 0; i < eligibleUsers.length; i += CLEANUP_BATCH_SIZE) {
    const batch = eligibleUsers.slice(i, i + CLEANUP_BATCH_SIZE);
    await Promise.all(
      batch.map(async (user) => {
        try {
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
            return;
          }

          if (!userExists) {
            return;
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
            return;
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
          if (hasNeverLoggedIn || loginTooOld) {
            // 从数据库删除用户数据
            await db.deleteUser(user.username);
            deletedUsers.add(user.username);
          }
        } catch (err) {
          failures++;
          console.error(`❌ 处理用户 ${user.username} 时出错:`, err);
        }
      }),
    );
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
