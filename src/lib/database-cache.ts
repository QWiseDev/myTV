import { db } from './db';

interface CacheBuckets {
  douban: { count: number; size: number; types: Record<string, number> };
  tmdb: { count: number; size: number; types: Record<string, number> };
  danmu: { count: number; size: number };
  netdisk: { count: number; size: number };
  youtube: { count: number; size: number };
  total: { count: number; size: number };
}

function createEmptyStats(): CacheBuckets {
  return {
    douban: { count: 0, size: 0, types: {} },
    tmdb: { count: 0, size: 0, types: {} },
    danmu: { count: 0, size: 0 },
    netdisk: { count: 0, size: 0 },
    youtube: { count: 0, size: 0 },
    total: { count: 0, size: 0 },
  };
}

function accumulateCacheEntry(stats: CacheBuckets, key: string, size: number) {
  if (key.startsWith('douban-')) {
    stats.douban.count++;
    stats.douban.size += size;
    const type = key.split('-')[1];
    stats.douban.types[type] = (stats.douban.types[type] || 0) + 1;
  } else if (key.startsWith('tmdb-')) {
    stats.tmdb.count++;
    stats.tmdb.size += size;
    const type = key.split('-')[1];
    stats.tmdb.types[type] = (stats.tmdb.types[type] || 0) + 1;
  } else if (
    key.startsWith('danmu-cache') ||
    key.startsWith('danmaku-shared-sel:') ||
    key === 'klmtv_danmu_cache'
  ) {
    stats.danmu.count++;
    stats.danmu.size += size;
  } else if (key.startsWith('netdisk-search')) {
    stats.netdisk.count++;
    stats.netdisk.size += size;
  } else if (key.startsWith('youtube-search')) {
    stats.youtube.count++;
    stats.youtube.size += size;
  }

  stats.total.count++;
  stats.total.size += size;
}

// 格式化字节大小
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';

  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatStatsSizes(stats: CacheBuckets) {
  return {
    douban: formatBytes(stats.douban.size),
    tmdb: formatBytes(stats.tmdb.size),
    danmu: formatBytes(stats.danmu.size),
    netdisk: formatBytes(stats.netdisk.size),
    youtube: formatBytes(stats.youtube.size),
    total: formatBytes(stats.total.size),
  };
}

// 数据库缓存统计和管理模块
export class DatabaseCacheManager {
  // 获取Redis兼容数据库中的缓存统计（支持KVRocks、Upstash、Redis）
  static async getKVRocksCacheStats() {
    const stats = createEmptyStats();

    try {
      const sizes = await db.sampleCacheSizes();
      for (const [fullKey, size] of sizes) {
        accumulateCacheEntry(stats, fullKey.slice('cache:'.length), size);
      }

      return stats;
    } catch (error) {
      console.error('Redis缓存统计失败:', error);
      return null;
    }
  }

  // 获取缓存统计信息（支持KVRocks/Upstash/Redis）
  static async getSimpleCacheStats() {
    const redisStats = await DatabaseCacheManager.getKVRocksCacheStats();
    if (redisStats) {
      return {
        ...redisStats,
        timestamp: new Date().toISOString(),
        source: 'redis-database',
        note: '最多扫描 10 页、统计 500 个缓存键，Hash 大小按字段抽样估算',
        formattedSizes: formatStatsSizes(redisStats),
      };
    }

    const stats = createEmptyStats();
    return {
      ...stats,
      timestamp: new Date().toISOString(),
      source: 'failed',
      note: 'Redis数据库不可用',
      formattedSizes: formatStatsSizes(stats),
    };
  }

  // 清理指定类型的缓存
  static async clearCacheByType(
    type: 'douban' | 'tmdb' | 'danmu' | 'netdisk' | 'youtube',
  ): Promise<number> {
    let clearedCount = 0;

    try {
      const prefixByType: Record<typeof type, string> = {
        douban: 'douban-',
        tmdb: 'tmdb-',
        danmu: 'danmu-cache',
        netdisk: 'netdisk-search',
        youtube: 'youtube-search',
      };
      clearedCount += await db.clearCacheByPrefix(prefixByType[type]);

      if (type === 'danmu') {
        clearedCount += await db.clearCacheByPrefix('danmaku-shared-sel:');
      }
    } catch (error) {
      console.error(`清理${type}缓存失败:`, error);
    }

    return clearedCount;
  }
}
