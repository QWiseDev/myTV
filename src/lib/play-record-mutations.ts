import { db } from './db';
import { findCrossKeySameShowRecords } from './play-record-merge';
import { serializePlayRecordMutation } from './play-record-serialization';
import { hasFutureSaveTime } from './play-stats-shared';
import { generateStorageKey } from './storage-key';
import type { PlayRecord } from './types';
import { invalidateWatchingUpdatesForUser } from './watching-updates-cache';
import { shouldInvalidateWatchingUpdates } from './watching-updates-invalidation';

// 串行化队列已抽到 play-record-serialization（无依赖叶子模块），
// 此处保留同名导出以兼容现有调用方。
export { serializePlayRecordMutation };

async function invalidateWatchingUpdates(username: string): Promise<void> {
  try {
    await invalidateWatchingUpdatesForUser(username);
  } catch (error) {
    console.warn('失效追更缓存失败:', error);
  }
}

export async function savePlayRecordMutation(
  username: string,
  source: string,
  id: string,
  record: PlayRecord,
  options: {
    expectedSaveTime?: number;
    requireExisting?: boolean;
  } = {},
): Promise<{ ignored: boolean }> {
  return serializePlayRecordMutation(username, async () => {
    // save_time 一律由服务端打点：客户端时钟不可信（错误时钟会让记录带上
    // 未来时间戳，霸占所有按 save_time 倒序的榜单并拦截后续写入）
    const incomingSaveTime = Date.now();
    const targetKey = generateStorageKey(source, id);

    // O(1) 心跳快速路径：先单键 HGET 检查，若记录已存在且作品身份未变化，
    // 跳过全量 HGETALL 与跨源合并扫描；仅在首次建键或标题/年份/豆瓣 ID 变化时全量合并。
    const fastExisting =
      typeof db.getPlayRecord === 'function'
        ? await db.getPlayRecord(username, source, id)
        : undefined;

    const isIdentityUnchanged = (existing: PlayRecord | null): boolean => {
      if (!existing) return false;
      const incomingTitle = (record.title || '').trim();
      const existingTitle = (existing.title || '').trim();
      if (incomingTitle !== existingTitle) return false;

      const incomingYear = (record.year || '').trim();
      const existingYear = (existing.year || '').trim();
      if (incomingYear !== existingYear) return false;

      const incomingDoubanId = Number(record.douban_id || 0);
      const existingDoubanId = Number(existing.douban_id || 0);
      if (incomingDoubanId > 0 && incomingDoubanId !== existingDoubanId) {
        return false;
      }

      return true;
    };

    const useFastPath =
      fastExisting !== undefined && isIdentityUnchanged(fastExisting);

    let existingRecord: PlayRecord | null;
    let replacedKeys: string[] = [];

    if (useFastPath) {
      existingRecord = fastExisting;
    } else {
      // 全量合并路径：同时覆盖"当前记录"与"跨源同名合并"
      const allRecords = await db.getAllPlayRecords(username);
      existingRecord = allRecords[targetKey] ?? null;

      if (options.requireExisting && !existingRecord) {
        return { ignored: true };
      }

      // 跨源同名合并：同一部作品只保留最新的播放记录
      const mergeTargets = findCrossKeySameShowRecords(
        record,
        targetKey,
        allRecords,
      );
      // 已存在更新的同名记录时，本次写入视为过期回写，直接忽略
      if (
        mergeTargets.some(
          (target) =>
            typeof target.record.save_time === 'number' &&
            target.record.save_time > incomingSaveTime &&
            !hasFutureSaveTime(target.record, incomingSaveTime),
        )
      ) {
        return { ignored: true };
      }
      replacedKeys = mergeTargets.map((target) => target.key);
    }

    if (options.requireExisting && !existingRecord) {
      return { ignored: true };
    }

    if (
      options.expectedSaveTime !== undefined &&
      existingRecord?.save_time !== options.expectedSaveTime
    ) {
      return { ignored: true };
    }

    // 「已存在更新记录」守卫：忽略过期回写。服务端打点后时间单调，
    // 仅剩的 existing 更新场景是跨实例小时钟偏差；带未来时间戳的记录
    // 属旧客户端脏数据，不拦截本次写入，让正常观看自愈覆盖。
    if (
      existingRecord &&
      typeof existingRecord.save_time === 'number' &&
      existingRecord.save_time > incomingSaveTime &&
      !hasFutureSaveTime(existingRecord, incomingSaveTime)
    ) {
      return { ignored: true };
    }

    const originalEpisodes =
      record.original_episodes !== undefined &&
      record.original_episodes !== null
        ? record.original_episodes
        : existingRecord?.original_episodes ||
          existingRecord?.total_episodes ||
          record.total_episodes;
    const finalRecord = {
      ...record,
      douban_id: record.douban_id || existingRecord?.douban_id,
      original_episodes: originalEpisodes,
      save_time: incomingSaveTime,
    } as PlayRecord;

    await db.savePlayRecord(username, source, id, finalRecord, replacedKeys);
    if (
      replacedKeys.length > 0 ||
      shouldInvalidateWatchingUpdates(existingRecord, finalRecord)
    ) {
      await invalidateWatchingUpdates(username);
    }

    return { ignored: false };
  });
}
