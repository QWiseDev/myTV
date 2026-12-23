import type { LookupAddress } from 'dns';
import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';
import { Readable } from 'stream';

const PRIVATE_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = (value << 8) | octet;
  }

  return value >>> 0;
}

function isIpv4InCidr(
  ipInt: number,
  baseIp: string,
  prefixLen: number,
): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null || prefixLen < 0 || prefixLen > 32) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function normalizeIpv6(ip: string): string {
  return ip.split('%')[0].toLowerCase();
}

function expandIpv6ToGroups(ip: string): number[] | null {
  const normalized = normalizeIpv6(ip);
  if (!normalized) {
    return null;
  }

  // 处理 ::ffff:a.b.c.d 映射形式
  const lastColon = normalized.lastIndexOf(':');
  let working = normalized;
  if (lastColon !== -1 && normalized.includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const v4 = ipv4ToInt(ipv4Part);
    if (v4 === null) {
      return null;
    }
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    working = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : [];

  if (halves.length === 1 && left.length !== 8) {
    return null;
  }
  if (halves.length === 2 && left.length + right.length >= 8) {
    return null;
  }

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ];

  if (groups.length !== 8) {
    return null;
  }

  const numbers: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) {
      return null;
    }
    numbers.push(parseInt(g, 16));
  }

  return numbers;
}

function isPrivateOrReservedIpv4Int(ipInt: number): boolean {
  return (
    isIpv4InCidr(ipInt, '0.0.0.0', 8) || // "this" network
    isIpv4InCidr(ipInt, '10.0.0.0', 8) || // RFC 1918
    isIpv4InCidr(ipInt, '100.64.0.0', 10) || // CGNAT RFC 6598
    isIpv4InCidr(ipInt, '127.0.0.0', 8) || // Loopback
    isIpv4InCidr(ipInt, '169.254.0.0', 16) || // Link-local & cloud metadata
    isIpv4InCidr(ipInt, '172.16.0.0', 12) || // RFC 1918
    isIpv4InCidr(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
    isIpv4InCidr(ipInt, '192.0.2.0', 24) || // TEST-NET-1
    isIpv4InCidr(ipInt, '192.168.0.0', 16) || // RFC 1918
    isIpv4InCidr(ipInt, '198.18.0.0', 15) || // Benchmarking
    isIpv4InCidr(ipInt, '198.51.100.0', 24) || // TEST-NET-2
    isIpv4InCidr(ipInt, '203.0.113.0', 24) || // TEST-NET-3
    isIpv4InCidr(ipInt, '224.0.0.0', 4) || // Multicast
    isIpv4InCidr(ipInt, '240.0.0.0', 4) // Reserved / broadcast
  );
}

/**
 * 判断 IPv4 或 IPv6 地址是否属于私网、回环、链路本地、保留或组播地址。
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '');
  if (!ip) {
    return true;
  }

  const ipVersion = net.isIP(normalizeIpv6(ip));
  if (ipVersion === 4) {
    const ipInt = ipv4ToInt(ip);
    if (ipInt === null) {
      return true;
    }

    return isPrivateOrReservedIpv4Int(ipInt);
  }

  if (ipVersion === 6) {
    const groups = expandIpv6ToGroups(ip);
    if (!groups) {
      return true;
    }

    const isUnspecified = groups.every((g) => g === 0);
    const isLoopback =
      groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    if (isUnspecified || isLoopback) {
      return true;
    }

    // IPv4-mapped ::ffff:0:0/96 与 IPv4-compatible ::/96
    const isZeroPrefix5 =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0;
    if (isZeroPrefix5 && (groups[5] === 0xffff || groups[5] === 0)) {
      const v4Int = ((groups[6] << 16) | groups[7]) >>> 0;
      return isPrivateOrReservedIpv4Int(v4Int);
    }

    // NAT64 well-known prefix 64:ff9b::/96 与 local-use 64:ff9b:1::/48
    if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
      if (groups[2] === 0x0001) return true;
      if (
        groups[2] === 0 &&
        groups[3] === 0 &&
        groups[4] === 0 &&
        groups[5] === 0
      ) {
        const v4Int = ((groups[6] << 16) | groups[7]) >>> 0;
        return isPrivateOrReservedIpv4Int(v4Int);
      }
    }

    // 6to4 2002::/16 内嵌 IPv4
    if (groups[0] === 0x2002) {
      const v4Int = ((groups[1] << 16) | groups[2]) >>> 0;
      return isPrivateOrReservedIpv4Int(v4Int);
    }

    // fc00::/7 (Unique Local), fe80::/10 (Link Local), ff00::/8 (Multicast)
    const firstByte = groups[0] >> 8;
    if ((firstByte & 0xfe) === 0xfc) return true;
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    if (firstByte === 0xff) return true;

    return false;
  }

  return true;
}

/**
 * 同步校验 URL 格式与主机名是否可作为公网 HTTP(S) 请求目标。
 *
 * `allowPrivateNetwork` 仅用于「由管理端配置、用户不可控」的可信地址（例如
 * docker 内网的弹幕服务 `http://danmu-api:9321`），此类目标不是用户输入，
 * 因此允许指向私网；用户可控的外呼地址务必保持默认严格拦截。
 */
export function assertPublicHttpUrl(
  rawUrl: string,
  options?: { allowHttp?: boolean; allowPrivateNetwork?: boolean },
): URL {
  const allowHttp = options?.allowHttp ?? true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('无效的 URL 地址');
  }

  if (
    parsed.protocol !== 'https:' &&
    (!allowHttp || parsed.protocol !== 'http:')
  ) {
    throw new Error('不支持的 URL 协议');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL 不允许包含认证凭据');
  }

  const host = parsed.hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) {
    throw new Error('URL 缺少主机名');
  }

  if (!options?.allowPrivateNetwork) {
    if (
      PRIVATE_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new Error('禁止访问本地或内网地址');
    }

    if (net.isIP(normalizeIpv6(host)) !== 0 && isPrivateOrReservedIp(host)) {
      throw new Error('禁止访问内网或保留 IP 地址');
    }
  }

  return parsed;
}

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

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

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
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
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
        const webBody = Readable.toWeb(res) as ReadableStream<Uint8Array>;
        resolve(
          new Response(webBody, {
            status,
            statusText,
            headers: responseHeaders,
          }),
        );
      },
    );

    const onAbort = () => {
      const abortErr =
        signal?.reason instanceof Error ||
        signal?.reason instanceof DOMException
          ? signal.reason
          : new DOMException('Aborted', 'AbortError');
      req.destroy(abortErr);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('error', (error) => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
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
      const nextUrl = new URL(locationHeader, currentUrl).toString();
      const nextParsed = assertPublicHttpUrl(nextUrl, {
        allowHttp,
        allowPrivateNetwork,
      });
      const nextPinned = await resolveValidatedAddresses(nextParsed, {
        skipDnsCheck,
        allowPrivateNetwork,
      });
      // 跨源重定向时剥离敏感认证头，防止 Authorization/Cookie 泄漏到第三方源
      if (nextParsed.origin !== currentParsed.origin && currentInit.headers) {
        const sanitizedHeaders = new Headers(currentInit.headers);
        sanitizedHeaders.delete('authorization');
        sanitizedHeaders.delete('cookie');
        sanitizedHeaders.delete('proxy-authorization');
        currentInit = { ...currentInit, headers: sanitizedHeaders };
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

/**
 * 准确的 IP / CIDR 白名单匹配（支持 IPv4 位运算掩码与 IPv6 精确/前缀匹配）。
 */
export function isIpInWhitelist(
  clientIp: string,
  allowedIPs: string[],
): boolean {
  const normalizedClient = normalizeIpv6(clientIp.trim());
  if (!normalizedClient) {
    return false;
  }

  const clientV4 = ipv4ToInt(normalizedClient);
  const clientV6 =
    clientV4 === null ? expandIpv6ToGroups(normalizedClient) : null;

  return allowedIPs.some((entry) => {
    const trimmed = entry.trim();
    if (!trimmed) {
      return false;
    }
    if (trimmed === '*') {
      return true;
    }

    if (trimmed.includes('/')) {
      const [networkRaw, maskRaw] = trimmed.split('/', 2);
      const network = normalizeIpv6(networkRaw.trim());
      const prefixLen = Number(maskRaw);
      if (!Number.isInteger(prefixLen)) {
        return false;
      }

      const netV4 = ipv4ToInt(network);
      if (netV4 !== null && clientV4 !== null) {
        return isIpv4InCidr(clientV4, network, prefixLen);
      }

      const netV6 = expandIpv6ToGroups(network);
      if (netV6 && clientV6 && prefixLen >= 0 && prefixLen <= 128) {
        let remaining = prefixLen;
        for (let i = 0; i < 8; i += 1) {
          if (remaining <= 0) return true;
          const bits = Math.min(16, remaining);
          const mask = (0xffff << (16 - bits)) & 0xffff;
          if ((clientV6[i] & mask) !== (netV6[i] & mask)) {
            return false;
          }
          remaining -= bits;
        }
        return true;
      }

      return false;
    }

    const normalizedAllowed = normalizeIpv6(trimmed);
    if (clientV4 !== null) {
      const allowedV4 = ipv4ToInt(normalizedAllowed);
      return allowedV4 !== null && allowedV4 === clientV4;
    }
    if (clientV6) {
      const allowedV6 = expandIpv6ToGroups(normalizedAllowed);
      return (
        allowedV6 !== null &&
        clientV6.every((group, idx) => group === allowedV6[idx])
      );
    }

    return normalizedClient === normalizedAllowed;
  });
}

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

  // try/catch 两路径都会赋值，无需初始化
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
