import { NextRequest, NextResponse } from 'next/server';

import { resolveRequestUser } from '@/lib/auth';
import {
  type ApiSite,
  getAdultApiSites,
  getAvailableApiSites,
} from '@/lib/config';
import { checkGuestRateLimit, getGuestSource } from '@/lib/guest-source';
import {
  fetchSourceVideoList,
  probeSourceCategories,
} from '@/lib/source-browser.server';
import {
  type SourceCategoryItem,
  type SourceSiteItem,
  type SourceVideoListResult,
  computeBrowserCacheControl,
  pickDefaultSourceCategory,
} from '@/lib/source-browser-shared';

export const runtime = 'nodejs';

async function buildSitesPayload(options: {
  availableSites: ApiSite[];
  isAdultModule: boolean;
  includeCategories: boolean;
  includeList: boolean;
}) {
  const validSites = options.availableSites.filter((s) =>
    Boolean(s.api?.trim()),
  );

  // 浏览型调用（includeCategories=1）先探测分类能力：
  // 只有探测确认具备分类能力的源才进入片源库来源选择条。
  // 能力数据由 cron 每小时全量核验刷新进 Redis（空数组负缓存）；
  // 探测超时/异常按无能力处理，后台核验完成后下次加载即恢复。
  let probes: Array<{
    site: ApiSite;
    categories: SourceCategoryItem[] | null;
    freshUntil: number;
  }> = [];
  let capableSites: ApiSite[] = [];
  if (options.includeCategories) {
    probes = await Promise.all(
      validSites.map(async (site) => {
        const probe = await probeSourceCategories(site);
        return {
          site,
          categories: probe?.categories ?? null,
          freshUntil: probe?.freshUntil ?? 0,
        };
      }),
    );
    capableSites = probes
      .filter((p) => p.categories !== null && p.categories.length > 0)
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

  // 浏览器缓存头：取所有可用源缓存中最早的下次刷新时间 - 1 分钟，
  // 源清单在窗口内不再重复请求服务器
  const freshUntils = probes
    .filter((p) => p.categories !== null && p.categories.length > 0)
    .map((p) => p.freshUntil)
    .filter((v) => v > 0);
  const minFreshUntil = freshUntils.length ? Math.min(...freshUntils) : 0;

  return {
    payload: {
      sources,
      ...(initialCategories ? { initialCategories } : {}),
      ...(initialCategory !== undefined ? { initialCategory } : {}),
      ...(initialList ? { initialList } : {}),
    },
    minFreshUntil,
  };
}

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  try {
    const includeCategories =
      request.nextUrl.searchParams.get('includeCategories') === '1';
    const includeList = request.nextUrl.searchParams.get('includeList') === '1';
    const user = await resolveRequestUser(request);

    if (!user) {
      // 访客：仅返回访客源，缺失时返回空列表
      const rateLimited = checkGuestRateLimit(request, 'sites');
      if (rateLimited) return rateLimited;

      const guestSource = await getGuestSource();
      const { payload, minFreshUntil } = await buildSitesPayload({
        availableSites: guestSource ? [guestSource] : [],
        isAdultModule: false,
        includeCategories,
        includeList,
      });
      const cacheControl = computeBrowserCacheControl(minFreshUntil, 'public');
      return NextResponse.json(payload, {
        headers: { 'Cache-Control': cacheControl },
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
    });
    const cacheControl = computeBrowserCacheControl(minFreshUntil, 'private');
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': cacheControl },
    });
  } catch (error) {
    return NextResponse.json({ error: '获取源列表失败' }, { status: 500 });
  }
}
