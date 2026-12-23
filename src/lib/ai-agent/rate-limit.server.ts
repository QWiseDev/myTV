import { NextResponse } from 'next/server';

import { checkSharedRateLimit } from '@/lib/rate-limit.server';

// AI 对话限流：每用户每分钟 / 每日上限（可通过环境变量覆盖）
// Agent 单次提问最多 7 轮请求，每轮都计数，因此每分钟默认放宽到 30 次
const PER_MINUTE = Number(process.env.AI_RATE_LIMIT_PER_MINUTE) || 30;
const PER_DAY = Number(process.env.AI_RATE_LIMIT_PER_DAY) || 300;

/**
 * 检查 AI 调用配额；超限返回 429 响应，否则返回 null。
 * 注意：前端 Agent 一次提问可能触发多轮请求，每轮均计数。
 */
export async function checkAiRateLimit(
  username: string,
): Promise<NextResponse | null> {
  const minute = await checkSharedRateLimit(
    `ai-rl:m:${username}`,
    PER_MINUTE,
    60_000,
  );
  if (!minute.allowed) {
    return NextResponse.json(
      { error: 'AI 请求过于频繁，请稍后再试' },
      {
        status: 429,
        headers: { 'Retry-After': String(minute.retryAfterSeconds || 60) },
      },
    );
  }
  const day = await checkSharedRateLimit(
    `ai-rl:d:${username}`,
    PER_DAY,
    86_400_000,
  );
  if (!day.allowed) {
    return NextResponse.json(
      { error: '今日 AI 使用次数已达上限，请明天再试' },
      { status: 429 },
    );
  }
  return null;
}
