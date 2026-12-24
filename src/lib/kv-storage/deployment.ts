export interface KvDeploymentOps {
  kvGet: (key: string) => Promise<unknown>;
  kvHGetAll: (key: string) => Promise<Record<string, unknown> | null>;
  kvHSet: (key: string, field: string, value: string) => Promise<void>;
  kvEval: (script: string, args: string[]) => Promise<unknown>;
  parseStoredObject: <T>(value: unknown) => T | null;
  parseHashRecords: <T>(
    entries: Record<string, unknown> | null,
  ) => Record<string, T>;
}

const COMMIT_SNAPSHOT_SCRIPT = `
local raw = redis.call('GET','deployment:config')
if not raw or cjson.decode(raw).version ~= tonumber(ARGV[1]) then return 0 end
local previous = redis.call('HGET','deployment:snapshots',ARGV[2])
if previous and cjson.decode(previous).version >= tonumber(ARGV[3]) then return 0 end
redis.call('HSET','deployment:snapshots',ARGV[2],ARGV[4])
return 1`;

const UPDATE_DEPLOYMENT_SCRIPT = `
local raw = redis.call('GET', ARGV[1])
local version = raw and cjson.decode(raw).version or 0
if version ~= tonumber(ARGV[2]) then return 0 end
redis.call('SET', ARGV[1], ARGV[3])
return 1`;

const LEASE_SCRIPT = `
local key,holder = ARGV[1],ARGV[2]
if ARGV[4]=='claim' then
  if redis.call('SET',key,holder,'NX','EX',ARGV[3]) then return 1 end
  return 0
end
if redis.call('GET',key) ~= holder then return 0 end
if ARGV[4]=='release' then return redis.call('DEL',key) end
return redis.call('EXPIRE',key,ARGV[3])`;

// 节点配置和调度状态独立于普通缓存，清理 cache:* 时保留。
export async function readDeploymentValue<T>(
  ops: KvDeploymentOps,
  name: string,
): Promise<T | null> {
  return ops.parseStoredObject<T>(await ops.kvGet('deployment:' + name));
}

export async function readDeploymentHash<T>(
  ops: KvDeploymentOps,
  name: string,
): Promise<Record<string, T>> {
  const entries = await ops.kvHGetAll('deployment:' + name);
  return ops.parseHashRecords<T>(entries);
}

export async function writeDeploymentField(
  ops: KvDeploymentOps,
  name: string,
  field: string,
  data: unknown,
): Promise<void> {
  await ops.kvHSet(
    'deployment:' + name,
    field,
    JSON.stringify(name === 'errors' ? { reason: data } : data),
  );
}

export async function commitDeploymentSnapshot(
  ops: KvDeploymentOps,
  key: string,
  pointer: { version: number; manifest: string; count: number },
  version: number,
): Promise<boolean> {
  return (
    Number(
      await ops.kvEval(COMMIT_SNAPSHOT_SCRIPT, [
        String(version),
        key,
        String(pointer.version),
        JSON.stringify(pointer),
      ]),
    ) === 1
  );
}

export async function updateDeploymentConfig(
  ops: KvDeploymentOps,
  version: number,
  data: unknown,
): Promise<boolean> {
  return (
    Number(
      await ops.kvEval(UPDATE_DEPLOYMENT_SCRIPT, [
        'deployment:config',
        String(version),
        JSON.stringify(data),
      ]),
    ) === 1
  );
}

export async function runDeploymentLease(
  ops: KvDeploymentOps,
  name: string,
  holder: string,
  seconds: number,
  action: 'claim' | 'extend' | 'release',
): Promise<boolean> {
  return (
    Number(
      await ops.kvEval(LEASE_SCRIPT, [
        'deployment:lease:' + name,
        holder,
        String(seconds),
        action,
      ]),
    ) === 1
  );
}
