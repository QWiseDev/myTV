import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';

const MAX_REQUEST_BYTES = 512 * 1024;
export const MAX_MESSAGES = 40;

export function aiCacheDigest(input: string) {
  return createHash('sha256').update(input).digest('hex');
}

export function modelParameters(
  model: string,
  maxTokens: number,
  temperature: number,
) {
  if (/^(?:.*\/)?(?:o[134](?:-|$)|gpt-5)/i.test(model)) {
    return { max_completion_tokens: maxTokens };
  }
  if (model.endsWith('deepseek-reasoner')) return { max_tokens: maxTokens };
  return { max_tokens: maxTokens, temperature };
}

// 分块计数，未提供 Content-Length 的请求也受同一上限约束。
export async function readAiRequest<T>(
  request: Request,
): Promise<T | NextResponse> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        void reader.cancel().catch(() => undefined);
        return NextResponse.json(
          { error: '请求内容过长，请缩短对话' },
          { status: 413 },
        );
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return NextResponse.json({ error: '请求体格式无效' }, { status: 400 });
  } finally {
    reader?.releaseLock();
  }
}

// 统一拼接 OpenAI 兼容的 chat/completions 地址
export function chatCompletionsEndpoint(apiUrl: string) {
  const trimmed = apiUrl.trim();
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${trimmed.replace(/\/$/, '')}/chat/completions`;
}

export function upstreamHeaders(apiKey: string, accept?: string) {
  return {
    'Content-Type': 'application/json',
    ...(accept ? { Accept: accept } : {}),
    Authorization: `Bearer ${apiKey}`,
  };
}

// 超长对话统一截断旧消息：去掉 system，保留最近 max 条，并保证从 user 消息开始
export function trimConversation<T extends { role: string }>(
  messages: T[],
  max = MAX_MESSAGES,
): T[] {
  const kept = messages.filter((m) => m.role !== 'system').slice(-max);
  while (kept.length > 0 && kept[0].role !== 'user') kept.shift();
  return kept;
}

export const TRUNCATED_NOTICE =
  '\n\n（回复长度已达上限，内容可能不完整，可以让我继续说完。）';

export const AI_NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Expires: '0',
  Pragma: 'no-cache',
  'Surrogate-Control': 'no-store',
};

/**
 * 统一解析上游 OpenAI 兼容接口的非 2xx 错误响应：
 * 仅提取截断详情用于服务端日志，向客户端返回安全的分级中文提示。
 */
export function parseUpstreamAiError(
  status: number,
  rawErrorText: string,
  options?: { badRequestMessage?: string },
): { errorMessage: string; errorDetails: string } {
  let errorDetails = rawErrorText.slice(0, 240);
  try {
    const parsed = JSON.parse(rawErrorText) as {
      error?: { message?: string };
    };
    if (parsed.error?.message) {
      errorDetails = parsed.error.message;
    }
  } catch {
    // 保留截断后的原始文本用于服务端排查
  }

  let errorMessage = 'AI 服务暂时不可用，请稍后重试';
  if (status === 401) {
    errorMessage = 'API 密钥无效，请联系管理员检查配置';
  } else if (status === 429) {
    errorMessage = 'API 请求频率受限，请稍后重试';
  } else if (status === 400) {
    errorMessage = options?.badRequestMessage || '请求参数错误，请检查输入内容';
  } else if (status >= 500) {
    errorMessage = 'AI 服务器错误，请稍后重试';
  }

  return { errorMessage, errorDetails };
}
