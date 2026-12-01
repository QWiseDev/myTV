import { randomUUID } from 'crypto';

import type { AdminConfig } from './admin.types';
import { hashPassword, isPasswordHash } from './password';
import { SEARCH_HISTORY_LIMIT } from './storage-shared';

type KeyType = 'string' | 'hash' | 'list' | 'set' | 'zset';
type BackupEntry = [
  key: string,
  type: KeyType,
  values: string[],
  ttlMs: number,
];
type BackupEval = (script: string, args: string[]) => Promise<unknown>;

// 两种格式共用业务键白名单。旧备份只替换其实际覆盖的键族。
const KEY_SCOPE = `
local function keyType(key, extended)
  if key == 'users' then return 'set' end
  if key == 'admin:config' or key:match('^u:[^:]+:pwd$') then return 'string' end
  if key:match('^u:[^:]+:sh$') then return 'list' end
  if key:match('^u:[^:]+:prh$') or key:match('^u:[^:]+:favh$') or key:match('^u:[^:]+:skiph$') then return 'hash' end
  if extended then
    if key:match('^user_login_stats:.+$') or key:match('^slot:user:.+$') then return 'hash' end
    if key:match('^u:[^:]+:episodeskip:.+$') then return 'string' end
    if key == 'slot:users' then return 'set' end
    if key == 'slot:rank:coins' or key == 'slot:rank:biggestWin' or key == 'slot:rank:totalWins' then return 'zset' end
  end
end
local function collect(extended)
  local keys, cursor = {}, '0'
  repeat
    local page = redis.call('SCAN', cursor, 'COUNT', 500)
    cursor = page[1]
    for _, key in ipairs(page[2]) do
      local kind = keyType(key, extended)
      if kind then keys[key] = kind end
    end
  until cursor == '0'
  return keys
end`;

const EXPORT = `${KEY_SCOPE}
local entries = {}
for key, kind in pairs(collect(true)) do
  if key ~= ARGV[1] then
    local values
    if kind == 'string' then values = {redis.call('GET', key)}
    elseif kind == 'hash' then values = redis.call('HGETALL', key)
    elseif kind == 'list' then values = redis.call('LRANGE', key, 0, -1)
    elseif kind == 'set' then values = redis.call('SMEMBERS', key)
    else values = redis.call('ZRANGE', key, 0, -1, 'WITHSCORES') end
    table.insert(entries, {key, kind, values, redis.call('PTTL', key)})
  end
end
return cjson.encode(entries)`;

export interface StorageBackup {
  format: 2;
  entries: BackupEntry[];
}
export type StorageRestore = Awaited<ReturnType<typeof prepareStorageRestore>>;

export async function exportStorageBackup(
  run: BackupEval,
): Promise<StorageBackup> {
  const raw = await run(EXPORT, [`u:${process.env.USERNAME}:pwd`]);
  const entries: BackupEntry[] =
    typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (
    !Array.isArray(entries) ||
    !entries.some(([key]) => key === 'admin:config')
  ) {
    throw new Error('无法获取配置');
  }
  return { format: 2, entries };
}

// 临时键在单独的命名空间构建，所有可能的格式/类型错误均在切换前发现。
// 过期时间在发布时恢复，失败的临时键在十分钟后自动回收。
const STAGE = `${KEY_SCOPE}
local entries = cjson.decode(ARGV[1])
for i, entry in ipairs(entries) do
  local key, kind, values = entry[1], entry[2], entry[3]
  if keyType(key, ARGV[3] == '1') ~= kind then return redis.error_reply('Invalid backup key type') end
  local temp = ARGV[2] .. key
  redis.call('DEL', temp)
  local step = (kind == 'hash' or kind == 'zset') and 2 or 1
  for j = 1, #values, step do
    if kind == 'string' then redis.call('SET', temp, values[j])
    elseif kind == 'list' then redis.call('RPUSH', temp, values[j])
    elseif kind == 'set' then redis.call('SADD', temp, values[j])
    elseif kind == 'hash' then redis.call('HSET', temp, values[j], values[j+1])
    else redis.call('ZADD', temp, values[j+1], values[j]) end
    if j == 1 then redis.call('EXPIRE', temp, 600) end
  end
end
return 1`;

const PUBLISH = `${KEY_SCOPE}
local manifest = cjson.decode(ARGV[1])
for _, item in ipairs(manifest) do
  if redis.call('EXISTS', ARGV[2] .. item[1]) == 0 then return redis.error_reply('Backup staging expired') end
end
local old = collect(ARGV[3] == '1')
for _, item in ipairs(manifest) do
  local key, ttl = item[1], item[2]
  redis.call('RENAME', ARGV[2] .. key, key)
  if ttl < 0 then redis.call('PERSIST', key) else redis.call('PEXPIRE', key, ttl) end
  old[key] = nil
end
for key in pairs(old) do redis.call('DEL', key) end
redis.call('DEL', 'cache:play_stats_summary')
return 1`;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new Error('备份文件格式无效');
}

function legacyEntries(data: Record<string, unknown>): BackupEntry[] {
  if (!isObject(data.adminConfig) || !isObject(data.userData)) return invalid();
  const entries: BackupEntry[] = [
    ['admin:config', 'string', [JSON.stringify(data.adminConfig)], -1],
  ];
  for (const [name, user] of Object.entries(data.userData)) {
    if (!name || name.includes(':') || !isObject(user)) return invalid();
    const prefix = `u:${name}:`;
    // 旧备份中的原站长使用环境凭据，迁移到另一站长名下时仍可恢复其业务记录。
    if (name !== process.env.USERNAME && user.password != null) {
      if (typeof user.password !== 'string' || !user.password) return invalid();
      entries.push([prefix + 'pwd', 'string', [user.password], -1]);
    }
    for (const [field, suffix] of [
      ['playRecords', 'prh'],
      ['favorites', 'favh'],
      ['skipConfigs', 'skiph'],
    ]) {
      const records = user[field];
      if (records === undefined) continue;
      if (!isObject(records)) return invalid();
      const values: string[] = [];
      for (const [key, record] of Object.entries(records)) {
        if (!isObject(record)) return invalid();
        values.push(key, JSON.stringify(record));
      }
      if (values.length) entries.push([prefix + suffix, 'hash', values, -1]);
    }
    const history = user.searchHistory;
    if (history !== undefined) {
      if (
        !Array.isArray(history) ||
        !history.every((v) => typeof v === 'string')
      )
        return invalid();
      const values = [...new Set<string>(history.filter(Boolean))].slice(
        0,
        SEARCH_HISTORY_LIMIT,
      );
      if (values.length) entries.push([prefix + 'sh', 'list', values, -1]);
    }
  }
  return entries;
}

export async function prepareStorageRestore(
  data: unknown,
  checkConfig: (config: AdminConfig, users: string[]) => Promise<AdminConfig>,
) {
  if (!isObject(data)) return invalid();
  const extended = data.format === 2;
  if (!extended && data.format !== undefined) return invalid();
  const raw = extended ? data.entries : legacyEntries(data);
  if (!Array.isArray(raw)) return invalid();
  const entries: BackupEntry[] = [];
  const keys = new Set<string>();
  const users: string[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== 4) return invalid();
    const [key, kind, values, ttl] = row;
    if (
      typeof key !== 'string' ||
      keys.has(key) ||
      !['string', 'list', 'hash', 'set', 'zset'].includes(kind) ||
      !Array.isArray(values) ||
      !values.length ||
      !values.every((v) => typeof v === 'string') ||
      !Number.isSafeInteger(ttl) ||
      ttl < -1 ||
      (kind === 'string' && values.length !== 1) ||
      (['hash', 'zset'].includes(kind) && values.length % 2)
    )
      return invalid();
    keys.add(key);
    const pwd = /^u:([^:]+):pwd$/.exec(key);
    if (pwd) {
      if (pwd[1] === process.env.USERNAME) continue;
      if (!values[0]) return invalid();
      users.push(pwd[1]);
      if (!isPasswordHash(values[0])) values[0] = await hashPassword(values[0]);
    }
    if (key !== 'users') entries.push([key, kind, values, ttl]);
  }
  if (users.length) entries.push(['users', 'set', users, -1]);
  const configEntry = entries.find(([key]) => key === 'admin:config');
  if (!configEntry) return invalid();
  const config = JSON.parse(configEntry[2][0]);
  if (!isObject(config) || !isObject(config.SiteConfig)) return invalid();
  const checked = await checkConfig(config as unknown as AdminConfig, users);
  configEntry[2] = [JSON.stringify(checked)];
  return { entries, extended, config: checked, userCount: users.length };
}

export async function publishStorageRestore(
  run: BackupEval,
  restore: StorageRestore,
) {
  const prefix = `restore:${randomUUID()}:`;
  const scope = restore.extended ? '1' : '0';
  for (let i = 0; i < restore.entries.length; i += 32) {
    await run(STAGE, [
      JSON.stringify(restore.entries.slice(i, i + 32)),
      prefix,
      scope,
    ]);
  }
  const manifest = restore.entries.map(([key, , , ttl]) => [key, ttl]);
  await run(PUBLISH, [JSON.stringify(manifest), prefix, scope]);
}
