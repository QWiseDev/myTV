export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`响应体超过最大限制 (${maxBytes} bytes)`);
    this.name = 'PayloadTooLargeError';
  }
}

/**
 * 流式读取 Response 字节并在超出上限时立即中止，防止缺失 Content-Length 的大响应耗尽内存。
 */
export async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declaredLength = Number(
    response.headers?.get?.('content-length') || '0',
  );
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new PayloadTooLargeError(maxBytes);
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new PayloadTooLargeError(maxBytes);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (
    (!response.body || typeof response.body.getReader !== 'function') &&
    typeof response.arrayBuffer !== 'function' &&
    typeof response.text === 'function'
  ) {
    const declaredLength = Number(
      response.headers?.get?.('content-length') || '0',
    );
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    return text;
  }
  const bytes = await readResponseBytesWithLimit(response, maxBytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * 提取对外可访问的协议与 Host，优先考虑反向代理头（x-forwarded-proto/host）与 req.url。
 */
export function getRequestOrigin(req: Request): string {
  const forwardedProto = req.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim();
  const forwardedHost = req.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim();
  const hostHeader = req.headers.get('host')?.split(',')[0]?.trim();

  let fallbackUrl: URL | null;
  try {
    fallbackUrl = new URL(req.url);
  } catch {
    fallbackUrl = null;
  }

  let protocol = forwardedProto;
  if (!protocol) {
    const referer = req.headers.get('referer');
    if (referer) {
      try {
        protocol = new URL(referer).protocol.replace(':', '');
      } catch {
        // ignore invalid referer
      }
    }
  }
  if (!protocol) {
    protocol = fallbackUrl ? fallbackUrl.protocol.replace(':', '') : 'http';
  }
  if (protocol !== 'http' && protocol !== 'https') {
    protocol = 'http';
  }

  const host = forwardedHost || hostHeader || fallbackUrl?.host || '';
  return host ? `${protocol}://${host}` : '';
}
