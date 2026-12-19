import { NextRequest, NextResponse } from 'next/server';

import { AdminConfig } from '@/lib/admin.types';
import { getConfig } from '@/lib/config';
import {
  managed,
  readPolicyCache,
  writePolicyCache,
} from '@/lib/deployment.server';
import { searchFromApi } from '@/lib/downstream';
import { markRequestScoped } from '@/lib/request-scope';
import {
  authenticateSearchRequest,
  filterSearchResults,
  getRegularSearchSites,
  normalizeSearchQuery,
  prioritizeSearchSites,
} from '@/lib/search-service';
import { pickFirstHealthySite } from '@/lib/site-health';

export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const auth = await authenticateSearchRequest(request);
    if ('response' in auth) return auth.response;

    const config = await getConfig();
    const { searchParams } = new URL(request.url);
    const query = normalizeSearchQuery(searchParams.get('q'));

    if (!query) {
      return NextResponse.json({ suggestions: [] });
    }

    // 生成建议
    const suggestions = await generateSuggestions(config, query, auth.username);

    // 从配置中获取缓存时间，如果没有配置则使用默认值300秒（5分钟）
    const cacheTime = managed()
      ? 0
      : config.SiteConfig.SiteInterfaceCacheTime || 300;

    return NextResponse.json(
      { suggestions },
      {
        headers: {
          'Cache-Control': `private, max-age=${cacheTime}`,
        },
      },
    );
  } catch (error) {
    console.error('获取搜索建议失败', error);
    return NextResponse.json({ error: '获取搜索建议失败' }, { status: 500 });
  }
}

async function generateSuggestions(
  config: AdminConfig,
  query: string,
  username: string | null,
): Promise<
  Array<{
    text: string;
    type: 'exact' | 'related' | 'suggestion';
    score: number;
  }>
> {
  const queryLower = query.toLowerCase();

  const apiSites = await prioritizeSearchSites(
    await getRegularSearchSites(username),
  );
  const key = JSON.stringify([
    query,
    config.SiteConfig.DisableYellowFilter,
    apiSites.map((site) => [site.key, site.api]),
  ]);
  const cached = await readPolicyCache<
    Awaited<ReturnType<typeof generateSuggestions>>
  >('suggestions', key);
  if (cached) return cached;
  let realKeywords: string[] = [];

  const firstSite = pickFirstHealthySite(apiSites);
  if (firstSite) {
    // 取第一个健康（非熔断）的数据源进行搜索建议（限制单页+禁用变体+快速短超时，避免半截词穿透放大）
    const results = filterSearchResults(
      await searchFromApi(firstSite, query, {
        maxPages: 1,
        skipVariants: true,
        fast: true,
        timeoutMs: 2500,
      }),
      {
        disableYellowFilter: config.SiteConfig.DisableYellowFilter,
      },
    );

    realKeywords = Array.from(
      new Set(
        results
          .map((r) => r.title)
          .filter(Boolean)
          .flatMap((title: string) => title.split(/[ -:：·、-]/))
          .filter(
            (w: string) => w.length > 1 && w.toLowerCase().includes(queryLower),
          ),
      ),
    ).slice(0, 8);
  }

  // 根据关键词与查询的匹配程度计算分数，并动态确定类型
  const realSuggestions = realKeywords.map((word) => {
    const wordLower = word.toLowerCase();
    const queryWords = queryLower.split(/[ -:：·、-]/);

    // 计算匹配分数：完全匹配得分更高
    let score = 1.0;
    if (wordLower === queryLower) {
      score = 2.0; // 完全匹配
    } else if (
      wordLower.startsWith(queryLower) ||
      wordLower.endsWith(queryLower)
    ) {
      score = 1.8; // 前缀或后缀匹配
    } else if (queryWords.some((qw) => wordLower.includes(qw))) {
      score = 1.5; // 包含查询词
    }

    // 根据匹配程度确定类型
    const type: 'exact' | 'related' | 'suggestion' =
      score >= 2.0 ? 'exact' : score >= 1.5 ? 'related' : 'suggestion';

    return {
      text: word,
      type,
      score,
    };
  });

  // 按分数降序排列，相同分数按类型优先级排列
  const sortedSuggestions = realSuggestions.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score; // 分数高的在前
    }
    // 分数相同时，按类型优先级：exact > related > suggestion
    const typePriority = { exact: 3, related: 2, suggestion: 1 };
    return typePriority[b.type] - typePriority[a.type];
  });

  if (sortedSuggestions.length)
    await writePolicyCache('suggestions', key, sortedSuggestions);
  return sortedSuggestions;
}
