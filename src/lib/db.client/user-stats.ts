'use client';

import { cacheManager } from './cache-manager';
import { fetchFromApi, fetchWithAuth, type UserStats } from './core';
import { getAllPlayRecords } from './play-records';
import { getAuthInfoFromBrowserCookie } from '../auth';
import type { PlayRecord } from '../types';

// ---------------- 用户统计相关 API ----------------

export { calculateRegistrationDays } from '../date-utils';

/**
 * 获取用户统计数据
 * 数据库存储模式下使用混合缓存策略：优先返回缓存数据，后台异步同步最新数据
 */
export async function getUserStats(forceRefresh = false): Promise<UserStats> {
  try {
    // 如果强制刷新，清除缓存
    if (forceRefresh) {
      const authInfo = getAuthInfoFromBrowserCookie();
      if (authInfo?.username) {
        cacheManager.clearUserCache(authInfo.username);
      }
    }

    // 使用混合缓存策略
    // 先尝试从缓存获取
    const cached = cacheManager.getCachedUserStats();
    if (cached && !forceRefresh) {
      // 后台异步更新
      fetchFromApi<UserStats>('/api/user/my-stats')
        .then((freshData) => {
          if (JSON.stringify(cached) !== JSON.stringify(freshData)) {
            cacheManager.cacheUserStats(freshData);
            window.dispatchEvent(
              new CustomEvent('userStatsUpdated', {
                detail: freshData,
              }),
            );
          }
        })
        .catch((err) => {
          console.warn('后台同步用户统计数据失败:', err);
        });

      return cached;
    }

    // 缓存为空或强制刷新，从服务器获取
    try {
      const freshData = await fetchFromApi<UserStats>('/api/user/my-stats');
      cacheManager.cacheUserStats(freshData);
      return freshData;
    } catch (error) {
      console.error('获取用户统计数据失败:', error);

      // 如果服务器请求失败，检查是否有缓存的统计数据
      const cachedStats = cacheManager.getCachedUserStats();
      if (cachedStats) {
        return cachedStats;
      }

      // 基于本地观看记录计算统计数据
      return await calculateStatsFromLocalData();
    }
  } catch (error) {
    console.error('获取用户统计数据失败:', error);
    return await calculateStatsFromLocalData();
  }
}

/**
 * 基于本地观看记录计算统计数据
 */
async function calculateStatsFromLocalData(): Promise<UserStats> {
  try {
    const playRecords = await getAllPlayRecords();
    const records = Object.values(playRecords);

    if (records.length === 0) {
      return {
        username: getAuthInfoFromBrowserCookie()?.username || 'unknown',
        totalWatchTime: 0,
        totalPlays: 0,
        lastPlayTime: 0,
        recentRecords: [],
        avgWatchTime: 0,
        mostWatchedSource: '',
        totalMovies: 0,
        firstWatchDate: Date.now(),
        lastUpdateTime: Date.now(),
      };
    }

    const totalWatchTime = records.reduce(
      (sum, record) => sum + record.play_time,
      0,
    );
    const totalMovies = new Set(
      records.map((r) => `${r.title}_${r.source_name}_${r.year}`),
    ).size;
    const firstWatchDate = Math.min(...records.map((r) => r.save_time || 0));
    const lastPlayTime = Math.max(...records.map((r) => r.save_time || 0));
    const totalPlays = records.length;

    // 计算最常观看的来源
    const sourceCounts = records.reduce(
      (acc, record) => {
        acc[record.source_name] = (acc[record.source_name] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>,
    );
    const mostWatchedSource =
      Object.entries(sourceCounts).sort(([, a], [, b]) => b - a)[0]?.[0] || '';

    // 获取最近的播放记录（最多10条），确保search_title字段存在
    const recentRecords = records
      .sort((a, b) => (b.save_time || 0) - (a.save_time || 0))
      .slice(0, 10)
      .map((record) => ({
        ...record,
        search_title: record.search_title || record.title, // 确保search_title有值
      }));

    const stats: UserStats = {
      username: getAuthInfoFromBrowserCookie()?.username || 'unknown',
      totalWatchTime,
      totalPlays,
      lastPlayTime,
      recentRecords,
      avgWatchTime: totalPlays > 0 ? totalWatchTime / totalPlays : 0,
      mostWatchedSource,
      totalMovies,
      firstWatchDate,
      lastUpdateTime: Date.now(),
    };

    // 缓存计算结果
    cacheManager.cacheUserStats(stats);

    return stats;
  } catch (error) {
    console.error('计算本地统计数据失败:', error);
    return {
      username: getAuthInfoFromBrowserCookie()?.username || 'unknown',
      totalWatchTime: 0,
      totalPlays: 0,
      lastPlayTime: 0,
      recentRecords: [],
      avgWatchTime: 0,
      mostWatchedSource: '',
      totalMovies: 0,
      firstWatchDate: Date.now(),
      lastUpdateTime: Date.now(),
    };
  }
}

/** 兼容旧调用方：进度保存后读取服务端派生统计，避免重复累计同一段进度。 */
export async function updateUserStats(_record: PlayRecord): Promise<void> {
  try {
    const stats = await fetchFromApi<UserStats>('/api/user/my-stats');
    cacheManager.cacheUserStats(stats);
    window.dispatchEvent(
      new CustomEvent('userStatsUpdated', { detail: stats }),
    );
  } catch (error) {
    console.error('刷新用户统计失败:', error);
  }
}

/**
 * 清除用户统计数据
 */
export async function clearUserStats(): Promise<void> {
  try {
    // 从服务器清除
    await fetchWithAuth('/api/user/my-stats', {
      method: 'DELETE',
    });

    // 清除本地缓存
    const authInfo = getAuthInfoFromBrowserCookie();
    if (authInfo?.username) {
      cacheManager.clearUserCache(authInfo.username);
    }

    // 触发统计数据清除事件
    window.dispatchEvent(
      new CustomEvent('userStatsUpdated', {
        detail: {
          username: getAuthInfoFromBrowserCookie()?.username || 'unknown',
          totalWatchTime: 0,
          totalPlays: 0,
          lastPlayTime: 0,
          recentRecords: [],
          avgWatchTime: 0,
          mostWatchedSource: '',
          totalMovies: 0,
          firstWatchDate: Date.now(),
          lastUpdateTime: Date.now(),
        },
      }),
    );
  } catch (error) {
    console.error('清除用户统计数据失败:', error);
    throw error;
  }
}
