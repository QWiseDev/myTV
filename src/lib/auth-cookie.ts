export const AUTH_COOKIE_NAME = 'user_auth';
export const LEGACY_AUTH_COOKIE_NAME = 'auth';
// 独立命名，避免同名的旧单站 Cookie 和域 Cookie 被浏览器按不同顺序发送。
export const SHARED_AUTH_COOKIE = 'mytv_session';
// 纯前端展示提示 Cookie（仅含 username/role/timestamp/shared，严禁含签名；服务端鉴权绝不信任此 Cookie）
export const AUTH_UI_COOKIE = 'mytv_auth_ui';
export const SIGNED_OUT_COOKIE = 'mytv_signed_out';
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function cookieDomainForHost(host: string, configured?: string) {
  const domain = configured?.trim().toLowerCase().replace(/^\./, '');
  if (
    !domain ||
    !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(domain) ||
    (host !== domain && !host.endsWith('.' + domain))
  )
    return undefined;
  return domain;
}

export function browserCookieDomain() {
  const configured = document.querySelector<HTMLScriptElement>(
    'script[data-auth-domain]',
  )?.dataset.authDomain;
  return location.protocol === 'https:'
    ? cookieDomainForHost(location.hostname, configured)
    : undefined;
}

export function sharesLoginWith(url: string) {
  const domain = browserCookieDomain();
  const target = new URL(url);
  if (
    !domain ||
    target.protocol !== 'https:' ||
    !cookieDomainForHost(target.hostname, domain)
  ) {
    return false;
  }
  const parts = document.cookie.split(';').map((part) => part.trim());
  if (parts.some((part) => part.startsWith(SHARED_AUTH_COOKIE + '='))) {
    return true;
  }
  const uiPart = parts.find((part) => part.startsWith(AUTH_UI_COOKIE + '='));
  if (!uiPart) return false;
  try {
    const raw = uiPart.slice(AUTH_UI_COOKIE.length + 1);
    const parsed = JSON.parse(decodeURIComponent(raw)) as { shared?: boolean };
    return Boolean(parsed?.shared);
  } catch {
    return false;
  }
}
