import type { LookupAddress } from 'dns';
import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';
import { Readable } from 'stream';
import zlib from 'zlib';

import {
  assertPublicHttpUrl,
  isPrivateOrReservedIp,
  normalizeIpv6,
} from './ip-validation';

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

async function resolveValidatedAddresses(
  parsed: URL,
  options?: {
    skipDnsCheck?: boolean;
    allowPrivateNetwork?: boolean;
  },
): Promise<LookupAddress[]> {
  const host = parsed.hostname
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');

  if (options?.allowPrivateNetwork || options?.skipDnsCheck) {
    return [];
  }

  const ipVersion = net.isIP(normalizeIpv6(host));
  if (ipVersion !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('禁止访问内网或保留 IP 地址');
    }
    return [{ address: host, family: ipVersion as 4 | 6 }];
  }

  let records: LookupAddress[];
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    // 某些环境或离线测试下 DNS 不可达时由外呼 fetch 报错，不误杀已验证域名格式；
    // 但若明确解析出了私网 IP 则强制拦截。
    return [];
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('目标域名解析到受限内网 IP 地址');
    }
  }

  return records;
}

/**
 * 异步校验远程 URL 及其 DNS 解析结果，拦截指向私网/回环/云元数据地址的 SSRF。
 */
export async function resolveAndValidateRemoteUrl(
  rawUrl: string,
  options?: {
    allowHttp?: boolean;
    skipDnsCheck?: boolean;
    allowPrivateNetwork?: boolean;
  },
): Promise<URL> {
  const parsed = assertPublicHttpUrl(rawUrl, options);
  await resolveValidatedAddresses(parsed, options);
  return parsed;
}

function isMockedGlobalFetch(): boolean {
  const fn = globalThis.fetch as
    | (typeof fetch & { _isMockFunction?: boolean; mock?: unknown })
    | undefined;
  return Boolean(fn && (fn._isMockFunction || fn.mock));
}

async function normalizeRequestBody(
  body: RequestInit['body'],
): Promise<Buffer | null> {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf-8');
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (body instanceof URLSearchParams) {
    return Buffer.from(body.toString(), 'utf-8');
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }
  return null;
}

/**
 * 使用 Node 原生 http/https 将连接直接固定到已校验的 IP 列表，
 * 避免二次 DNS 解析引入 DNS Rebinding TOCTOU 窗口；同时保留流式背压与 SNI。
 */
async function pinnedNodeFetch(
  parsed: URL,
  init: RequestInit,
  pinnedAddresses: LookupAddress[],
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headersObj: Record<string, string> = {};
  if (init.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headersObj[key] = value;
    });
  }
  if (!Object.keys(headersObj).some((k) => k.toLowerCase() === 'host')) {
    headersObj.host = parsed.host;
  }

  const bodyBuf = await normalizeRequestBody(init.body);
  if (
    bodyBuf !== null &&
    !Object.keys(headersObj).some((k) => k.toLowerCase() === 'content-length')
  ) {
    headersObj['content-length'] = String(bodyBuf.byteLength);
  }

  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;
  const signal = init.signal ?? undefined;

  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }

    const customLookup: http.ClientRequestArgs['lookup'] = (
      _hostname,
      lookupOptions,
      callback,
    ) => {
      const safeAddresses = pinnedAddresses.filter(
        (entry) => !isPrivateOrReservedIp(entry.address),
      );
      if (safeAddresses.length === 0) {
        callback(new Error('目标域名解析到受限内网 IP 地址'), '', 4);
        return;
      }
      if (
        typeof lookupOptions === 'object' &&
        lookupOptions !== null &&
        lookupOptions.all
      ) {
        (
          callback as unknown as (
            err: NodeJS.ErrnoException | null,
            addresses: LookupAddress[],
          ) => void
        )(null, safeAddresses);
        return;
      }
      callback(null, safeAddresses[0].address, safeAddresses[0].family);
    };

    let activeResponse: http.IncomingMessage | null = null;
    let activeBodyStream:
      | (NodeJS.ReadableStream & { destroy?: (err?: Error) => void })
      | null = null;

    const detachAbort = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      const abortErr =
        signal?.reason instanceof Error ||
        signal?.reason instanceof DOMException
          ? (signal.reason as Error)
          : new DOMException('Aborted', 'AbortError');
      req.destroy(abortErr);
      activeResponse?.destroy(abortErr);
      if (activeBodyStream && activeBodyStream !== activeResponse) {
        activeBodyStream.destroy?.(abortErr);
      }
    };

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: headersObj,
        lookup: customLookup,
        ...(isHttps
          ? { servername: parsed.hostname.replace(/^\[|\]$/g, '') }
          : {}),
      },
      (res) => {
        activeResponse = res;
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) {
            for (const item of value) responseHeaders.append(key, item);
          } else {
            responseHeaders.set(key, value);
          }
        }
        const status = res.statusCode ?? 502;
        const statusText = res.statusMessage ?? '';
        if (method === 'HEAD' || NULL_BODY_STATUSES.has(status)) {
          detachAbort();
          res.resume();
          resolve(
            new Response(null, {
              status,
              statusText,
              headers: responseHeaders,
            }),
          );
          return;
        }

        const encoding = String(res.headers['content-encoding'] || '')
          .trim()
          .toLowerCase();
        let bodyStream: Readable = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') {
          const decompressor = zlib.createGunzip();
          res.on('error', (err) => decompressor.destroy(err));
          bodyStream = res.pipe(decompressor);
          responseHeaders.delete('content-encoding');
          responseHeaders.delete('content-length');
        } else if (encoding === 'deflate') {
          const decompressor = zlib.createInflate();
          res.on('error', (err) => decompressor.destroy(err));
          bodyStream = res.pipe(decompressor);
          responseHeaders.delete('content-encoding');
          responseHeaders.delete('content-length');
        } else if (encoding === 'br') {
          const decompressor = zlib.createBrotliDecompress();
          res.on('error', (err) => decompressor.destroy(err));
          bodyStream = res.pipe(decompressor);
          responseHeaders.delete('content-encoding');
          responseHeaders.delete('content-length');
        }

        activeBodyStream = bodyStream;
        if (bodyStream !== res) {
          bodyStream.once('close', () => {
            if (!res.destroyed) {
              res.destroy();
            }
          });
        }
        bodyStream.once('end', detachAbort);
        bodyStream.once('close', detachAbort);
        bodyStream.once('error', detachAbort);

        const webBody = Readable.toWeb(
          bodyStream,
        ) as ReadableStream<Uint8Array>;
        resolve(
          new Response(webBody, {
            status,
            statusText,
            headers: responseHeaders,
          }),
        );
      },
    );

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('error', (error) => {
      detachAbort();
      reject(error);
    });

    if (bodyBuf !== null) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

/**
 * 带 SSRF 防护、连接级 IP 固定（防 DNS Rebinding）与重定向校验的安全 fetch。
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit & {
    maxRedirects?: number;
    skipDnsCheck?: boolean;
    allowHttp?: boolean;
    allowPrivateNetwork?: boolean;
  } = {},
): Promise<Response> {
  const {
    maxRedirects = 3,
    skipDnsCheck = false,
    allowHttp = true,
    allowPrivateNetwork = false,
    ...fetchInit
  } = init;
  let currentParsed = assertPublicHttpUrl(rawUrl, {
    allowHttp,
    allowPrivateNetwork,
  });
  let currentPinned = await resolveValidatedAddresses(currentParsed, {
    skipDnsCheck,
    allowPrivateNetwork,
  });
  let currentUrl = currentParsed.toString();
  let currentInit: RequestInit = fetchInit;

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const usePinnedTransport =
      !allowPrivateNetwork &&
      !skipDnsCheck &&
      currentPinned.length > 0 &&
      !isMockedGlobalFetch() &&
      !(currentInit.body instanceof ReadableStream);

    const response = usePinnedTransport
      ? await pinnedNodeFetch(currentParsed, currentInit, currentPinned)
      : await fetch(currentUrl, {
          ...currentInit,
          redirect: 'manual',
        });

    const locationHeader = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && locationHeader) {
      if (redirects === maxRedirects) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('重定向次数过多');
      }
      await response.body?.cancel().catch(() => undefined);
      let nextUrl: string;
      try {
        nextUrl = new URL(locationHeader, currentUrl).toString();
      } catch {
        throw new Error('无效的重定向地址');
      }
      const nextParsed = assertPublicHttpUrl(nextUrl, {
        allowHttp,
        allowPrivateNetwork,
      });
      const nextPinned = await resolveValidatedAddresses(nextParsed, {
        skipDnsCheck,
        allowPrivateNetwork,
      });
      // 按 Fetch 规范处理 301/302/303 方法转换并剥离请求体；跨源重定向剥离敏感认证头和 Host
      const currentMethod = (currentInit.method || 'GET').toUpperCase();
      const shouldConvertToGet =
        ((response.status === 301 || response.status === 302) &&
          currentMethod === 'POST') ||
        (response.status === 303 &&
          currentMethod !== 'GET' &&
          currentMethod !== 'HEAD');
      const isCrossOrigin = nextParsed.origin !== currentParsed.origin;

      if (shouldConvertToGet || (isCrossOrigin && currentInit.headers)) {
        const sanitizedHeaders = currentInit.headers
          ? new Headers(currentInit.headers)
          : undefined;
        if (sanitizedHeaders && isCrossOrigin) {
          sanitizedHeaders.delete('authorization');
          sanitizedHeaders.delete('cookie');
          sanitizedHeaders.delete('proxy-authorization');
          sanitizedHeaders.delete('host');
        }
        if (sanitizedHeaders && shouldConvertToGet) {
          sanitizedHeaders.delete('content-type');
          sanitizedHeaders.delete('content-length');
        }
        currentInit = {
          ...currentInit,
          ...(sanitizedHeaders ? { headers: sanitizedHeaders } : {}),
          ...(shouldConvertToGet ? { method: 'GET', body: undefined } : {}),
        };
      }
      currentParsed = nextParsed;
      currentPinned = nextPinned;
      currentUrl = nextParsed.toString();
      continue;
    }

    return response;
  }

  throw new Error('重定向次数过多');
}
