#!/usr/bin/env node
/**
 * 独立直播分片代理（零依赖，Node >= 18）。
 *
 * 与 myTV 内置的 /api/proxy/segment 语义一致，但可部署在离直播源更近的
 * 服务器上（如国内机器），播放器直接从这里拉分片，主站只负责改写播放列表。
 *
 * 端点（均仅支持 GET）：
 *   /segment?url=<enc>&ua=<enc>&token=<enc>
 *     分片透传：按 ua 请求上游，流式回传，附 CORS 头（播放器跨域直连用）。
 *   /fetch?url=<enc>&ua=<enc>&token=<enc>
 *     原始抓取：供 myTV 主站代取直播播放列表（服务器对服务器）。
 *     响应透传上游状态码与头，并附加 X-Final-Url（跟随重定向后的最终地址，
 *     用于主站解析播放列表内相对路径）。
 *
 * 环境变量：
 *   PORT           监听端口（默认 8100，建议只监听 127.0.0.1 由 nginx 收 TLS）
 *   PROXY_TOKEN    若设置，所有请求必须携带相同的 token 参数（防公网滥用）
 *   FETCH_TIMEOUT  建连+响应头超时毫秒数（默认 30000）
 *
 * 安全：
 *   - 仅允许 http/https 目标；拒绝回环/内网/链路本地地址（SSRF 防护）
 *   - 建议设置 PROXY_TOKEN；由 nginx 前置 TLS 与限流
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import { Readable } from 'node:stream';

const PORT = parseInt(process.env.PORT || '8100', 10);
const PROXY_TOKEN = process.env.PROXY_TOKEN || '';
const FETCH_TOKEN = process.env.FETCH_TOKEN || PROXY_TOKEN;
const FETCH_TIMEOUT = parseInt(process.env.FETCH_TIMEOUT || '30000', 10);
const MAX_REDIRECTS = 3;
const DEFAULT_UA = 'AptvPlayer/1.4.10';

/* ---------- SSRF 防护：拒绝内网/回环/链路本地目标 ---------- */

function safeTokenEquals(a, b) {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isPrivateIp(rawIp) {
  const ip = rawIp
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // 链路本地（含云元数据 169.254.169.254）
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (/^::ffff:(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
      return isPrivateIp(ip.slice(7));
    }
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(ip)) {
      const parts = ip
        .slice(7)
        .split(':')
        .map((g) => parseInt(g, 16));
      const v4 = `${parts[0] >> 8}.${parts[0] & 0xff}.${parts[1] >> 8}.${parts[1] & 0xff}`;
      return isPrivateIp(v4);
    }
    if (/^f[cd]/.test(ip)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 link local
    if (/^ff/.test(ip)) return true; // multicast
    return false;
  }
  return true;
}

function isForbiddenHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !h ||
    h === 'localhost' ||
    h === 'metadata' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(h.split('%')[0]) !== 0) {
    return isPrivateIp(h);
  }
  return false;
}

async function assertSafeTargetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const err = new Error('Malformed url');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Only http/https supported');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.username || parsed.password) {
    const err = new Error('Credentials in URL not allowed');
    err.statusCode = 400;
    throw err;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isForbiddenHost(host)) {
    const err = new Error('Forbidden target host');
    err.statusCode = 403;
    throw err;
  }
  if (net.isIP(host.split('%')[0]) === 0) {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        const err = new Error('Target host resolves to forbidden IP');
        err.statusCode = 403;
        throw err;
      }
    }
  }
  return parsed;
}

function parseRequest(req, isFetchEndpoint) {
  const { searchParams } = new URL(req.url, 'http://localhost');
  const target = searchParams.get('url');
  if (!target) {
    return { error: { status: 400, message: 'Missing url' } };
  }
  const expectedToken = isFetchEndpoint ? FETCH_TOKEN : PROXY_TOKEN;
  const expires = searchParams.get('expires');
  const now = Math.floor(Date.now() / 1000);
  // 允许点播 4 小时有效期 + 60 秒时钟漂移，避免长剧集/电影播满 15 分钟后分片签名过期 403
  const MAX_SIGNED_EXPIRES_WINDOW_SEC = 4 * 60 * 60 + 60;
  const signed =
    !isFetchEndpoint &&
    expires &&
    Number(expires) > now &&
    Number(expires) <= now + MAX_SIGNED_EXPIRES_WINDOW_SEC &&
    safeTokenEquals(
      searchParams.get('sig'),
      createHmac('sha256', expectedToken)
        .update(JSON.stringify([target, searchParams.get('ua') || '', expires]))
        .digest('base64url'),
    );
  if (
    expectedToken &&
    !signed &&
    !safeTokenEquals(searchParams.get('token') || '', expectedToken)
  ) {
    return { error: { status: 403, message: 'Invalid token' } };
  }

  // searchParams.get 已完成一次 URL 解码，禁止二次 decodeURIComponent 破坏签名 URL
  let parsed;
  try {
    parsed = new URL(target.trim());
  } catch {
    return { error: { status: 400, message: 'Malformed url' } };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: { status: 400, message: 'Only http/https supported' } };
  }
  if (isForbiddenHost(parsed.hostname)) {
    return { error: { status: 403, message: 'Forbidden target host' } };
  }

  return { target: parsed, ua: searchParams.get('ua') || DEFAULT_UA };
}

async function fetchWithSafeRedirects(initialUrl, fetchOptions) {
  let currentUrl = (
    await assertSafeTargetUrl(initialUrl.toString())
  ).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(currentUrl, {
      ...fetchOptions,
      redirect: 'manual',
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => undefined);
      if (hop === MAX_REDIRECTS) {
        const err = new Error('Too many redirects');
        err.statusCode = 502;
        throw err;
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafeTargetUrl(nextUrl)).toString();
      continue;
    }
    return { upstream: response, finalUrl: currentUrl };
  }
  const err = new Error('Too many redirects');
  err.statusCode = 502;
  throw err;
}

/* ---------- 上游请求与流式回传 ---------- */

function pipeWebStream(res, webStream, onDone) {
  const nodeStream = Readable.fromWeb(webStream);
  nodeStream.on('error', () => res.destroy());
  nodeStream.pipe(res);
  res.on('close', () => {
    nodeStream.destroy();
    if (onDone) onDone();
  });
}

async function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  if (req.url === '/health') {
    const ok =
      Boolean(PROXY_TOKEN) &&
      safeTokenEquals(req.headers.authorization, 'Bearer ' + PROXY_TOKEN);
    res.writeHead(ok ? 200 : 403, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok }));
    return;
  }
  const isFetchEndpoint = req.url.startsWith('/fetch');
  const { error, target, ua } = parseRequest(req, isFetchEndpoint);
  if (error) {
    res.writeHead(error.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: error.message }));
    return;
  }

  const controller = new AbortController();
  // 超时仅覆盖建连+响应头；body 由客户端消费背压自然调节
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  // 客户端提前断开时终止上游连接
  res.on('close', () => controller.abort());

  try {
    const { upstream, finalUrl } = await fetchWithSafeRedirects(target, {
      signal: controller.signal,
      headers: {
        'User-Agent': ua,
        Accept: isFetchEndpoint
          ? 'application/vnd.apple.mpegurl, application/x-mpegurl, application/octet-stream, */*'
          : 'video/mp2t, video/*, */*',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-cache',
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
    });

    if (!upstream.ok && upstream.status !== 206) {
      res.writeHead(upstream.status >= 500 ? 502 : upstream.status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          error: `Upstream error: ${upstream.status} ${upstream.statusText}`,
        }),
      );
      return;
    }

    const headers = { 'Access-Control-Allow-Origin': '*' };

    if (isFetchEndpoint) {
      // 供主站代取播放列表：透传状态/头 + 最终地址（重定向后）
      headers['X-Final-Url'] = finalUrl;
      headers['Cache-Control'] = 'no-store';
      for (const name of [
        'Content-Type',
        'Content-Length',
        'Content-Range',
        'Accept-Ranges',
      ]) {
        const value = upstream.headers.get(name);
        if (value) headers[name] = value;
      }
      res.writeHead(upstream.status, headers);
      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
        return;
      }
      pipeWebStream(res, upstream.body);
      return;
    }

    // 分片透传：与 myTV 内置 /api/proxy/segment 响应头保持一致
    headers['Content-Type'] =
      upstream.headers.get('Content-Type') || 'video/mp2t';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS, HEAD';
    headers['Access-Control-Allow-Headers'] =
      'Content-Type, Range, Origin, Accept, User-Agent';
    headers['Access-Control-Expose-Headers'] =
      'Content-Length, Content-Range, Content-Type, Accept-Ranges';
    headers['Cache-Control'] = 'public, max-age=300';
    for (const name of [
      'Content-Length',
      'Content-Range',
      'Accept-Ranges',
      'Last-Modified',
      'ETag',
    ]) {
      const value = upstream.headers.get(name);
      if (value) headers[name] = value;
    }
    res.writeHead(upstream.status, headers);
    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }
    pipeWebStream(res, upstream.body);
  } catch (err) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (err.statusCode) {
      res.writeHead(err.statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
      return;
    }
    if (err.name === 'AbortError') {
      res.writeHead(408, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upstream request timeout' }));
      return;
    }
    if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Network connection failed' }));
      return;
    }
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Failed to fetch upstream' }));
  } finally {
    clearTimeout(timeoutId);
  }
}

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  handleRequest(req, res).catch(() => res.destroy());
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[segment-proxy] listening on 127.0.0.1:${PORT}`);
});
