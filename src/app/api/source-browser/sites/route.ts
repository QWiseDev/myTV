import { NextRequest, NextResponse } from 'next/server';

import {
  type ApiSite,
  getAdultApiSites,
  getAvailableApiSites,
} from '@/lib/config';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import { getGuestHomeAggregatedRows } from '@/lib/guest-home.server';
import {
  checkGuestRateLimit,
  getGuestSources,
  requireGuestAccessOrResponse,
} from '@/lib/guest-source';
import { markRequestScoped } from '@/lib/request-scope';
import {
  fetchSourceVideoList,
  getBrowsableCategories,
} from '@/lib/source-browser.server';
import {
  computeBrowserCacheControl,
  type GuestHomeCategoryRow,
  pickDefaultSourceCategory,
  type SourceCategoryItem,
  type SourceSiteItem,
  type SourceVideoListResult,
} from '@/lib/source-browser-shared';

async function buildSitesPayload(options: {
  availableSites: ApiSite[];
  isAdultModule: boolean;
  includeCategories: boolean;
  includeList: boolean;
  includeCategoryRows?: boolean;
}) {
  const validSites = options.availableSites.filter((s) =>
    Boolean(s.api?.trim()),
  );

  // 只对当前有权浏览的源补齐缺失的分类。
  let probes: Array<{
    site: ApiSite;
    categories: SourceCategoryItem[];
    freshUntil: number;
  }> = [];
  // 两分支全覆盖，无需初始化
  let capableSites: ApiSite[];
  if (options.includeCategories) {
    const cachedCategoriesMap = await getBrowsableCategories(validSites);
    probes = validSites.map((site) => {
      const cached = cachedCategoriesMap.get(site.key);
      return {
        site,
        categories: cached?.categories ?? [],
        freshUntil: cached?.freshUntil ?? 0,
      };
    });
    capableSites = probes
      .filter((p) => p.categories.length > 0)
      .map((p) => p.site);
  } else {
    capableSites = validSites;
  }

  const sources: SourceSiteItem[] = capableSites.map((s) => ({
    key: s.key,
    name: s.name,
    api: s.api,
  }));

  const firstSite = capableSites[0];
  const firstProbe = probes.find((p) => p.site.key === firstSite?.key);
  let initialCategories: SourceCategoryItem[] | undefined;
  let initialCategory: string | number | undefined;
  let initialList: SourceVideoListResult | undefined;
  let categoryRows: GuestHomeCategoryRow[] | undefined;
  let categoryRowsFreshUntil = 0;

  if (options.includeCategories && firstSite) {
    // 首个源的探测结果可直接复用，避免同源重复回上游
    const firstCategories = firstProbe?.categories;
    if (firstCategories && firstCategories.length > 0) {
      initialCategories = firstCategories;
      const picked = pickDefaultSourceCategory(
        firstCategories,
        options.isAdultModule,
      );
      if (picked) {
        initialCategory = picked.type_id;
        if (options.includeList) {
          try {
            initialList = await fetchSourceVideoList(
              firstSite,
              String(picked.type_id),
              1,
            );
          } catch {
            // 预取列表失败不阻塞 sites 返回，由客户端回退请求列表接口
          }
        }
      }
    }
  }

  // 访客首页聚合分区行：多源组内挑选 + 跨源合并去重，命中 Redis 聚合缓存时毫秒级返回
  if (options.includeCategoryRows) {
    const aggregated = await getGuestHomeAggregatedRows();
    if (aggregated.rows.length > 0) {
      categoryRows = aggregated.rows;
      categoryRowsFreshUntil = aggregated.freshUntil;
    }
  }

  // 浏览器缓存头：取所有可用源缓存中最早的下次刷新时间 - 1 分钟，
  // 源清单在窗口内不再重复请求服务器
  const freshUntils = probes
    .filter((p) => p.categories.length > 0)
    .map((p) => p.freshUntil)
    .filter((v) => v > 0);
  if (categoryRowsFreshUntil > 0) {
    freshUntils.push(categoryRowsFreshUntil);
  }
  // 若仍有源在初始化，避免浏览器长时间缓存不完整的源清单。
  const pending = probes.some((probe) => !probe.freshUntil);
  const minFreshUntil =
    !pending && freshUntils.length ? Math.min(...freshUntils) : 0;

  return {
    payload: {
      sources,
      ...(initialCategories ? { initialCategories } : {}),
      ...(initialCategory !== undefined ? { initialCategory } : {}),
      ...(initialList ? { initialList } : {}),
      ...(categoryRows && categoryRows.length > 0 ? { categoryRows } : {}),
    },
    minFreshUntil,
  };
}

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const includeCategories =
      request.nextUrl.searchParams.get('includeCategories') === '1';
    const includeList = request.nextUrl.searchParams.get('includeList') === '1';
    const includeCategoryRows =
      request.nextUrl.searchParams.get('includeCategoryRows') === '1';
    const user = await resolveActiveRequestUser(request);

    if (!user) {
      // 访客：访客访问关闭时直接 401；开启时仅返回访客源集合，缺失时返回空列表
      const guestDenied = await requireGuestAccessOrResponse(null);
      if (guestDenied) return guestDenied;
      const rateLimited = await checkGuestRateLimit(request, 'sites');
      if (rateLimited) return rateLimited;

      const guestSources = await getGuestSources();
      const { payload, minFreshUntil } = await buildSitesPayload({
        availableSites: guestSources,
        isAdultModule: false,
        includeCategories,
        includeList,
        includeCategoryRows,
      });
      const cacheControl = computeBrowserCacheControl(minFreshUntil, 'private');
      return NextResponse.json(payload, {
        headers: { 'Cache-Control': cacheControl, Vary: 'Cookie' },
      });
    }

    // 黄果模块：group=adult 时仅返回成人源（登录用户可用，访客已在上方拦截）
    const group = request.nextUrl.searchParams.get('group');
    const isAdultModule = group === 'adult';
    const availableSites = isAdultModule
      ? await getAdultApiSites(user.username)
      : await getAvailableApiSites(user.username);

    const { payload, minFreshUntil } = await buildSitesPayload({
      availableSites,
      isAdultModule,
      includeCategories,
      includeList,
      includeCategoryRows,
    });
    const cacheControl = computeBrowserCacheControl(minFreshUntil, 'private');
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': cacheControl, Vary: 'Cookie' },
    });
  } catch (error) {
    return NextResponse.json({ error: '获取源列表失败' }, { status: 500 });
  }
}
