'use client';

import { useMemo, useRef } from 'react';

import {
  createFrontendTool,
  type FrontendAgentTool,
} from '@/lib/ai-agent/client';
import type { WebSearchResponse } from '@/lib/ai-agent/types';
import type { Favorite, PlayRecord, SearchResult } from '@/lib/types';

import { useSite } from '@/components/SiteProvider';

export interface UseSiteAiToolsOptions {
  /** 可选：优先读取页面内存中已有的播放记录（如播放页上下文），为空时自动回退请求 /api/playrecords */
  getPlayRecords?: () => Record<string, PlayRecord> | null | undefined;
  /** 可选：SSR/无 window 时的默认路径 */
  defaultPath?: string;
}

/**
 * 通用全站 AI 观影助手前端工具集（头部弹窗与播放页共用）：
 * 1. get_user_watch_history：读取用户历史播放记录与收藏夹，分析观影口味并做个性化推荐
 * 2. get_site_info：调用 /api/server-config、/api/search/resources 获取站点信息与可用片源
 * 3. search_site_videos：调用 /api/search 检索站内可播放影片
 * 4. search_media_info：调用 /api/ai-agent/media-search 聚合查询豆瓣与 TMDB 资料
 * 5. web_search：调用 /api/ai-agent/web-search 联网检索外部实时信息
 */
export function useSiteAiTools(
  options?: UseSiteAiToolsOptions,
): FrontendAgentTool[] {
  const { siteName, announcement } = useSite();
  const siteMetaRef = useRef({ siteName, announcement });
  siteMetaRef.current = { siteName, announcement };

  const optionsRef = useRef(options);
  optionsRef.current = options;

  return useMemo<FrontendAgentTool[]>(() => {
    const getUserWatchHistoryTool = createFrontendTool<{
      limit?: number;
      includeFavorites?: boolean;
    }>({
      name: 'get_user_watch_history',
      label: '读取观看历史与收藏',
      description:
        '读取当前登录用户的历史播放记录（片名、年份、看到第几集、观看进度、最近观看时间）与收藏夹，用于分析用户观影口味偏好、总结最近追剧清单及做个性化推荐。',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'integer',
            description: '最多返回的播放记录条数（1-30，默认 20）',
          },
          includeFavorites: {
            type: 'boolean',
            description: '是否同时读取收藏夹列表（默认 true）',
          },
        },
      },
      execute: async (args, signal) => {
        const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 30);
        const includeFavorites = args.includeFavorites !== false;

        let recordsMap: Record<string, PlayRecord> | null =
          optionsRef.current?.getPlayRecords?.() || null;
        if (!recordsMap || Object.keys(recordsMap).length === 0) {
          try {
            const res = await fetch(`/api/playrecords?limit=${limit}`, {
              signal,
            });
            if (res.ok) {
              const data = (await res.json().catch(() => null)) as
                | { records?: Record<string, PlayRecord> }
                | Record<string, PlayRecord>
                | null;
              if (data && typeof data === 'object') {
                recordsMap =
                  'records' in data &&
                  data.records &&
                  typeof data.records === 'object'
                    ? (data.records as Record<string, PlayRecord>)
                    : (data as Record<string, PlayRecord>);
              }
            }
          } catch {
            // 读取播放记录接口失败时降级为空
          }
        }

        const watchHistory = Object.values(recordsMap || {})
          .filter((r): r is PlayRecord => Boolean(r && r.title))
          .sort((a, b) => (b.save_time || 0) - (a.save_time || 0))
          .slice(0, limit)
          .map((record) => {
            const progressPercent =
              record.total_time > 0
                ? Math.min(
                    100,
                    Math.round((record.play_time / record.total_time) * 100),
                  )
                : null;
            return {
              title: record.title,
              year: record.year && record.year !== 'unknown' ? record.year : '',
              currentEpisode: record.index || 1,
              totalEpisodes: record.total_episodes || 0,
              progressPercent,
              remarks: record.remarks || '',
              sourceName: record.source_name || '',
              lastWatchedAt: record.save_time
                ? new Date(record.save_time).toISOString().slice(0, 10)
                : '',
            };
          });

        let favorites: Array<{
          title: string;
          year: string;
          totalEpisodes: number;
          sourceName: string;
        }> = [];
        if (includeFavorites) {
          try {
            const favRes = await fetch('/api/favorites', { signal });
            if (favRes.ok) {
              const favMap = (await favRes.json().catch(() => ({}))) as Record<
                string,
                Favorite
              >;
              favorites = Object.values(favMap || {})
                .filter((f): f is Favorite => Boolean(f && f.title))
                .sort((a, b) => (b.save_time || 0) - (a.save_time || 0))
                .slice(0, 20)
                .map((fav) => ({
                  title: fav.title,
                  year: fav.year && fav.year !== 'unknown' ? fav.year : '',
                  totalEpisodes: fav.total_episodes || 0,
                  sourceName: fav.source_name || '',
                }));
            }
          } catch {
            // 忽略收藏读取失败
          }
        }

        return {
          totalHistoryCount: watchHistory.length,
          watchHistory,
          totalFavoritesCount: favorites.length,
          favorites,
        };
      },
    });

    const getSiteInfoTool = createFrontendTool({
      name: 'get_site_info',
      label: '读取站点信息',
      description:
        '调用本系统接口获取站点名称、系统版本、站点公告、访客模式状态、可用片源站列表以及系统核心功能介绍。',
      parameters: {
        type: 'object',
        properties: {
          includeSources: {
            type: 'boolean',
            description:
              '是否同时查询当前用户可用的片源站点列表（默认 true）。',
          },
        },
      },
      execute: async (args, signal) => {
        const includeSources = args.includeSources !== false;
        const [configRes, resourcesRes] = await Promise.all([
          fetch('/api/server-config', { signal }).catch(() => null),
          includeSources
            ? fetch('/api/search/resources', { signal }).catch(() => null)
            : Promise.resolve(null),
        ]);

        const serverConfig =
          configRes && configRes.ok
            ? ((await configRes.json().catch(() => ({}))) as Record<
                string,
                unknown
              >)
            : {};

        const rawResources =
          resourcesRes && resourcesRes.ok
            ? ((await resourcesRes.json().catch(() => [])) as Array<{
                key?: string;
                name?: string;
                disabled?: boolean;
              }>)
            : [];

        const sources = Array.isArray(rawResources)
          ? rawResources
              .filter((s) => s && !s.disabled)
              .map((s) => ({
                key: s.key || '',
                name: s.name || s.key || '',
              }))
          : [];

        return {
          siteName:
            (typeof serverConfig.SiteName === 'string' &&
              serverConfig.SiteName) ||
            siteMetaRef.current.siteName,
          version:
            typeof serverConfig.Version === 'string'
              ? serverConfig.Version
              : '',
          announcement: siteMetaRef.current.announcement || '',
          guestEnabled: serverConfig.GuestEnabled,
          fluidSearch: serverConfig.FluidSearch,
          storageType: serverConfig.StorageType,
          origin: typeof window !== 'undefined' ? window.location.origin : '',
          currentPath:
            typeof window !== 'undefined'
              ? window.location.pathname
              : optionsRef.current?.defaultPath || '/',
          availableSourcesTotal: sources.length,
          availableSourcesSample: sources.slice(0, 20),
          features: [
            '多片源聚合搜索与在线播放',
            '播放页一键换源、选集、倍速、画中画与跳过片头片尾',
            '外部弹幕同步与自定义弹幕设置',
            '豆瓣热门影视榜单与 Bangumi 每日新番',
            '跨设备观看记录同步、追更提醒与收藏夹',
            '直播频道、短视频与网盘资源搜索',
            '追剧搭子「爆米花」（历史口味分析 + 豆瓣/TMDB + 站内搜片 + 联网搜索）',
          ],
        };
      },
    });

    const searchSiteVideosTool = createFrontendTool<{
      query?: string;
      limit?: number;
    }>({
      name: 'search_site_videos',
      label: '站内片源搜索',
      description:
        '调用本系统片源搜索接口 /api/search，查找本站可在线播放的电影、电视剧、综艺或动漫，并返回可跳转播放页的链接。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要在本站搜索的影片名称或关键词',
          },
          limit: {
            type: 'integer',
            description: '最多返回的结果条数（1-8，默认 6）',
          },
        },
        required: ['query'],
      },
      summarizeArgs: (args) =>
        typeof args.query === 'string' ? `「${args.query}」` : '',
      execute: async (args, signal) => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return { query: '', results: [], error: '搜索关键词不能为空' };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 6, 1), 8);

        const res = await fetch(
          `/api/search?q=${encodeURIComponent(query)}&mode=fast`,
          {
            signal,
          },
        );
        if (!res.ok) {
          return {
            query,
            results: [],
            error: `站内搜索失败（状态码 ${res.status}）`,
          };
        }

        const data = (await res.json().catch(() => ({}))) as {
          results?: SearchResult[];
        };
        const rawList = Array.isArray(data.results) ? data.results : [];

        const scoreItem = (item: SearchResult) =>
          (item.episodes?.length || 0) * 10 +
          (item.poster ? 5 : 0) +
          (item.actors ? 3 : 0) +
          (item.desc ? 1 : 0);

        const deduped = new Map<string, SearchResult>();
        for (const item of rawList) {
          const cleanYear =
            item.year && item.year !== 'unknown' ? item.year.trim() : '';
          const key = `${item.title?.trim() || ''}::${cleanYear}`;
          const prev = deduped.get(key);
          if (!prev || scoreItem(item) > scoreItem(prev)) {
            deduped.set(key, item);
          }
        }

        const results = Array.from(deduped.values())
          .slice(0, limit)
          .map((item) => {
            const cleanYear =
              item.year && item.year !== 'unknown' ? item.year.trim() : '';
            const params = new URLSearchParams({
              source: item.source,
              id: item.id,
              title: item.title,
            });
            if (cleanYear) params.set('year', cleanYear);
            if (item.douban_id && item.douban_id > 0) {
              params.set('douban_id', String(item.douban_id));
            }
            const cleanDesc = (item.desc || '').replace(/\s+/g, ' ').trim();
            return {
              title: item.title,
              year: cleanYear,
              poster: item.poster || '',
              actors: (item.actors || '').replace(/\s+/g, ' ').trim(),
              director: (item.director || '').replace(/\s+/g, ' ').trim(),
              desc:
                cleanDesc.length > 80
                  ? `${cleanDesc.slice(0, 79)}…`
                  : cleanDesc,
              sourceName: item.source_name || item.source,
              episodesCount: item.episodes?.length || 0,
              remarks: item.remarks || '',
              category: item.class || item.type_name || '',
              doubanId: item.douban_id || undefined,
              playPath: `/play?${params.toString()}`,
            };
          });

        return {
          query,
          totalMatched: rawList.length,
          results,
        };
      },
    });

    const searchMediaInfoTool = createFrontendTool<{
      query?: string;
      doubanId?: number;
      year?: string;
      mediaType?: 'auto' | 'movie' | 'tv' | 'person';
      seasonNumber?: number;
      episodeNumber?: number;
      includeComments?: boolean;
    }>({
      name: 'search_media_info',
      label: '查询豆瓣/TMDB',
      description:
        '聚合检索豆瓣与 TMDB 影视数据库，获取影视作品的豆瓣评分、完整简介、演职员与角色表、豆瓣热门短评口碑、TMDB 分集剧情简介以及演员代表作品。查影片口碑、评分、简介、角色或分集信息时应优先于 web_search 调用。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '影片名称、剧名或演员姓名（建议传干净的片名/人名）',
          },
          doubanId: {
            type: 'integer',
            description: '已知豆瓣条目 ID 时可传入以精确匹配',
          },
          year: {
            type: 'string',
            description: '可选年份（如 2025），用于区分同名翻拍/电影版与剧版',
          },
          mediaType: {
            type: 'string',
            enum: ['auto', 'movie', 'tv', 'person'],
            description:
              '查询类型：auto（默认自动）、movie、tv 或 person（演员）',
          },
          seasonNumber: {
            type: 'integer',
            description: '剧集季数（查 TMDB 分集剧情时传入，默认 1）',
          },
          episodeNumber: {
            type: 'integer',
            description:
              '剧集集数（传入后将尝试查询该集在 TMDB 的中文分集简介）',
          },
          includeComments: {
            type: 'boolean',
            description: '是否附带豆瓣热门短评（默认 true）',
          },
        },
      },
      summarizeArgs: (args) => {
        const name =
          typeof args.query === 'string' && args.query.trim()
            ? args.query.trim()
            : typeof args.doubanId === 'number'
              ? `#${args.doubanId}`
              : '';
        const ep =
          typeof args.episodeNumber === 'number'
            ? ` 第${args.episodeNumber}集`
            : '';
        return name ? `「${name}${ep}」` : '';
      },
      execute: async (args, signal) => {
        const res = await fetch('/api/ai-agent/media-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(args),
          signal,
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          return {
            error: errBody?.error || `影视资料查询失败（状态码 ${res.status}）`,
          };
        }

        return await res.json();
      },
    });

    const webSearchTool = createFrontendTool<{
      query?: string;
      limit?: number;
    }>({
      name: 'web_search',
      label: '联网搜索',
      description:
        '通过页面暴露的联网搜索工具检索互联网公开信息（支持必应/百度百科/维基百科等），用于查询幕后花絮、原著对比、最新新闻热点或豆瓣/TMDB 未覆盖的外部背景知识。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '联网搜索查询词，建议包含具体片名、人名或问题关键词',
          },
          limit: {
            type: 'integer',
            description: '返回结果数量（1-8，默认 6）',
          },
        },
        required: ['query'],
      },
      summarizeArgs: (args) =>
        typeof args.query === 'string' ? `「${args.query}」` : '',
      execute: async (args, signal) => {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          return {
            query: '',
            engine: 'none',
            results: [],
            error: '搜索关键词不能为空',
          };
        }
        const limit = Math.min(Math.max(Number(args.limit) || 6, 1), 8);

        const res = await fetch('/api/ai-agent/web-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, limit }),
          signal,
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          return {
            query,
            engine: 'none',
            results: [],
            error: errBody?.error || `联网搜索失败（状态码 ${res.status}）`,
          };
        }

        return (await res.json()) as WebSearchResponse;
      },
    });

    return [
      getUserWatchHistoryTool,
      getSiteInfoTool,
      searchSiteVideosTool,
      searchMediaInfoTool,
      webSearchTool,
    ];
  }, []);
}
