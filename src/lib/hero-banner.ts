import type { HeroBannerItem } from '@/lib/admin.types';

/** 后台可配置的自定义 Banner 上限（首页轮播展示前 8 条，多出的可作备用排序/启停） */
export const MAX_HERO_BANNERS = 30;

/** 校验跳转链接：允许站内相对路径（单斜杠开头）或 http(s) URL，拒绝 javascript:/data: 等协议 */
export function isSafeBannerHref(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 校验图片地址：允许站内相对路径或 http(s) URL */
export function isSafeBannerImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 判断是否为外部 http(s) 链接 */
export function isExternalBannerHref(href: string): boolean {
  return /^https?:\/\//i.test(href.trim());
}

export interface HeroBannerInput {
  title?: unknown;
  poster?: unknown;
  backdrop?: unknown;
  year?: unknown;
  rate?: unknown;
  badgeLabel?: unknown;
  overview?: unknown;
  doubanId?: unknown;
  href?: unknown;
  disabled?: unknown;
}

function normalizeOptionalText(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function parseOptionalDoubanId(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  if (!Number.isInteger(num) || num <= 0) return undefined;
  return num;
}

/**
 * 校验并归一化单个自定义 Banner 输入，失败时返回具体错误信息。
 */
export function normalizeHeroBannerInput(
  input: HeroBannerInput,
):
  | { ok: true; value: Omit<HeroBannerItem, 'id'> }
  | { ok: false; error: string } {
  const title = normalizeOptionalText(input.title, 120);
  if (!title) {
    return { ok: false, error: '片名不能为空' };
  }

  const poster = normalizeOptionalText(input.poster, 1000);
  if (poster && !isSafeBannerImageUrl(poster)) {
    return { ok: false, error: '海报地址仅支持 http(s) 链接或站内路径' };
  }

  const backdrop = normalizeOptionalText(input.backdrop, 1000);
  if (backdrop && !isSafeBannerImageUrl(backdrop)) {
    return { ok: false, error: '横图地址仅支持 http(s) 链接或站内路径' };
  }

  const href = normalizeOptionalText(input.href, 1000);
  if (href && !isSafeBannerHref(href)) {
    return { ok: false, error: '跳转链接仅支持站内路径或 http(s) 链接' };
  }

  const year = normalizeOptionalText(input.year, 20);
  const rate = normalizeOptionalText(input.rate, 20);
  const badgeLabel = normalizeOptionalText(input.badgeLabel, 24);
  const overview = normalizeOptionalText(input.overview, 500);

  let doubanId: number | undefined;
  if (
    input.doubanId !== undefined &&
    input.doubanId !== null &&
    String(input.doubanId).trim() !== ''
  ) {
    doubanId = parseOptionalDoubanId(input.doubanId);
    if (!doubanId) {
      return { ok: false, error: '豆瓣 ID 必须为正整数' };
    }
  }

  const disabled = Boolean(input.disabled);

  return {
    ok: true,
    value: {
      title,
      ...(poster ? { poster } : {}),
      ...(backdrop ? { backdrop } : {}),
      ...(year ? { year } : {}),
      ...(rate ? { rate } : {}),
      ...(badgeLabel ? { badgeLabel } : {}),
      ...(overview ? { overview } : {}),
      ...(doubanId ? { doubanId } : {}),
      ...(href ? { href } : {}),
      disabled,
    },
  };
}
