/* eslint-disable @typescript-eslint/no-explicit-any */

import { API_CONFIG, ApiSite, getConfig } from '@/lib/config';
import {
  getCachedSearchPage,
  runSearchPageSingleFlight,
  setCachedSearchPage,
} from '@/lib/search-cache';
import { sanitizeUpstreamSearchPage } from '@/lib/search-match';
import {
  finishSiteHealthProbe,
  HALF_OPEN_PROBE_TIMEOUT_MS,
  markSiteSearchFailure,
  markSiteSearchSuccess,
} from '@/lib/site-health';
import { SearchResult } from '@/lib/types';
import { cleanHtmlTags } from '@/lib/utils';

interface ApiSearchItem {
  vod_id: string;
  vod_name: string;
  vod_pic: string;
  vod_remarks?: string;
  vod_play_url?: string;
  vod_class?: string;
  vod_year?: string;
  vod_content?: string;
  vod_actor?: string;
  vod_director?: string;
  vod_douban_id?: number;
  type_name?: string;
}

function isM3u8Url(url: string): boolean {
  return /\.m3u8(?:$|[?#])/i.test(url);
}

function parseVodPlayUrl(vodPlayUrl?: string): {
  episodes: string[];
  titles: string[];
} {
  let episodes: string[] = [];
  let titles: string[] = [];

  if (!vodPlayUrl) {
    return { episodes, titles };
  }

  const vod_play_url_array = vodPlayUrl.split('$$$');
  vod_play_url_array.forEach((url: string) => {
    const matchEpisodes: string[] = [];
    const matchTitles: string[] = [];
    const title_url_array = url.split('#');
    title_url_array.forEach((title_url: string) => {
      const episode_title_url = title_url.split('$');
      const episodeUrl = episode_title_url[1];
      if (episode_title_url.length === 2 && isM3u8Url(episodeUrl)) {
        matchTitles.push(episode_title_url[0]);
        matchEpisodes.push(episodeUrl);
      }
    });
    if (matchEpisodes.length > episodes.length) {
      episodes = matchEpisodes;
      titles = matchTitles;
    }
  });

  return { episodes, titles };
}

/**
 * 通用的带缓存搜索函数
 */
async function searchWithCache(
  apiSite: ApiSite,
  query: string,
  page: number,
  url: string,
  timeoutMs: number,
  fast: boolean,
  signal?: AbortSignal,
): Promise<{ results: SearchResult[]; pageCount?: number }> {
  if (signal?.aborted) throw signal.reason;
  // 先查内存 LRU 缓存
  const cached = getCachedSearchPage(apiSite.key, query, page);
  if (cached) {
    if (cached.status === 'ok') {
      return { results: cached.data, pageCount: cached.pageCount };
    }
    return { results: [] };
  }

  // Single-Flight：并发相同 (source, query, page) 复用同一次上游请求
  const flightQuery = fast ? `fast:${query}` : `normal:${query}`;
  const fetchPage = async (sharedSignal: AbortSignal) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    sharedSignal.addEventListener('abort', abort, { once: true });
    const startedAt = Date.now();

    try {
      const response = await fetch(url, {
        headers: API_CONFIG.search.headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          if (response.status === 403) {
            setCachedSearchPage(apiSite.key, query, page, 'forbidden', []);
          }
          markSiteSearchFailure(apiSite.key, 'forbidden');
        } else if (response.status >= 500) {
          markSiteSearchFailure(apiSite.key, 'server_error');
        }
        return { results: [] };
      }

      const data = await response.json();
      markSiteSearchSuccess(apiSite.key, Date.now() - startedAt);
      if (
        !data ||
        !data.list ||
        !Array.isArray(data.list) ||
        data.list.length === 0
      ) {
        // 上游正常响应但无结果：写入 2 分钟短时 empty 缓存，避免高频重复穿透
        setCachedSearchPage(apiSite.key, query, page, 'empty', []);
        return { results: [] };
      }

      // 处理结果数据
      const allResults = data.list.map((item: ApiSearchItem) => {
        const { episodes, titles } = parseVodPlayUrl(item.vod_play_url);

        return {
          id: item.vod_id.toString(),
          title: item.vod_name.trim().replace(/\s+/g, ' '),
          poster: item.vod_pic,
          episodes,
          episodes_titles: titles,
          source: apiSite.key,
          source_name: apiSite.name,
          class: item.vod_class,
          year: item.vod_year
            ? item.vod_year.match(/\d{4}/)?.[0] || ''
            : 'unknown',
          desc: cleanHtmlTags(item.vod_content || ''),
          ...(item.vod_actor ? { actors: cleanHtmlTags(item.vod_actor) } : {}),
          ...(item.vod_director
            ? { director: cleanHtmlTags(item.vod_director) }
            : {}),
          type_name: item.type_name,
          douban_id: item.vod_douban_id,
          remarks: item.vod_remarks, // 传递备注信息（如"已完结"等）
        };
      });

      // 过滤掉集数为 0 的结果
      const playableResults = allResults.filter(
        (result: SearchResult) => result.episodes.length > 0,
      );

      if (playableResults.length === 0) {
        setCachedSearchPage(apiSite.key, query, page, 'empty', []);
        return { results: [] };
      }

      const rawPageCount = page === 1 ? Number(data.pagecount) || 1 : 1;
      const sanitized = sanitizeUpstreamSearchPage(
        playableResults,
        rawPageCount,
        query,
      );
      if (sanitized.results.length === 0) {
        setCachedSearchPage(apiSite.key, query, page, 'empty', []);
        return { results: [] };
      }

      const pageCount = page === 1 ? sanitized.effectivePageCount : undefined;
      // 写入缓存（成功，10 分钟 TTL）
      setCachedSearchPage(
        apiSite.key,
        query,
        page,
        'ok',
        sanitized.results,
        pageCount,
      );
      return { results: sanitized.results, pageCount };
    } catch (error: any) {
      if (sharedSignal.aborted) throw error;
      // 识别被 AbortController 中止（超时）
      const aborted =
        error?.name === 'AbortError' ||
        error?.code === 20 ||
        error?.message?.includes('aborted');
      if (aborted && fast) return { results: [] };
      if (aborted) {
        setCachedSearchPage(apiSite.key, query, page, 'timeout', []);
        markSiteSearchFailure(apiSite.key, 'timeout');
      } else {
        markSiteSearchFailure(apiSite.key, 'network_error');
      }
      return { results: [] };
    } finally {
      clearTimeout(timeoutId);
      sharedSignal.removeEventListener('abort', abort);
    }
  };
  return runSearchPageSingleFlight(
    apiSite.key,
    flightQuery,
    page,
    fetchPage,
    signal,
  );
}

/**
 * 半开状态的轻量后台探活（4s 短超时，不阻塞当前用户搜索）。
 * 成功则立即恢复该源为 closed；失败则升级退避时长并释放单飞探活锁。
 */
export async function probeSiteSearchHealth(
  apiSite: ApiSite,
  timeoutMs = HALF_OPEN_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  const probeUrl = apiSite.api + API_CONFIG.search.path;

  try {
    const response = await fetch(probeUrl, {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        markSiteSearchFailure(apiSite.key, 'forbidden');
      } else if (response.status >= 500) {
        markSiteSearchFailure(apiSite.key, 'server_error');
      } else {
        markSiteSearchFailure(apiSite.key, 'network_error');
      }
      return false;
    }

    const data = await response.json();
    if (!data || typeof data !== 'object') {
      markSiteSearchFailure(apiSite.key, 'network_error');
      return false;
    }

    markSiteSearchSuccess(apiSite.key, Date.now() - startedAt);
    return true;
  } catch (error: any) {
    clearTimeout(timeoutId);
    const aborted =
      error?.name === 'AbortError' ||
      error?.code === 20 ||
      error?.message?.includes('aborted');
    markSiteSearchFailure(apiSite.key, aborted ? 'timeout' : 'network_error');
    return false;
  } finally {
    finishSiteHealthProbe(apiSite.key);
  }
}

export async function searchFromApi(
  apiSite: ApiSite,
  query: string,
  options?: {
    timeoutMs?: number;
    maxPages?: number;
    signal?: AbortSignal;
    skipVariants?: boolean;
    fast?: boolean;
  },
): Promise<SearchResult[]> {
  const requestTimeoutMs = options?.timeoutMs ?? 8000;
  const maxPagesCap =
    typeof options?.maxPages === 'number' && options.maxPages >= 1
      ? Math.floor(options.maxPages)
      : undefined;
  const fast = options?.fast === true;
  const skipVariants = options?.skipVariants === true;
  try {
    const apiBaseUrl = apiSite.api;
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return [];
    }

    // 优先直接查询原始关键词：已命中则立即返回，避免对所有标点/子串变体白发 3~6 倍重复上游请求；
    // 仅在原始词 0 命中时才回退到变体批次。
    const searchVariants = generateSearchVariants(trimmedQuery);
    const primaryVariant = searchVariants[0] || trimmedQuery;
    const primaryUrl =
      apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(primaryVariant);
    const primaryPage = await searchWithCache(
      apiSite,
      primaryVariant,
      1,
      primaryUrl,
      requestTimeoutMs,
      fast,
      options?.signal,
    );

    let results: SearchResult[] = [];
    let effectiveQuery = primaryVariant;
    let pageCountFromFirst = primaryPage.pageCount || 1;

    if (primaryPage.results.length > 0) {
      results = primaryPage.results.slice();
    } else if (!skipVariants && searchVariants.length > 1) {
      const fallbackVariants = searchVariants.slice(1);
      const allVariantResults: Array<{
        variant: string;
        results: SearchResult[];
        pageCount: number;
        relevanceScore: number;
      }> = [];

      const VARIANT_BATCH_SIZE = 3;
      for (let i = 0; i < fallbackVariants.length; i += VARIANT_BATCH_SIZE) {
        const batch = fallbackVariants.slice(i, i + VARIANT_BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (variant) => {
            const apiUrl =
              apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(variant);
            try {
              const firstPageResult = await searchWithCache(
                apiSite,
                variant,
                1,
                apiUrl,
                requestTimeoutMs,
                fast,
                options?.signal,
              );

              if (firstPageResult.results.length > 0) {
                return {
                  variant,
                  results: firstPageResult.results,
                  pageCount: firstPageResult.pageCount || 1,
                  relevanceScore: calculateRelevanceScore(
                    trimmedQuery,
                    variant,
                    firstPageResult.results,
                  ),
                };
              }
            } catch {
              if (options?.signal?.aborted) throw options.signal.reason;
              /* 忽略错误 */
            }
            return null;
          }),
        );
        for (const item of batchResults) {
          if (item) allVariantResults.push(item);
        }
        // 已拿到高相关性变体命中即可提前结束后续批次
        if (allVariantResults.length > 0) {
          break;
        }
      }

      if (allVariantResults.length === 0) {
        return [];
      }

      const bestResult = allVariantResults.reduce((best, current) =>
        current.relevanceScore > best.relevanceScore ? current : best,
      );

      results = bestResult.results.slice();
      effectiveQuery = bestResult.variant;
      pageCountFromFirst = bestResult.pageCount;
    } else {
      return [];
    }

    if (results.length === 0) {
      return [];
    }

    // 仅在第一页确实声明存在多页且调用方未限制为单页时，才读配置并并发拉取后续分页
    if (pageCountFromFirst > 1 && maxPagesCap !== 1) {
      const config = await getConfig();
      const configuredMaxPages = Math.max(
        1,
        Number(config?.SiteConfig?.SearchDownstreamMaxPage) || 1,
      );
      const maxSearchPages =
        typeof maxPagesCap === 'number'
          ? Math.min(configuredMaxPages, maxPagesCap)
          : configuredMaxPages;
      const pagesToFetch = Math.min(pageCountFromFirst - 1, maxSearchPages - 1);

      if (pagesToFetch > 0) {
        const additionalPagePromises = Array.from(
          { length: pagesToFetch },
          (_, idx) => {
            const page = idx + 2;
            const pageUrl =
              apiBaseUrl +
              API_CONFIG.search.pagePath
                .replace('{query}', encodeURIComponent(effectiveQuery))
                .replace('{page}', page.toString());

            return searchWithCache(
              apiSite,
              effectiveQuery,
              page,
              pageUrl,
              requestTimeoutMs,
              fast,
              options?.signal,
            ).then((pageResult) => pageResult.results);
          },
        );

        const additionalResults = await Promise.all(additionalPagePromises);
        additionalResults.forEach((pageResults) => {
          if (pageResults.length > 0) {
            results.push(...pageResults);
          }
        });
      }
    }

    return results;
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    return [];
  }
}

/**
 * 计算搜索结果的相关性分数
 * @param originalQuery 原始查询
 * @param variant 搜索变体
 * @param results 搜索结果
 * @returns 相关性分数（越高越相关）
 */
function calculateRelevanceScore(
  originalQuery: string,
  variant: string,
  results: SearchResult[],
): number {
  let score = 0;

  // 基础分数：结果数量（越多越好，但有上限）
  score += Math.min(results.length * 10, 100);

  // 变体质量分数：越接近原始查询越好
  if (variant === originalQuery) {
    score += 1000; // 完全匹配最高分
  } else if (variant.includes('：') && originalQuery.includes(' ')) {
    score += 500; // 空格变冒号的变体较高分
  } else if (variant.includes(':') && originalQuery.includes(' ')) {
    score += 400; // 空格变英文冒号
  }
  // 移除数字变体加分逻辑，依赖智能匹配处理

  // 结果质量分数：检查结果标题的匹配程度
  const originalWords = originalQuery
    .toLowerCase()
    .replace(/[^\w\s\u4e00-\u9fff]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  results.forEach((result) => {
    const title = result.title.toLowerCase();
    let titleScore = 0;

    // 检查原始查询中的每个词是否在标题中
    let matchedWords = 0;
    originalWords.forEach((word) => {
      if (title.includes(word)) {
        // 较长的词（如"血脉诅咒"）给予更高权重
        const wordWeight = word.length > 2 ? 100 : 50;
        titleScore += wordWeight;
        matchedWords++;
      }
    });

    // 完全匹配奖励：所有词都匹配时给予巨大奖励
    if (matchedWords === originalWords.length && originalWords.length > 1) {
      titleScore += 500; // 大幅提高完全匹配的奖励
    }

    // 部分匹配惩罚：如果只匹配了部分词，降低分数
    if (matchedWords < originalWords.length && originalWords.length > 1) {
      titleScore -= 100; // 惩罚不完整匹配
    }

    // 标题长度惩罚：过长的标题降低优先级（可能不够精确）
    if (title.length > 50) {
      titleScore -= 20;
    }

    // 年份奖励：较新的年份获得更高分数
    if (result.year && result.year !== 'unknown') {
      const year = parseInt(result.year);
      if (year >= 2020) {
        titleScore += 30;
      } else if (year >= 2010) {
        titleScore += 10;
      }
    }

    score += titleScore;
  });

  return score;
}

// 匹配 m3u8 链接的正则
const M3U8_PATTERN = /(https?:\/\/[^"'\s]+?\.m3u8)/g;

/**
 * 生成搜索查询的多种变体，提高搜索命中率
 * @param originalQuery 原始查询
 * @returns 按优先级排序的搜索变体数组
 */
function generateSearchVariants(originalQuery: string): string[] {
  const variants: string[] = [];
  const trimmed = originalQuery.trim();

  // 1. 原始查询（最高优先级）
  variants.push(trimmed);

  // 2. 处理中文标点符号变体
  const chinesePunctuationVariants =
    generateChinesePunctuationVariants(trimmed);
  chinesePunctuationVariants.forEach((variant) => {
    if (!variants.includes(variant)) {
      variants.push(variant);
    }
  });

  // 3. 移除数字变体生成（优化性能，依赖页面智能匹配逻辑处理数字差异）

  // 如果包含空格，生成额外变体
  if (trimmed.includes(' ')) {
    // 4. 去除所有空格
    const noSpaces = trimmed.replace(/\s+/g, '');
    if (noSpaces !== trimmed) {
      variants.push(noSpaces);
    }

    // 5. 标准化空格（多个空格合并为一个）
    const normalizedSpaces = trimmed.replace(/\s+/g, ' ');
    if (normalizedSpaces !== trimmed && !variants.includes(normalizedSpaces)) {
      variants.push(normalizedSpaces);
    }

    // 6. 提取关键词组合（针对"中餐厅 第九季"这种情况）
    const keywords = trimmed.split(/\s+/);
    if (keywords.length >= 2) {
      // 主要关键词 + 季/集等后缀
      const mainKeyword = keywords[0];
      const lastKeyword = keywords[keywords.length - 1];

      // 如果最后一个词包含"第"、"季"、"集"等，尝试组合
      if (/第|季|集|部|篇|章/.test(lastKeyword)) {
        const combined = mainKeyword + lastKeyword;
        if (!variants.includes(combined)) {
          variants.push(combined);
        }
      }

      // 7. 空格变冒号的变体（重要！针对"死神来了 血脉诅咒" -> "死神来了：血脉诅咒"）
      const withColon = trimmed.replace(/\s+/g, '：');
      if (!variants.includes(withColon)) {
        variants.push(withColon);
      }

      // 8. 空格变英文冒号的变体
      const withEnglishColon = trimmed.replace(/\s+/g, ':');
      if (!variants.includes(withEnglishColon)) {
        variants.push(withEnglishColon);
      }

      // 仅使用主关键词搜索（过滤无意义的词）
      const meaninglessWords = [
        'the',
        'a',
        'an',
        'and',
        'or',
        'of',
        'in',
        'on',
        'at',
        'to',
        'for',
        'with',
        'by',
      ];
      if (
        !variants.includes(mainKeyword) &&
        !meaninglessWords.includes(mainKeyword.toLowerCase()) &&
        mainKeyword.length > 2
      ) {
        variants.push(mainKeyword);
      }
    }
  }

  // 去重并返回
  return Array.from(new Set(variants));
}

/**
 * 生成中文标点符号的搜索变体
 * @param query 原始查询
 * @returns 标点符号变体数组
 */
function generateChinesePunctuationVariants(query: string): string[] {
  const variants: string[] = [];

  // 检查是否包含中文标点符号
  const chinesePunctuation = /[：；，。！？、""''（）【】《》]/;
  if (!chinesePunctuation.test(query)) {
    return variants;
  }

  // 去掉书名号（如《裙下之臣：逃出魔窟》 -> 裙下之臣：逃出魔窟），提高精准匹配率
  const withoutBookMarks = query.replace(/[《》]/g, '').trim();
  if (withoutBookMarks && withoutBookMarks !== query) {
    variants.push(withoutBookMarks);
    if (withoutBookMarks.includes('：')) {
      variants.push(withoutBookMarks.replace(/：/g, ' '));
    }
  }

  // 中文冒号变体 (针对"死神来了：血脉诅咒"这种情况)
  if (query.includes('：')) {
    // 优先级1: 替换为空格 (最可能匹配，如"死神来了 血脉诅咒" 能匹配到 "死神来了6：血脉诅咒")
    const withSpace = query.replace(/：/g, ' ');
    variants.push(withSpace);

    // 优先级2: 完全去除冒号
    const noColon = query.replace(/：/g, '');
    variants.push(noColon);

    // 优先级3: 替换为英文冒号
    const englishColon = query.replace(/：/g, ':');
    variants.push(englishColon);

    // 优先级4: 提取冒号前的主标题 (降低优先级，避免匹配到错误的系列)
    const beforeColon = query.split('：')[0].trim();
    if (beforeColon && beforeColon !== query) {
      variants.push(beforeColon);
    }

    // 优先级5: 提取冒号后的副标题
    const afterColon = query.split('：')[1]?.trim();
    if (afterColon) {
      variants.push(afterColon);
    }
  }

  // 其他中文标点符号处理
  let cleanedQuery = query;

  // 替换中文标点为对应英文标点
  cleanedQuery = cleanedQuery.replace(/；/g, ';');
  cleanedQuery = cleanedQuery.replace(/，/g, ',');
  cleanedQuery = cleanedQuery.replace(/。/g, '.');
  cleanedQuery = cleanedQuery.replace(/！/g, '!');
  cleanedQuery = cleanedQuery.replace(/？/g, '?');
  cleanedQuery = cleanedQuery.replace(/"/g, '"');
  cleanedQuery = cleanedQuery.replace(/"/g, '"');
  cleanedQuery = cleanedQuery.replace(/'/g, "'");
  cleanedQuery = cleanedQuery.replace(/'/g, "'");
  cleanedQuery = cleanedQuery.replace(/（/g, '(');
  cleanedQuery = cleanedQuery.replace(/）/g, ')');
  cleanedQuery = cleanedQuery.replace(/【/g, '[');
  cleanedQuery = cleanedQuery.replace(/】/g, ']');
  cleanedQuery = cleanedQuery.replace(/《/g, '<');
  cleanedQuery = cleanedQuery.replace(/》/g, '>');

  if (cleanedQuery !== query) {
    variants.push(cleanedQuery);
  }

  // 完全去除所有标点符号
  const noPunctuation = query.replace(
    /[：；，。！？、""''（）【】《》:;,.!?"'()[\]<>]/g,
    '',
  );
  if (noPunctuation !== query && noPunctuation.trim()) {
    variants.push(noPunctuation);
  }

  return variants;
}

export async function getDetailFromApi(
  apiSite: ApiSite,
  id: string,
): Promise<SearchResult> {
  try {
    const result = await fetchStandardSourceDetail(apiSite, id);
    if (result.episodes.length > 0 || !apiSite.detail) {
      return result;
    }
  } catch (error) {
    if (!apiSite.detail) {
      throw error;
    }
    console.warn(
      `标准详情接口失败，尝试详情页解析 (${apiSite.key}+${id}):`,
      error,
    );
  }

  return handleSpecialSourceDetail(id, apiSite);
}

async function fetchStandardSourceDetail(
  apiSite: ApiSite,
  id: string,
): Promise<SearchResult> {
  const detailUrl = `${apiSite.api}${API_CONFIG.detail.path}${id}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  const response = await fetch(detailUrl, {
    headers: API_CONFIG.detail.headers,
    signal: controller.signal,
  });

  clearTimeout(timeoutId);

  if (!response.ok) {
    throw new Error(`详情请求失败: ${response.status}`);
  }

  const data = await response.json();

  if (
    !data ||
    !data.list ||
    !Array.isArray(data.list) ||
    data.list.length === 0
  ) {
    throw new Error('获取到的详情内容无效');
  }

  const videoDetail = data.list[0];
  const parsedPlayUrl = parseVodPlayUrl(videoDetail.vod_play_url);
  let { episodes } = parsedPlayUrl;
  const { titles } = parsedPlayUrl;

  // 如果播放源为空，则尝试从内容中解析 m3u8
  if (episodes.length === 0 && videoDetail.vod_content) {
    const matches = videoDetail.vod_content.match(M3U8_PATTERN) || [];
    episodes = matches.map((link: string) => link.replace(/^\$/, ''));
  }

  return {
    id: id.toString(),
    title: videoDetail.vod_name,
    poster: videoDetail.vod_pic,
    episodes,
    episodes_titles: titles,
    source: apiSite.key,
    source_name: apiSite.name,
    class: videoDetail.vod_class,
    year: videoDetail.vod_year
      ? videoDetail.vod_year.match(/\d{4}/)?.[0] || ''
      : 'unknown',
    desc: cleanHtmlTags(videoDetail.vod_content),
    ...(videoDetail.vod_actor
      ? { actors: cleanHtmlTags(videoDetail.vod_actor) }
      : {}),
    ...(videoDetail.vod_director
      ? { director: cleanHtmlTags(videoDetail.vod_director) }
      : {}),
    type_name: videoDetail.type_name,
    douban_id: videoDetail.vod_douban_id,
    remarks: videoDetail.vod_remarks, // 传递备注信息（如"已完结"等）
  };
}

async function handleSpecialSourceDetail(
  id: string,
  apiSite: ApiSite,
): Promise<SearchResult> {
  const detailUrl = `${apiSite.detail}/index.php/vod/detail/id/${id}.html`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  const response = await fetch(detailUrl, {
    headers: API_CONFIG.detail.headers,
    signal: controller.signal,
  });

  clearTimeout(timeoutId);

  if (!response.ok) {
    throw new Error(`详情页请求失败: ${response.status}`);
  }

  const html = await response.text();
  let matches: string[] = [];

  if (apiSite.key === 'ffzy') {
    const ffzyPattern =
      /\$(https?:\/\/[^"'\s]+?\/\d{8}\/\d+_[a-f0-9]+\/index\.m3u8)/g;
    matches = html.match(ffzyPattern) || [];
  }

  if (matches.length === 0) {
    const generalPattern = /\$(https?:\/\/[^"'\s]+?\.m3u8)/g;
    matches = html.match(generalPattern) || [];
  }

  // 去重并清理链接前缀
  matches = Array.from(new Set(matches)).map((link: string) => {
    link = link.substring(1); // 去掉开头的 $
    const parenIndex = link.indexOf('(');
    return parenIndex > 0 ? link.substring(0, parenIndex) : link;
  });

  // 根据 matches 数量生成剧集标题
  const episodes_titles = Array.from({ length: matches.length }, (_, i) =>
    (i + 1).toString(),
  );

  // 提取标题
  const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
  const titleText = titleMatch ? titleMatch[1].trim() : '';

  // 提取描述
  const descMatch = html.match(
    /<div[^>]*class=["']sketch["'][^>]*>([\s\S]*?)<\/div>/,
  );
  const descText = descMatch ? cleanHtmlTags(descMatch[1]) : '';

  // 提取封面
  const coverMatch = html.match(/(https?:\/\/[^"'\s]+?\.jpg)/g);
  const coverUrl = coverMatch ? coverMatch[0].trim() : '';

  // 提取年份
  const yearMatch = html.match(/>(\d{4})</);
  const yearText = yearMatch ? yearMatch[1] : 'unknown';

  return {
    id,
    title: titleText,
    poster: coverUrl,
    episodes: matches,
    episodes_titles,
    source: apiSite.key,
    source_name: apiSite.name,
    class: '',
    year: yearText,
    desc: descText,
    type_name: '',
    douban_id: 0,
    remarks: undefined, // HTML解析无法获取remarks信息
  };
}
