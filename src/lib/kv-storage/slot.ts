import type { KvPipeline } from '../kv-storage-base.db';
import {
  decodeHashObject,
  encodeHashObject,
  getSlotRankScore,
  parseRankMembers,
  SLOT_RANK_TYPES,
  slotRankKey,
  type SlotUserData,
  slotUserKey,
  slotUsersKey,
} from '../storage-shared';

const SLOT_BATCH_SIZE = 64;

// 读取后用户可能已重新进入游戏，必须在清理索引的同一脚本内复查数据键。
const PRUNE_EXPIRED_SLOT_USERS = `
local ranks = cjson.decode(ARGV[3])
for i = 4, #ARGV do
  local user = ARGV[i]
  if redis.call('EXISTS', ARGV[1] .. user) == 0 then
    redis.call('SREM', ARGV[2], user)
    for _, rank in ipairs(ranks) do redis.call('ZREM', rank, user) end
  end
end
return 1`;

export interface KvSlotOps {
  kvHGetAll: (key: string) => Promise<Record<string, unknown> | null>;
  kvPipeline: <T = unknown>(queue: (pipe: KvPipeline) => void) => Promise<T[]>;
  kvSMembers: (key: string) => Promise<string[]>;
  kvZRevRangeWithScores: (
    key: string,
    start: number,
    stop: number,
  ) => Promise<unknown>;
  kvEval: (script: string, args: string[]) => Promise<unknown>;
}

export async function getKvSlotUserData(
  ops: KvSlotOps,
  userName: string,
): Promise<SlotUserData | null> {
  const hashData = await ops.kvHGetAll(slotUserKey(userName));
  return hashData && Object.keys(hashData).length > 0
    ? decodeHashObject(hashData)
    : null;
}

export async function setKvSlotUserData(
  ops: KvSlotOps,
  userName: string,
  data: SlotUserData,
  expireSeconds = 86400 * 30,
): Promise<void> {
  // HSET + EXPIRE + SADD + 3×ZADD 合并为一次 pipeline 往返
  await ops.kvPipeline((pipe) => {
    pipe
      .hSetObject(slotUserKey(userName), encodeHashObject(data))
      .expire(slotUserKey(userName), expireSeconds)
      .sAdd(slotUsersKey(), userName);
    for (const rankType of SLOT_RANK_TYPES) {
      pipe.zAdd(
        slotRankKey(rankType),
        getSlotRankScore(data, rankType),
        userName,
      );
    }
  });
}

async function pruneExpiredSlotUsers(
  ops: KvSlotOps,
  expired: string[],
): Promise<void> {
  for (let i = 0; i < expired.length; i += SLOT_BATCH_SIZE) {
    try {
      await ops.kvEval(PRUNE_EXPIRED_SLOT_USERS, [
        slotUserKey(''),
        slotUsersKey(),
        JSON.stringify(SLOT_RANK_TYPES.map(slotRankKey)),
        ...expired.slice(i, i + SLOT_BATCH_SIZE),
      ]);
    } catch {
      // 只读实例或不支持脚本的后端仍可正常返回排行。
      return;
    }
  }
}

async function getSlotUsersBatched(
  ops: KvSlotOps,
  userNames: string[],
): Promise<Array<SlotUserData & { username: string }>> {
  const result: Array<SlotUserData & { username: string }> = [];
  const expired: string[] = [];
  for (let i = 0; i < userNames.length; i += SLOT_BATCH_SIZE) {
    const batch = userNames.slice(i, i + SLOT_BATCH_SIZE);
    const hashDatas = await ops.kvPipeline<Record<string, unknown> | null>(
      (pipe) => {
        for (const userName of batch) {
          pipe.hGetAll(slotUserKey(userName));
        }
      },
    );

    batch.forEach((userName, index) => {
      const hashData = hashDatas?.[index];
      if (hashData && Object.keys(hashData).length > 0) {
        result.push({ username: userName, ...decodeHashObject(hashData) });
      } else {
        expired.push(userName);
      }
    });
  }
  await pruneExpiredSlotUsers(ops, expired);
  return result;
}

export async function listKvSlotUsers(
  ops: KvSlotOps,
): Promise<Array<SlotUserData & { username: string }>> {
  const users = await ops.kvSMembers(slotUsersKey());
  return getSlotUsersBatched(ops, users);
}

export async function getKvSlotLeaderboard(
  ops: KvSlotOps,
  type = 'coins',
  limit = 10,
): Promise<Array<SlotUserData & { username: string }>> {
  const rankType = SLOT_RANK_TYPES.includes(type) ? type : 'coins';
  const key = slotRankKey(rankType);
  const count = Math.max(1, limit);
  // 清理后名次会前移，重新取榜首，避免并发清理时按偏移量翻页漏人。
  // 逐轮扩大候选范围，脚本不可用时也能跳过失效成员。
  const maxScanSize = Math.max(count, 2048);
  for (let size = count; ; size = Math.min(size * 2, maxScanSize)) {
    const raw = await ops.kvZRevRangeWithScores(key, 0, size - 1);
    const members = parseRankMembers(raw);
    const result = await getSlotUsersBatched(ops, members);
    if (
      result.length >= count ||
      members.length < size ||
      size >= maxScanSize
    ) {
      return result.slice(0, count);
    }
  }
}
