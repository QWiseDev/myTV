import { after, connection } from 'next/server';

/**
 * 将 Route Handler 标记为请求态渲染。
 *
 * Next.js 16 开启 `cacheComponents` 后，GET Route Handler 默认会在构建期
 * 预渲染；若其中访问 Redis 等运行时资源，构建环境缺少连接配置就会直接失败。
 * 在访问 IO 前 `await connection()` 可让渲染推迟到真实请求到达。
 *
 * `connection()` 只允许在请求作用域内调用，在 Jest 等无请求上下文的单元测试
 * 环境会抛出 “called outside a request scope”。此类场景下跳过即可，不影响
 * 测试对被调用逻辑的断言。
 */
export async function markRequestScoped(): Promise<void> {
  try {
    await connection();
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('outside a request scope')
    ) {
      return;
    }
    throw error;
  }
}

// 任务已启动，交给 Next.js 延长请求生命周期；测试和独立脚本没有请求上下文。
export function retainBackgroundTask(task: Promise<unknown>): void {
  const handled = task.catch((error) => console.error('后台刷新失败:', error));
  try {
    after(async () => {
      await handled;
    });
  } catch (error) {
    if (
      !(
        error instanceof Error &&
        error.message.includes('outside a request scope')
      )
    ) {
      console.warn('注册后台刷新任务失败:', error);
    }
  }
}
