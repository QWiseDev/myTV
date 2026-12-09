import { NextResponse } from 'next/server';

import { db } from '@/lib/db';
import { consumeRateLimit } from '@/lib/rate-limit';

// AI 对话限流：每用户每分钟 / 每日上限（可通过环境变量覆盖）
// Agent 单次提问最多 7 轮请求，每轮都计数，因此每分钟默认放宽到 30 次
const PER_MINUTE = Number(process.env.AI_RATE_LIMIT_PER_MINUTE) || 30;
const PER_DAY = Number(process.env.AI_RATE_LIMIT_PER_DAY) || 300;

async function hit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  try {
    const count = await db.incrementRateLimit(key, windowSeconds);
    if (typeof count === 'number') return count <= limit;
  } catch (error) {
    console.warn('[ai-rate-limit] 存储计数失败，降级为进程内限流:', error);
  }
  // 存储不可用时降级为进程内滑动窗口
  return consumeRateLimit(key, limit, windowSeconds * 1000).allowed;
}

/**
 * 检查 AI 调用配额；超限返回 429 响应，否则返回 null。
 * 注意：前端 Agent 一次提问可能触发多轮请求，每轮均计数。
 */
export async function checkAiRateLimit(
  username: string,
): Promise<NextResponse | null> {
  const minuteBucket = Math.floor(Date.now() / 60000);
  const dayBucket = new Date().toISOString().slice(0, 10);
  const minuteOk = await hit(
    `ai-rl:m:${username}:${minuteBucket}`,
    PER_MINUTE,
    60,
  );
  if (!minuteOk) {
    return NextResponse.json(
      { error: 'AI 请求过于频繁，请稍后再试' },
      { status: 429, headers: { 'Retry-After': '60' } },
    );
  }
  const dayOk = await hit(`ai-rl:d:${username}:${dayBucket}`, PER_DAY, 86400);
  if (!dayOk) {
    return NextResponse.json(
      { error: '今日 AI 使用次数已达上限，请明天再试' },
      { status: 429 },
    );
  }
  return null;
}
