import { createHmac, timingSafeEqual } from 'node:crypto';

import { getConfig } from './config';
import { decryptToken, deployment, nodeId, policy } from './deployment.server';
import { resolveAllowedSourceForRequest } from './guest-source';
import {
  resolveLiveProxySource,
  resolveSegmentProxy,
  type SegmentProxyConfig,
} from './live-proxy';
import { requireActiveUser } from './user-access';

// 凭证绑定当前节点、片源、接口及完整目标地址，防止重用授权转发任意 URL。
function ticket(endpoint: string, params: URLSearchParams, expires: string) {
  const secret = process.env.PASSWORD;
  if (!secret) throw new Error('缺少站点签名配置');
  const fields = [
    nodeId(),
    endpoint,
    params.get('kind'),
    params.get('klmtv-source'),
    params.get('url'),
    params.get('via'),
    params.get('stream'),
    expires,
  ];
  return createHmac('sha256', secret)
    .update(JSON.stringify(fields))
    .digest('base64url');
}
export function localMediaUrl(
  base: string,
  endpoint: string,
  params: URLSearchParams,
) {
  if (params.get('kind') === 'vod') {
    const expires = String(Math.floor(Date.now() / 1000) + 4 * 60 * 60);
    params.set('expires', expires);
    params.set('ticket', ticket(endpoint, params, expires));
  }
  return base + '/' + endpoint + '?' + params;
}
export async function authorizeMedia(request: Request) {
  const { pathname, searchParams: params } = new URL(request.url);
  if (params.get('kind') === 'vod') {
    const expires = params.get('expires') ?? '';
    const value = Buffer.from(params.get('ticket') ?? '');
    if (process.env.PASSWORD && Number(expires) > Date.now() / 1000) {
      const expected = Buffer.from(
        ticket(pathname.split('/').pop()!, params, expires),
      );
      if (
        value.length === expected.length &&
        timingSafeEqual(value, expected)
      ) {
        const active = await requireActiveUser(request);
        if (!active.response) return { username: active.authInfo.username };
        if (active.response.status === 401) return { username: null };
        return { response: active.response };
      }
    }
    return {
      response: Response.json({ error: '无效播放授权' }, { status: 403 }),
    };
  }
  const user = await requireActiveUser(request);
  return user.response
    ? { response: user.response }
    : { username: user.authInfo.username };
}

export async function mediaSource(
  source: string | null,
  vod: boolean,
  user: string | null,
) {
  if (!source) return null;
  if (!vod)
    return user ? resolveLiveProxySource(await getConfig(), source) : null;
  if (!(await resolveAllowedSourceForRequest(user, source))) return null;
  return { ua: 'Mozilla/5.0', direct: false };
}
export async function assignedProxies() {
  const config = await deployment();
  if (config.proxies.length)
    return config.proxies
      .filter((item) => item.enabled && item.nodes.includes(nodeId()))
      .sort((a, b) => a.priority - b.priority)
      .map((item) => ({
        id: item.id,
        baseUrl: item.url,
        token: decryptToken(config, item.id),
      }));
  const legacy = resolveSegmentProxy(await getConfig());
  return legacy ? [{ ...legacy, id: 'legacy' }] : [];
}
const VOD_SIGNED_MEDIA_TTL_SECONDS = 4 * 60 * 60;
const LIVE_SIGNED_MEDIA_TTL_SECONDS = 900;

export function signedMediaUrl(
  proxy: SegmentProxyConfig,
  url: string,
  ua: string,
  vod = false,
) {
  const params = new URLSearchParams({ url, ua });
  if (proxy.token) {
    // 点播 m3u8 仅开播拉取一次，分片签名有效期需与 localMediaUrl 一致（4h），
    // 否则 15 分钟后剩余分片都会因 expires 过期返回 403。
    const ttl = vod
      ? VOD_SIGNED_MEDIA_TTL_SECONDS
      : LIVE_SIGNED_MEDIA_TTL_SECONDS;
    const expires = String(Math.floor(Date.now() / 1000) + ttl);
    params.set('expires', expires);
    params.set(
      'sig',
      createHmac('sha256', proxy.token)
        .update(JSON.stringify([url, ua, expires]))
        .digest('base64url'),
    );
  }
  return proxy.baseUrl + '/segment?' + params;
}
export async function playbackRoutes(
  source: string,
  url: string,
  ua: string,
  vod: boolean,
  hls: boolean,
) {
  const { allow } = await policy();
  const params = new URLSearchParams({
    url,
    'klmtv-source': source,
    kind: vod ? 'vod' : 'live',
  });
  const routes: string[] = [];
  const playlist = (via: string) => {
    const query = new URLSearchParams(params);
    query.set('via', via);
    query.set('format', '.m3u8');
    return localMediaUrl('/api/proxy', 'm3u8', query);
  };
  const proxies = await assignedProxies();
  for (const proxy of proxies) {
    if (!hls) routes.push(signedMediaUrl(proxy, url, ua, vod));
    else if (allow.m3u8) routes.push(playlist(proxy.id));
  }
  if (hls && allow.m3u8 && allow.segment && (vod || allow.live))
    routes.push(playlist('self'));
  if (!hls && (vod ? allow.mp4 : allow.live)) {
    params.set('stream', '1');
    routes.push(localMediaUrl('/api/proxy', 'segment', params));
  }
  return routes;
}
