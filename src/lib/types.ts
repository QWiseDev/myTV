import { AdminConfig } from './admin.types';
import type { StorageBackup, StorageRestore } from './storage-backup';

// 播放记录数据结构
export interface PlayRecord {
  title: string;
  source_name: string;
  cover: string;
  year: string;
  douban_id?: number;
  index: number; // 第几集
  total_episodes: number; // 总集数
  original_episodes?: number; // 首次观看时的原始集数
  play_time: number; // 播放进度（秒）
  total_time: number; // 总进度（秒）
  save_time?: number; // 记录保存时间（服务端打点生成；客户端不传，仅本地乐观快照临时补齐用于排序）
  search_title: string; // 搜索时使用的标题
  remarks?: string; // 备注信息（如"已完结"、"更新至20集"等）
  origin?: 'vod' | 'live'; // 内容来源类型（缺省为点播 vod；直播为 live）
}

export interface PlayRecordsPageOptions {
  cursor?: string | null;
  includeKeys?: string[];
  pageSize?: number;
}

export interface PlayRecordsPage {
  records: Record<string, PlayRecord>;
  pageSize: number;
  nextCursor: string | null;
  hasMore: boolean;
  total: number;
}

// 收藏数据结构
export interface Favorite {
  source_name: string;
  total_episodes: number; // 总集数
  title: string;
  year: string;
  cover: string;
  save_time: number; // 记录保存时间（时间戳）
  search_title: string; // 搜索时使用的标题
  origin?: 'vod' | 'live';
}

// 收藏项 UI 渲染数据结构（从 Favorite 转换而来）
export interface FavoriteItem {
  id: string;
  source: string;
  title: string;
  poster: string;
  episodes: number;
  source_name: string;
  currentEpisode?: number;
  search_title?: string;
  origin?: 'vod' | 'live';
  year?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SlotUserData = Record<string, any>;

// 存储接口
export interface IStorage {
  // 播放记录相关
  getPlayRecord(userName: string, key: string): Promise<PlayRecord | null>;
  setPlayRecord(
    userName: string,
    key: string,
    record: PlayRecord,
    replacedKeys?: string[],
  ): Promise<void>;
  getAllPlayRecords(userName: string): Promise<{ [key: string]: PlayRecord }>;
  getPlayRecordsPage?(
    userName: string,
    options?: PlayRecordsPageOptions,
  ): Promise<PlayRecordsPage>;
  deletePlayRecord(userName: string, key: string): Promise<void>;
  deletePlayRecords?(userName: string, keys: string[]): Promise<void>;
  clearAllPlayRecords(userName: string): Promise<void>;

  // 收藏相关
  clearAllFavorites(userName: string): Promise<void>;
  getFavorite(userName: string, key: string): Promise<Favorite | null>;
  setFavorite(userName: string, key: string, favorite: Favorite): Promise<void>;
  getAllFavorites(userName: string): Promise<{ [key: string]: Favorite }>;
  deleteFavorite(userName: string, key: string): Promise<void>;

  // 用户相关
  registerUser(userName: string, password: string): Promise<void>;
  verifyUser(userName: string, password: string): Promise<boolean>;
  // 检查用户是否存在（无需密码）
  checkUserExist(userName: string): Promise<boolean>;
  // 修改用户密码
  changePassword(userName: string, newPassword: string): Promise<void>;
  // 删除用户（包括密码、搜索历史、播放记录、收藏夹）
  deleteUser(userName: string): Promise<void>;

  // 搜索历史相关
  getSearchHistory(userName: string): Promise<string[]>;
  addSearchHistory(userName: string, keyword: string): Promise<void>;
  deleteSearchHistory(userName: string, keyword?: string): Promise<void>;

  // 用户列表
  getAllUsers(): Promise<string[]>;

  // 管理员配置相关
  getAdminConfig(): Promise<AdminConfig | null>;
  setAdminConfig(config: AdminConfig): Promise<void>;

  // 跳过片头片尾配置相关
  getSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null>;
  setSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void>;
  deleteSkipConfig(userName: string, source: string, id: string): Promise<void>;
  getAllSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }>;
  clearAllSkipConfigs(userName: string): Promise<void>;
  getEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<EpisodeSkipConfig | null>;
  saveEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
    config: EpisodeSkipConfig,
  ): Promise<void>;
  deleteEpisodeSkipConfig(
    userName: string,
    source: string,
    id: string,
  ): Promise<void>;
  getAllEpisodeSkipConfigs(
    userName: string,
  ): Promise<{ [key: string]: EpisodeSkipConfig }>;

  // 数据备份与恢复
  exportBackup(): Promise<StorageBackup>;
  restoreBackup(restore: StorageRestore): Promise<void>;

  // 通用缓存相关（新增）
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 通用缓存接口由多后端（含禁区内 db.client）实现，调用方直接对结果做对象展开，改 unknown 将波及禁区实现
  getCache(key: string): Promise<any | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 载荷类型因后端而异，保持 any 以免改动禁区内实现
  setCache(key: string, data: any, expireSeconds?: number): Promise<void>;
  setCacheIfAbsent?(
    key: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 缂撳瓨 payload 鐨勬ā鎬佺敱璋冪敤鏂规柟鍐冲畾
    data: any,
    expireSeconds: number,
  ): Promise<boolean>;
  deleteCacheIfValue?(key: string, value: string): Promise<boolean>;
  deleteCache(key: string): Promise<void>;
  clearCacheByPrefix(prefix: string): Promise<number>;
  keys(pattern: string): Promise<string[]>;

  // 通用缓存 hash 聚合（可选）：大批量小条目场景收敛 Redis key 数量，
  // 一个 hash key 承载多个 field，整 key 滑动 EXPIRE
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- field 载荷类型因调用方而异
  getCacheHash?(key: string, strict?: boolean): Promise<Record<string, any>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上
  getCacheHashField?(key: string, field: string): Promise<any | null>;

  setCacheHashField?(
    key: string,
    field: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 同上
    data: any,
    expireSeconds?: number,
  ): Promise<void>;
  deleteCacheHashField?(key: string, field: string): Promise<void>;
  deleteCacheHashFields?(key: string, fields: string[]): Promise<void>;
  upsertGuestWatching?(
    key: string,
    field: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 缂撳瓨 payload 鐨勬ā鎬佺敱璋冪敤鏂规柟鍐冲畾
    data: any,
    expireSeconds: number,
    now: number,
    windowMs: number,
    maxPerIp: number,
    maxTotal: number,
  ): Promise<void>;

  // 老虎机相关
  getSlotUserData(userName: string): Promise<SlotUserData | null>;
  setSlotUserData(
    userName: string,
    data: SlotUserData,
    expireSeconds?: number,
  ): Promise<void>;
  listSlotUsers(): Promise<Array<SlotUserData & { username: string }>>;
  getSlotLeaderboard(
    type?: string,
    limit?: number,
  ): Promise<Array<SlotUserData & { username: string }>>;
  incrementRateLimit(
    key: string,
    expireSeconds: number,
  ): Promise<number | null>;

  // 播放统计相关
  getPlayStats(): Promise<PlayStatsResult>;
  getUserPlayStatWithRecords(
    userName: string,
  ): Promise<{ stat: UserPlayStat; records: PlayRecord[] }>;
  getUserPlayStat(userName: string): Promise<UserPlayStat>;
  getContentStats(limit?: number): Promise<ContentStat[]>;
  updatePlayStatistics(
    userName: string,
    source: string,
    id: string,
    watchTime: number,
  ): Promise<void>;

  // 登入统计相关
  updateUserLoginStats(
    userName: string,
    loginTime: number,
    isFirstLogin?: boolean,
  ): Promise<void>;
}

// 搜索结果数据结构
export interface SearchResult {
  id: string;
  title: string;
  poster: string;
  episodes: string[];
  episodes_titles: string[];
  source: string;
  source_name: string;
  class?: string;
  year: string;
  desc?: string;
  actors?: string;
  director?: string;
  type_name?: string;
  douban_id?: number;
  remarks?: string; // 备注信息（如"已完结"、"更新至20集"等）
  failed?: boolean; // 播放失败标记
  adult?: boolean; // 成人源（黄果模块）标识，禁止与常规源混用或自动换源
  metadata?: {
    author?: string;
    backdrop?: string;
    vote_average?: number;
    tmdb_id?: string;
  };
}

// 豆瓣数据结构
export interface DoubanItem {
  id: string;
  title: string;
  poster: string;
  rate: string;
  year: string;
  // 详细信息字段
  directors?: string[];
  screenwriters?: string[];
  cast?: string[];
  genres?: string[];
  countries?: string[];
  languages?: string[];
  episodes?: number;
  episode_length?: number;
  movie_duration?: number;
  first_aired?: string;
  plot_summary?: string;
}

export interface DoubanResult {
  code: number;
  message: string;
  list: DoubanItem[];
}

// 豆瓣短评数据结构
export interface DoubanComment {
  id?: string;
  username: string;
  user_id: string;
  avatar: string;
  rating: number; // 0-5, 0表示未评分
  time: string;
  location: string;
  content: string;
  useful_count: number;
}

export interface DoubanCommentsResult {
  code: number;
  message: string;
  data?: {
    comments: DoubanComment[];
    start: number;
    limit: number;
    count: number;
    hasMore?: boolean;
    nextStart?: number | null;
  };
}

// 演员数据结构（带头像）
export interface Celebrity {
  id: string;
  name: string;
  avatar: string;
  role: string;
}

// ---- 跳过配置（多片段支持）----

// 单个跳过片段
export interface SkipSegment {
  start: number; // 开始时间（秒）
  end: number; // 结束时间（秒）
  type: 'opening' | 'ending'; // 片头或片尾
  title?: string; // 可选的描述
  autoSkip?: boolean; // 是否自动跳过（默认true）
  autoNextEpisode?: boolean; // 片尾是否自动跳转下一集（默认true，仅对ending类型有效）
  mode?: 'absolute' | 'remaining'; // 时间模式：absolute=绝对时间，remaining=剩余时间
  remainingTime?: number; // 剩余时间（秒），仅在mode=remaining时有效
}

// 剧集跳过配置
export interface EpisodeSkipConfig {
  source: string; // 资源站标识
  id: string; // 剧集ID
  title: string; // 剧集标题
  segments: SkipSegment[]; // 跳过片段列表
  updated_time: number; // 最后更新时间
}

// 用户播放统计数据结构
export interface UserPlayStat {
  username: string; // 用户名
  totalWatchTime: number; // 总观看时间（秒）
  totalPlays: number; // 总播放次数
  lastPlayTime: number; // 最后播放时间戳
  recentRecords: PlayRecord[]; // 最近播放记录（最多10条）
  avgWatchTime: number; // 平均每次观看时长
  mostWatchedSource: string; // 最常观看的来源

  // 新增高级统计字段
  totalMovies?: number; // 观看影片总数（去重）
  firstWatchDate?: number; // 首次观看时间戳
  lastUpdateTime?: number; // 最后更新时间戳
  createdAt?: number; // 注册时间戳
  loginDays?: number; // 累计登录天数
  lastLoginDate?: number; // 最后登录时间（已有字段）
  lastLoginTime?: number; // 最后登入时间戳（新增，与lastLoginDate统一概念）
  firstLoginTime?: number; // 首次登入时间戳（新增）
  loginCount?: number; // 登入次数（新增）
  activeStreak?: number; // 连续活跃天数
  continuousLoginDays?: number; // 连续登录天数
}

// 全站播放统计数据结构
export interface PlayStatsResult {
  totalUsers: number; // 总用户数
  totalWatchTime: number; // 全站总观看时间
  totalPlays: number; // 全站总播放次数
  avgWatchTimePerUser: number; // 用户平均观看时长
  avgPlaysPerUser: number; // 用户平均播放次数
  userStats: Array<{
    username: string;
    totalWatchTime: number;
    totalPlays: number;
    lastPlayTime: number;
    recentRecords: PlayRecord[];
    avgWatchTime: number;
    mostWatchedSource: string;
    registrationDays: number; // 注册天数
    lastLoginTime: number; // 最后登录时间
    loginCount: number; // 登入次数
    createdAt: number; // 用户创建时间
  }>; // 每个用户的统计
  topSources: Array<{
    // 热门来源统计（前5名）
    source: string;
    count: number;
  }>;
  dailyStats: Array<{
    // 近7天每日统计
    date: string;
    watchTime: number;
    plays: number;
  }>;
  // 新增：用户注册统计
  registrationStats: {
    todayNewUsers: number; // 今日新增用户
    totalRegisteredUsers: number; // 总注册用户数
    registrationTrend: Array<{
      // 近7天注册趋势
      date: string;
      newUsers: number;
    }>;
  };
  // 新增：用户活跃度统计
  activeUsers: {
    daily: number; // 日活跃用户数
    weekly: number; // 周活跃用户数
    monthly: number; // 月活跃用户数
  };
}

// 内容热度统计数据结构
export interface ContentStat {
  source: string;
  id: string;
  title: string;
  source_name: string;
  cover: string;
  year: string;
  playCount: number; // 播放次数
  totalWatchTime: number; // 总观看时长
  averageWatchTime: number; // 平均观看时长
  lastPlayed: number; // 最后播放时间
  uniqueUsers: number; // 观看用户数
}

// 发布日历数据结构
export interface ReleaseCalendarItem {
  id: string; // 唯一标识符
  title: string; // 影视名称
  type: 'movie' | 'tv'; // 类型：电影或电视剧
  director: string; // 导演
  actors: string; // 主演
  region: string; // 地区
  genre: string; // 类型/标签
  releaseDate: string; // 发布日期 (YYYY-MM-DD)
  cover?: string; // 封面图片URL
  description?: string; // 简介
  episodes?: number; // 集数（电视剧）
  source: 'manmankan'; // 数据来源
  createdAt: number; // 记录创建时间戳
  updatedAt: number; // 记录更新时间戳
}

// 发布日历API响应结构
export interface ReleaseCalendarResult {
  items: ReleaseCalendarItem[];
  total: number;
  hasMore: boolean;
  filters: {
    types: Array<{ value: 'movie' | 'tv'; label: string; count: number }>;
    regions: Array<{ value: string; label: string; count: number }>;
    genres: Array<{ value: string; label: string; count: number }>;
  };
}

// 个性化发布推荐结构
export interface PersonalizedReleaseRecommendation {
  userId: string;
  recommendations: Array<{
    item: ReleaseCalendarItem;
    reason: string; // 推荐理由
    score: number; // 推荐分数 0-100
    matchedPreferences: string[]; // 匹配的用户偏好
  }>;
  generatedAt: number; // 生成时间戳
}
