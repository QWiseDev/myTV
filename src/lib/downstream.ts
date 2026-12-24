/* eslint-disable @typescript-eslint/no-explicit-any */

import { API_CONFIG, ApiSite, getConfig } from '@/lib/config';
import { cleanHtmlTags } from '@/lib/html-clean.server';
import { generateSearchVariants } from '@/lib/media/search-variants';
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

import { db } from './db';
import { cacheSeconds, digest, managed, policy } from './deployment.server';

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

function isMediaUrl(url: string): boolean {
  return /^https?:\/\/.+\.(?:m3u8|mp4)(?:$|[?#])/i.test(url);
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
      if (episode_title_url.length === 2 && isMediaUrl(episodeUrl)) {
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
let activeSearches = 0;
const queuedSearches: Array<() => void> = [];

function releaseSearchSlot() {
  const next = queuedSearches.shift();
  if (next) {
    // 直接将槽位移交给队头，避免微任务恢复前被新请求插队导致并发超限
    next();
  } else {
    activeSearches = Math.max(0, activeSearches - 1);
  }
}

async function limitedSearch<T>(
  signal: AbortSignal,
  load: (signal: AbortSignal) => Promise<T>,
) {
  signal.throwIfAborted();
  const { concurrency } = await policy();
  signal.throwIfAborted();
  if (activeSearches >= concurrency) {
    await new Promise<void>((resolve, reject) => {
      const onWake = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = queuedSearches.indexOf(onWake);
        if (index >= 0) {
          queuedSearches.splice(index, 1);
        }
        reject(signal.reason);
      };
      queuedSearches.push(onWake);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  } else {
    activeSearches++;
  }
  try {
    signal.throwIfAborted();
    return await load(signal);
  } finally {
    releaseSearchSlot();
  }
}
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
  const isManaged = managed();
  const writeLocalCache = (
    status: 'ok' | 'empty' | 'timeout' | 'forbidden',
    data: SearchResult[],
    pageCount?: number,
  ) => {
    if (!isManaged) {
      setCachedSearchPage(apiSite.key, query, page, status, data, pageCount);
    }
  };
  // 先查内存 LRU 缓存
  const cached = isManaged
    ? null
    : getCachedSearchPage(apiSite.key, query, page);
  if (cached) {
    if (cached.status === 'ok') {
      return { results: cached.data, pageCount: cached.pageCount };
    }
    return { results: [] };
  }

  // Single-Flight：并发相同 (source, query, page) 复用同一次上游请求
  const flightQuery = fast ? `fast:${query}` : `normal:${query}`;
  const cacheKey =
    'search-' + digest(JSON.stringify([apiSite.key, apiSite.api, query, page]));
  const fetchPage = async (sharedSignal: AbortSignal) => {
    const limits = managed() ? await cacheSeconds('search') : null;
    if (limits?.ttl) {
      const entry = await db.getCache(cacheKey);
      if (
        entry?.results?.length &&
        Date.now() - entry.written < limits.ttl * 1000
      )
        return {
          results: entry.results as SearchResult[],
          pageCount: entry.pageCount as number,
        };
    }
    sharedSignal.throwIfAborted();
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
            writeLocalCache('forbidden', []);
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
        writeLocalCache('empty', []);
        return { results: [] };
      }

      // 处理结果数据（过滤缺少 vod_id / vod_name 的脏条目，避免单条畸形数据导致整页失败与误熔断）
      const allResults = data.list
        .filter(
          (item: ApiSearchItem | null | undefined): item is ApiSearchItem =>
            Boolean(
              item &&
              item.vod_id !== undefined &&
              item.vod_id !== null &&
              typeof item.vod_name === 'string' &&
              item.vod_name.trim().length > 0,
            ),
        )
        .map((item: ApiSearchItem) => {
          const { episodes, titles } = parseVodPlayUrl(item.vod_play_url);

          return {
            id: String(item.vod_id),
            title: item.vod_name.trim().replace(/\s+/g, ' '),
            poster: item.vod_pic,
            episodes,
            episodes_titles: titles,
            source: apiSite.key,
            source_name: apiSite.name,
            class: item.vod_class,
            year:
              typeof item.vod_year === 'string' && item.vod_year
                ? item.vod_year.match(/\d{4}/)?.[0] || ''
                : 'unknown',
            desc: cleanHtmlTags(item.vod_content || ''),
            ...(item.vod_actor
              ? { actors: cleanHtmlTags(item.vod_actor) }
              : {}),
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
        writeLocalCache('empty', []);
        return { results: [] };
      }

      const rawPageCount = page === 1 ? Number(data.pagecount) || 1 : 1;
      const sanitized = sanitizeUpstreamSearchPage(
        playableResults,
        rawPageCount,
        query,
      );
      if (sanitized.results.length === 0) {
        writeLocalCache('empty', []);
        return { results: [] };
      }

      const pageCount = page === 1 ? sanitized.effectivePageCount : undefined;
      if (limits?.ttl) {
        await db
          .setCache(
            cacheKey,
            { results: sanitized.results, pageCount, written: Date.now() },
            limits.retention,
          )
          .catch(() => undefined);
      }
      if (!limits) {
        writeLocalCache('ok', sanitized.results, pageCount);
      }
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
        writeLocalCache('timeout', []);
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
    managed() ? cacheKey + flightQuery : flightQuery,
    page,
    managed() ? (signal) => limitedSearch(signal, fetchPage) : fetchPage,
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

  let data: any;
  try {
    const response = await fetch(detailUrl, {
      headers: API_CONFIG.detail.headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`详情请求失败: ${response.status}`);
    }

    data = await response.json();
  } finally {
    clearTimeout(timeoutId);
  }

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

  let html: string;
  try {
    const response = await fetch(detailUrl, {
      headers: API_CONFIG.detail.headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`详情页请求失败: ${response.status}`);
    }

    html = await response.text();
  } finally {
    clearTimeout(timeoutId);
  }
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
