import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { DatabaseCacheManager } from '@/lib/database-cache';
import { db } from '@/lib/db';
import { markRequestScoped } from '@/lib/request-scope';
import { clearSearchCache as clearInMemorySearchCache } from '@/lib/search-cache';

// 强制动态渲染，避免在构建时预生成
// 缓存统计接口
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const admin = await requireAdmin(request, {
    ownerOnly: true,
    forbiddenMessage: 'Forbidden: Owner access required',
  });
  if ('response' in admin) return admin.response;

  try {
    // 添加调试信息

    // 检查存储类型
    const storageType = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'redis';

    const stats = await getCacheStats();
    return NextResponse.json({
      success: true,
      data: stats,
      debug: {
        storageType,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error('获取缓存统计失败:', error);
    return NextResponse.json(
      {
        success: false,
        error: '获取缓存统计失败',
      },
      { status: 500 },
    );
  }
}

// 缓存清理接口
export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin(request, {
    ownerOnly: true,
    forbiddenMessage: 'Forbidden: Owner access required',
  });
  if ('response' in admin) return admin.response;

  const { searchParams } = new URL(request.url);
  const cacheType = searchParams.get('type'); // all, douban, tmdb, danmu, netdisk, youtube, search

  try {
    let clearedCount = 0;
    let message = '';

    switch (cacheType) {
      case 'douban':
        clearedCount = await DatabaseCacheManager.clearCacheByType('douban');
        message = `已清理 ${clearedCount} 个豆瓣缓存项`;
        break;

      case 'tmdb':
        clearedCount = await DatabaseCacheManager.clearCacheByType('tmdb');
        message = `已清理 ${clearedCount} 个TMDB缓存项`;
        break;

      case 'danmu':
        clearedCount = await DatabaseCacheManager.clearCacheByType('danmu');
        message = `已清理 ${clearedCount} 个弹幕缓存项`;
        break;

      case 'netdisk':
        clearedCount = await DatabaseCacheManager.clearCacheByType('netdisk');
        message = `已清理 ${clearedCount} 个网盘搜索缓存项`;
        break;

      case 'youtube':
        clearedCount = await DatabaseCacheManager.clearCacheByType('youtube');
        message = `已清理 ${clearedCount} 个YouTube搜索缓存项`;
        break;

      case 'search':
        clearedCount = await clearSearchCache();
        message = `已清理 ${clearedCount} 个搜索缓存项`;
        break;

      case 'expired':
        message = '过期缓存由数据库自动清理';
        break;

      case 'all':
        clearedCount = await clearAllCache();
        message = `已清理 ${clearedCount} 个缓存项`;
        break;

      default:
        return NextResponse.json(
          {
            success: false,
            error: '无效的缓存类型',
          },
          { status: 400 },
        );
    }

    return NextResponse.json({
      success: true,
      data: {
        clearedCount,
        message,
      },
    });
  } catch (error) {
    console.error('清理缓存失败:', error);
    return NextResponse.json(
      {
        success: false,
        error: '清理缓存失败',
      },
      { status: 500 },
    );
  }
}

// 获取缓存统计信息
async function getCacheStats() {
  // 直接使用数据库统计（支持KVRocks/Upstash/Redis）
  const dbStats = await DatabaseCacheManager.getSimpleCacheStats();

  if (!dbStats) {
    console.warn('⚠️ 数据库缓存统计失败，返回空统计');
    return {
      douban: { count: 0, size: 0, types: {} },
      tmdb: { count: 0, size: 0, types: {} },
      danmu: { count: 0, size: 0 },
      netdisk: { count: 0, size: 0 },
      youtube: { count: 0, size: 0 },
      search: { count: 0, size: 0 },
      other: { count: 0, size: 0 },
      total: { count: 0, size: 0 },
      timestamp: new Date().toISOString(),
      source: 'failed',
      note: '数据库统计失败',
      formattedSizes: {
        douban: '0 B',
        tmdb: '0 B',
        danmu: '0 B',
        netdisk: '0 B',
        youtube: '0 B',
        search: '0 B',
        other: '0 B',
        total: '0 B',
      },
    };
  }

  return dbStats;
}

// 清理搜索缓存（同时清理内存 LRU 搜索缓存与数据库持久化缓存）
async function clearSearchCache(): Promise<number> {
  let clearedCount = clearInMemorySearchCache();

  try {
    // 直接清理数据库中的search-和cache-前缀缓存
    await db.clearCacheByPrefix('search-');
    await db.clearCacheByPrefix('cache-');
    clearedCount = Math.max(clearedCount, 1); // 标记操作已执行
  } catch (error) {
    console.error('清理搜索缓存失败:', error);
  }

  return clearedCount;
}

// 清理所有缓存
async function clearAllCache(): Promise<number> {
  const counts = await Promise.all([
    DatabaseCacheManager.clearCacheByType('douban'),
    DatabaseCacheManager.clearCacheByType('tmdb'),
    DatabaseCacheManager.clearCacheByType('danmu'),
    DatabaseCacheManager.clearCacheByType('netdisk'),
    DatabaseCacheManager.clearCacheByType('youtube'),
    clearSearchCache(),
  ]);

  return counts.reduce((sum, n) => sum + n, 0);
}
