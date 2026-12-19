import { managed, withLease } from './deployment.server';

// 播放记录写操作按用户串行化。
// 供 play-record-mutations 与 watching-updates-cache 复用（避免循环依赖）。

const playRecordMutationQueues = new Map<string, Promise<void>>();

export async function serializePlayRecordMutation<T>(
  username: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = playRecordMutationQueues.get(username) || Promise.resolve();
  const waitForPrevious = previous.catch(() => undefined);
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = () => resolve();
  });
  const tail = waitForPrevious.then(() => current);
  playRecordMutationQueues.set(username, tail);

  await waitForPrevious;
  try {
    if (!managed()) return await operation();
    const result = await withLease(
      'progress:' + username,
      async () => ({ value: await operation() }),
      8000,
    );
    if (!result) throw new Error('播放记录写入繁忙，请重试');
    return result.value;
  } finally {
    release();
    if (playRecordMutationQueues.get(username) === tail) {
      playRecordMutationQueues.delete(username);
    }
  }
}
