export const AUTH_COOKIE_NAME = 'user_auth';
export const LEGACY_AUTH_COOKIE_NAME = 'auth';
// 独立命名，避免同名的旧单站 Cookie 和域 Cookie 被浏览器按不同顺序发送。
export const SHARED_AUTH_COOKIE = 'mytv_session';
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
  return (
    !!domain &&
    target.protocol === 'https:' &&
    !!cookieDomainForHost(target.hostname, domain) &&
    document.cookie
      .split(';')
      .some((part) => part.trim().startsWith(SHARED_AUTH_COOKIE + '='))
  );
}
