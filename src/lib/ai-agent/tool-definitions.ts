import type { OpenAIToolDefinition } from '@/lib/ai-agent/types';

export const TOOL_DEFINITIONS = {
  get_user_watch_history: {
    name: 'get_user_watch_history',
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
  },
  get_site_info: {
    name: 'get_site_info',
    description:
      '调用本系统接口获取站点名称、系统版本、站点公告、访客模式状态、可用片源站列表以及系统核心功能介绍。',
    parameters: {
      type: 'object',
      properties: {
        includeSources: {
          type: 'boolean',
          description: '是否同时查询当前用户可用的片源站点列表（默认 true）。',
        },
      },
    },
  },
  search_site_videos: {
    name: 'search_site_videos',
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
  },
  search_media_info: {
    name: 'search_media_info',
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
          description: '剧集集数（传入后将尝试查询该集在 TMDB 的中文分集简介）',
        },
        includeComments: {
          type: 'boolean',
          description:
            '用户询问口碑、观众评价或短评时传 true，其他查询默认不获取短评',
        },
      },
    },
  },
  web_search: {
    name: 'web_search',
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
  },
  get_playback_info: {
    name: 'get_playback_info',
    description:
      '实时获取当前播放页面正在观看的剧名、年份、类型、简介、评分、导演、主演、当前第几集、集名、总集数、实时播放时间、总时长、进度百分比、播放/暂停状态、倍速、当前片源与候选片源等详细信息。',
    parameters: {
      type: 'object',
      properties: {
        fetchDoubanDetailsIfMissing: {
          type: 'boolean',
          description:
            '当页面尚未加载豆瓣详情且存在豆瓣 ID 时，是否主动调用站内豆瓣详情接口补全（默认 true）。',
        },
      },
    },
  },
} satisfies Record<string, OpenAIToolDefinition['function']>;
