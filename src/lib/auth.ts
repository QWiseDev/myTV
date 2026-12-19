import { NextRequest, NextResponse } from 'next/server';

import {
  AUTH_COOKIE_NAME,
  cookieDomainForHost,
  LEGACY_AUTH_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  SHARED_AUTH_COOKIE,
  SIGNED_OUT_COOKIE,
} from './auth-cookie';

export { AUTH_COOKIE_NAME, LEGACY_AUTH_COOKIE_NAME, SESSION_MAX_AGE_MS };
const SESSION_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface AuthInfo {
  username?: string;
  signature?: string;
  timestamp?: number;
  loginTime?: number;
  role?: 'owner' | 'admin' | 'user';
}

export interface AuthInfoWithUsername extends AuthInfo {
  username: string;
  timestamp?: number;
}

// 两个成员都显式声明属性（optional + undefined），确保 TS 4.9 下 `!auth.authInfo` 能正确收窄
type RequireUserResult =
  | { authInfo: AuthInfoWithUsername; response?: undefined }
  | { authInfo?: undefined; response: NextResponse };

function parseAuthCookiePayload(rawCookieValue: string): AuthInfo | null {
  if (!rawCookieValue) {
    return null;
  }

  // 兼容未编码 JSON，以及历史上双重编码的 cookie
  const candidates: string[] = [];
  if (rawCookieValue.trim().startsWith('{')) {
    candidates.push(rawCookieValue);
  }
  try {
    const once = decodeURIComponent(rawCookieValue);
    candidates.push(once);
    if (once.includes('%')) {
      candidates.push(decodeURIComponent(once));
    }
  } catch {
    // 非法百分号编码时跳过 decode 分支，继续尝试原始串
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as AuthInfo;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // 继续尝试下一个候选编码格式
    }
  }

  return null;
}

/**
 * 从 cookie 字符串解析认证信息（供 SSR Server Component 等非 NextRequest 场景复用）。
 */
export function getAuthInfoFromCookieHeader(
  cookieHeader: string | null,
): AuthInfo | null {
  if (!cookieHeader) {
    return null;
  }

  const cookies = new Map<string, string>();
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (value && !cookies.has(key)) cookies.set(key, value);
  }
  return readAuthCookie((name) => cookies.get(name));
}

function readAuthCookie(get: (name: string) => string | undefined) {
  const shared = get(SHARED_AUTH_COOKIE);
  if (shared) return parseAuthCookiePayload(shared);
  if (get(SIGNED_OUT_COOKIE)) return null;
  const raw = get(AUTH_COOKIE_NAME) || get(LEGACY_AUTH_COOKIE_NAME);
  return raw ? parseAuthCookiePayload(raw) : null;
}

export function getAuthInfoFromCookie(request: NextRequest): AuthInfo | null {
  return readAuthCookie((name) => request.cookies.get(name)?.value);
}

/**
 * 判断请求是否走 HTTPS，用于动态配置 Cookie Secure 属性。
 */
export function isHttpsRequest(request?: NextRequest): boolean {
  if (!request) {
    return false;
  }
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    ?.toLowerCase();
  if (forwardedProto) {
    return forwardedProto === 'https';
  }
  return request.nextUrl?.protocol === 'https:';
}

export function getAuthCookieOptions(
  request?: NextRequest,
  expires: Date = new Date(Date.now() + SESSION_MAX_AGE_MS),
) {
  return {
    path: '/',
    expires,
    sameSite: 'lax' as const, // 支持 PWA
    httpOnly: false, // 客户端 getAuthInfoFromBrowserCookie 需要读取
    secure: isHttpsRequest(request),
  };
}

function sharedDomain(request?: NextRequest) {
  if (!request || !isHttpsRequest(request)) return undefined;
  const host =
    request.headers.get('host')?.split(':')[0].toLowerCase() ??
    request.nextUrl?.hostname;
  return host
    ? cookieDomainForHost(host, process.env.AUTH_COOKIE_DOMAIN)
    : undefined;
}

function hasLocalCookie(request: NextRequest) {
  return Boolean(
    request.cookies.get(AUTH_COOKIE_NAME)?.value ||
    request.cookies.get(LEGACY_AUTH_COOKIE_NAME)?.value,
  );
}

export function hasAuthCookie(request: NextRequest): boolean {
  return Boolean(
    request.cookies.get(SHARED_AUTH_COOKIE)?.value || hasLocalCookie(request),
  );
}

function clearLocalCookies(response: NextResponse, request?: NextRequest) {
  const expired = getAuthCookieOptions(request, new Date(0));
  response.cookies.set(AUTH_COOKIE_NAME, '', expired);
  response.cookies.set(LEGACY_AUTH_COOKIE_NAME, '', expired);
}

export function setAuthCookie(
  response: NextResponse,
  request: NextRequest,
  value: string,
  expires?: Date,
) {
  const options = getAuthCookieOptions(request, expires);
  const domain = sharedDomain(request);
  if (!domain) {
    response.cookies.set(AUTH_COOKIE_NAME, value, options);
    return response;
  }
  clearLocalCookies(response, request);
  response.cookies.set(SHARED_AUTH_COOKIE, value, { ...options, domain });
  response.cookies.set(SIGNED_OUT_COOKIE, '', {
    ...options,
    domain,
    expires: new Date(0),
  });
  return response;
}

// 仅在页面请求通过验签后迁移。沿用原始签发时间，不延长会话。
export function migrateAuthCookie(
  response: NextResponse,
  request: NextRequest,
  authInfo: AuthInfo,
) {
  if (!sharedDomain(request) || !hasLocalCookie(request)) return response;
  if (request.cookies.get(SHARED_AUTH_COOKIE)?.value) {
    clearLocalCookies(response, request);
    return response;
  }
  if (!authInfo.timestamp || request.cookies.get(SIGNED_OUT_COOKIE)?.value)
    return response;
  return setAuthCookie(
    response,
    request,
    JSON.stringify(authInfo),
    new Date(authInfo.timestamp + SESSION_MAX_AGE_MS),
  );
}

export function clearAuthCookiesOnResponse(
  response: NextResponse,
  request?: NextRequest,
): NextResponse {
  clearLocalCookies(response, request);
  const domain = sharedDomain(request);
  if (domain) {
    const options = { ...getAuthCookieOptions(request), domain };
    response.cookies.set(SHARED_AUTH_COOKIE, '', {
      ...options,
      expires: new Date(0),
    });
    // 其他域名的旧单站 Cookie 只能由对应站点清理，退出标记覆盖它们的最长剩余寿命。
    response.cookies.set(SIGNED_OUT_COOKIE, '1', options);
  }
  return response;
}

// 生成签名（HMAC-SHA256）
export async function generateSignature(
  data: string,
  secret: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const messageData = encoder.encode(data);

  const key = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign('HMAC', key, messageData);
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// 生成认证 Cookie（载荷包含绑定时间戳的 HMAC-SHA256 签名，不含密码）
export async function generateAuthCookie(
  username?: string,
  role?: 'owner' | 'admin' | 'user',
): Promise<string> {
  const authData: AuthInfo = { role: role || 'user' };

  if (username && process.env.PASSWORD) {
    const now = Date.now();
    authData.username = username;
    authData.timestamp = now;
    authData.loginTime = now;
    authData.signature = await generateSignature(
      `${username}.${now}`,
      process.env.PASSWORD,
    );
  }

  return JSON.stringify(authData);
}

export function isSessionTimestampValid(
  timestamp: unknown,
  now = Date.now(),
): timestamp is number {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return false;
  }
  if (timestamp > now + SESSION_CLOCK_SKEW_MS) {
    return false;
  }
  return now - timestamp <= SESSION_MAX_AGE_MS;
}

// 验证签名（HMAC-SHA256，与登录/中间件共用同一密钥口径）
export async function verifySignature(
  data: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  if (
    !secret ||
    !signature ||
    signature.length % 2 !== 0 ||
    !/^[0-9a-f]+$/i.test(signature)
  ) {
    return false;
  }

  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const messageData = encoder.encode(data);

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      keyData,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );

    const bytes = signature.match(/.{2}/g);
    if (!bytes) {
      return false;
    }
    const signatureBuffer = new Uint8Array(
      bytes.map((byte) => parseInt(byte, 16)),
    );

    return await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBuffer,
      messageData,
    );
  } catch (error) {
    console.error('签名验证失败:', error);
    return false;
  }
}

/**
 * 校验认证 Cookie 载荷：必须包含 username、合法签名与有效未过期时间戳。
 * 优先校验新格式 `${username}.${timestamp}`；仅当无 timestamp 时直接拒绝，
 * 避免客户端剥离或伪造 timestamp 延长过期时间。
 */
export async function verifyAuthInfo(
  authInfo: AuthInfo | null,
  secret: string | undefined,
): Promise<{ username: string; timestamp: number } | null> {
  if (!authInfo?.username || !authInfo.signature || !secret) {
    return null;
  }

  if (!isSessionTimestampValid(authInfo.timestamp)) {
    return null;
  }

  const isValid = await verifySignature(
    `${authInfo.username}.${authInfo.timestamp}`,
    authInfo.signature,
    secret,
  );
  return isValid
    ? { username: authInfo.username, timestamp: authInfo.timestamp }
    : null;
}

/**
 * 在路由内解析并严格验签真实登录用户：无 cookie、缺字段、过期或验签失败一律返回 null。
 */
export async function resolveRequestUser(
  request: NextRequest,
): Promise<{ username: string; timestamp: number } | null> {
  const authInfo = getAuthInfoFromCookie(request);
  return verifyAuthInfo(authInfo, process.env.PASSWORD);
}

/**
 * API 路由的用户鉴权守卫：校验 cookie 存在性、HMAC-SHA256 签名及会话有效期，
 * 失败一律返回 401 响应。与 ensureUserAccessOrResponse 保持相同约定。
 */
export async function requireUser(
  request: NextRequest,
): Promise<RequireUserResult> {
  const authInfo = getAuthInfoFromCookie(request);
  const verified = await verifyAuthInfo(authInfo, process.env.PASSWORD);
  if (!verified || !authInfo) {
    return {
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }
  return {
    authInfo: {
      ...authInfo,
      username: verified.username,
      timestamp: verified.timestamp,
    },
  };
}

// 从cookie获取认证信息 (客户端使用)
export function getAuthInfoFromBrowserCookie(): AuthInfo | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const authInfo = getAuthInfoFromCookieHeader(document.cookie);
    if (
      authInfo &&
      authInfo.timestamp !== undefined &&
      !isSessionTimestampValid(authInfo.timestamp)
    ) {
      return null;
    }
    return authInfo;
  } catch {
    return null;
  }
}
