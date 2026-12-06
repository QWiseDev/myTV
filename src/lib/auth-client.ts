'use client';

import { AUTH_STATE_CHANGED_EVENT } from '@/lib/login-modal';

export const LAST_RECORDED_LOGIN_STORAGE_KEY = 'lastRecordedLogin';

/**
 * 校验登录/注册后的 redirect 参数，仅放行站内相对路径，防止开放重定向（如 //evil.com、https://evil.com）。
 */
export function sanitizeRedirectPath(
  rawRedirect: string | null | undefined,
  fallback = '/',
): string {
  if (!rawRedirect) return fallback;
  const trimmed = rawRedirect.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

/**
 * iOS 钥匙串 / QuickType 自动填充可能不派发 React 受控 onChange，
 * 提交时以表单 DOM 实际值为准兜底（namedItem 同时兼容 id 与 name）。
 */
export function readFormInput(form: HTMLFormElement, nameOrId: string): string {
  return (
    (form.elements.namedItem(nameOrId) as HTMLInputElement | null)?.value ?? ''
  );
}

/**
 * 写入本地登入时间戳（供 SessionTracker 节流去重），并按需触发异步登入打点。
 */
export function markLoginRecordedLocally(timestamp = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LAST_RECORDED_LOGIN_STORAGE_KEY, String(timestamp));
  } catch {
    // 忽略隐私模式或存储受限异常
  }
}

export function recordLoginStat(timestamp = Date.now()): void {
  markLoginRecordedLocally(timestamp);
  if (typeof fetch === 'undefined') return;
  fetch('/api/user/my-stats', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginTime: timestamp }),
    keepalive: true,
  }).catch(() => undefined);
}

export function notifyAuthStateChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_STATE_CHANGED_EVENT));
  }
}

export interface AuthSubmitResult {
  ok: boolean;
  error?: string;
}

export async function submitLogin(params: {
  username: string;
  password: string;
}): Promise<AuthSubmitResult> {
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (res.ok) {
      return { ok: true };
    }

    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      error: data.error ?? (res.status === 401 ? '密码错误' : '服务器错误'),
    };
  } catch {
    return { ok: false, error: '网络错误，请稍后重试' };
  }
}

export async function submitRegister(params: {
  username: string;
  password: string;
  confirmPassword: string;
}): Promise<AuthSubmitResult> {
  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    if (res.ok) {
      return { ok: true };
    }

    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      error: data.error ?? '注册失败',
    };
  } catch {
    return { ok: false, error: '网络错误，请稍后重试' };
  }
}
