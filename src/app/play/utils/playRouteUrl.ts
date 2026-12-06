import { replacePlayPageUrl } from '@/lib/play-navigation';

export interface PlayRouteUrlParams {
  source: string;
  id: string;
  title: string;
  year?: string | null;
  doubanId?: number | null;
  /** 可选基准 URL，默认取当前 window.location.href */
  baseUrl?: string;
}

/**
 * 同步更新播放页地址栏参数（保留无关参数，清理旧版 poster/prefer/fsource/fid 临时参数）。
 * 统一收口首屏初始化、后台元数据补全与换源三处的地址栏更新，避免参数清理口径漂移。
 */
export function syncPlayRouteUrl(params: PlayRouteUrlParams): string | null {
  const baseUrl =
    params.baseUrl ??
    (typeof window !== 'undefined' ? window.location.href : '');
  if (!baseUrl) return null;

  const nextUrl = new URL(baseUrl);
  nextUrl.searchParams.set('source', params.source);
  nextUrl.searchParams.set('id', params.id);
  nextUrl.searchParams.set('title', params.title);

  const normalizedYear = params.year?.trim() || '';
  if (normalizedYear) {
    nextUrl.searchParams.set('year', normalizedYear);
  } else {
    nextUrl.searchParams.delete('year');
  }

  // 封面不再进地址栏：由详情接口 / 播放记录兜底回填；旧的 poster 参数在此清掉
  nextUrl.searchParams.delete('poster');

  if (typeof params.doubanId === 'number' && params.doubanId > 0) {
    nextUrl.searchParams.set('douban_id', String(params.doubanId));
  } else {
    nextUrl.searchParams.delete('douban_id');
  }

  nextUrl.searchParams.delete('prefer');
  nextUrl.searchParams.delete('fsource');
  nextUrl.searchParams.delete('fid');

  const result = nextUrl.toString();
  replacePlayPageUrl(result);
  return result;
}
