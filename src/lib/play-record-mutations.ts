import { db } from './db';
import { findCrossKeySameShowRecords } from './play-record-merge';
import { serializePlayRecordMutation } from './play-record-serialization';
import { hasFutureSaveTime } from './play-stats-shared';
import { generateStorageKey, parseStorageKey } from './storage-key';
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
    // 单次全量读取即可同时覆盖"当前记录"与"跨源同名合并"两个用途
    //（原实现 getPlayRecord + getAllPlayRecords 对同一 Hash 双读）
    const allRecords = await db.getAllPlayRecords(username);
    const existingRecord = allRecords[generateStorageKey(source, id)] ?? null;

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

    // 跨源同名合并：同一部作品只保留最新的播放记录
    const mergeTargets = findCrossKeySameShowRecords(
      record,
      generateStorageKey(source, id),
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
    let mergedAny = false;
    for (const target of mergeTargets) {
      const parsed = parseStorageKey(target.key);
      if (!parsed) continue;
      await db.deletePlayRecord(username, parsed.source, parsed.id);
      mergedAny = true;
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

    await db.savePlayRecord(username, source, id, finalRecord);
    if (
      mergedAny ||
      shouldInvalidateWatchingUpdates(existingRecord, finalRecord)
    ) {
      await invalidateWatchingUpdates(username);
    }

    return { ignored: false };
  });
}
