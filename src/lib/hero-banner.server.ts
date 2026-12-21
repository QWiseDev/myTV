import type { HeroBannerItem } from '@/lib/admin.types';
import { getConfig } from '@/lib/config';
import { isSafeBannerHref, isSafeBannerImageUrl } from '@/lib/hero-banner';

/**
 * 读取已启用的首页自定义 Banner（按后台配置的优先顺序）。
 * 异常时静默降级返回空数组，不阻断首页渲染。
 */
export async function getEnabledHeroBanners(): Promise<HeroBannerItem[]> {
  try {
    const config = await getConfig();
    const list = config.HeroBannerConfig;
    if (!Array.isArray(list) || list.length === 0) {
      return [];
    }

    const enabled: HeroBannerItem[] = [];
    for (const item of list) {
      if (!item || item.disabled) continue;
      const title = item.title?.trim();
      if (!title || !item.id?.trim()) continue;
      enabled.push({
        id: item.id,
        title,
        ...(item.poster && isSafeBannerImageUrl(item.poster)
          ? { poster: item.poster.trim() }
          : {}),
        ...(item.backdrop && isSafeBannerImageUrl(item.backdrop)
          ? { backdrop: item.backdrop.trim() }
          : {}),
        ...(item.year?.trim() ? { year: item.year.trim() } : {}),
        ...(item.rate?.trim() ? { rate: item.rate.trim() } : {}),
        ...(item.badgeLabel?.trim()
          ? { badgeLabel: item.badgeLabel.trim() }
          : {}),
        ...(item.overview?.trim() ? { overview: item.overview.trim() } : {}),
        ...(typeof item.doubanId === 'number' && item.doubanId > 0
          ? { doubanId: item.doubanId }
          : {}),
        ...(item.href && isSafeBannerHref(item.href)
          ? { href: item.href.trim() }
          : {}),
      });
    }
    return enabled;
  } catch (error) {
    console.error('获取首页自定义 Banner 配置失败:', error);
    return [];
  }
}
