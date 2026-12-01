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
