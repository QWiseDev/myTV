// 用户留言接口
export interface Feedback {
  id: string; // 唯一ID
  username?: string; // 用户名（可选，未登录用户为空）
  content: string; // 留言内容
  createdAt: number; // 创建时间戳
  read?: boolean; // 是否已读
}

export interface HeroBannerItem {
  id: string; // 唯一ID
  title: string; // 片名（必填）
  poster?: string; // 竖版海报 URL（可选）
  backdrop?: string; // 16:9 横图 URL（可选；留空时前台自动通过 TMDB/豆瓣剧照补齐）
  year?: string; // 年份（可选）
  rate?: string; // 评分（可选）
  badgeLabel?: string; // 角标文字（可选，如「精选」「剧集」「电影」「综艺」）
  overview?: string; // 简介（可选）
  doubanId?: number; // 豆瓣 ID（可选，用于预告片与剧照兜底）
  href?: string; // 自定义跳转链接（可选；留空自动按片名跳转播放页）
  disabled?: boolean; // 是否禁用
}

export interface AdminConfig {
  ConfigSubscribtion: {
    URL: string;
    AutoUpdate: boolean;
    LastCheck: string;
  };
  ConfigFile: string;
  SiteConfig: {
    SiteName: string;
    Announcement: string;
    SearchDownstreamMaxPage: number;
    SiteInterfaceCacheTime: number;
    DoubanProxyType: string;
    DoubanProxy: string;
    DoubanImageProxyType: string;
    DoubanImageProxy: string;
    DisableYellowFilter: boolean;
    FluidSearch: boolean;
    CustomAdFilterCode?: string;
    CustomAdFilterVersion?: number;
    // TMDB配置
    TMDBApiKey?: string;
    TMDBLanguage?: string;
    EnableTMDBActorSearch?: boolean;
  };
  UserConfig: {
    AllowRegister?: boolean; // 是否允许用户注册，默认 true
    AutoCleanupInactiveUsers?: boolean; // 是否自动清理非活跃用户，默认 false
    InactiveUserDays?: number; // 非活跃用户保留天数，默认 7
    Users: {
      username: string;
      role: 'user' | 'admin' | 'owner';
      banned?: boolean;
      enabledApis?: string[]; // 优先级高于tags限制（网站内搜索用）
      tags?: string[]; // 多 tags 取并集限制
      createdAt?: number; // 用户注册时间戳
      tokenInvalidBefore?: number; // 改密/封禁后使旧签名 Cookie 失效的截止时间戳
      tvboxToken?: string; // 用户专属的 TVBox Token
      tvboxEnabledSources?: string[]; // TVBox 可访问的源（为空则返回所有源）
    }[];
    Tags?: {
      name: string;
      enabledApis: string[];
    }[];
  };
  SourceConfig: {
    key: string;
    name: string;
    api: string;
    detail?: string;
    from: 'config' | 'custom';
    disabled?: boolean;
    /** 成人源：仅黄果模块（登录用户可见）使用，全局搜索/换源/默认片源库均不包含 */
    adult?: boolean;
  }[];
  CustomCategories: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
    from: 'config' | 'custom';
    disabled?: boolean;
  }[];
  LiveConfig?: {
    key: string;
    name: string;
    url: string; // m3u 地址
    ua?: string;
    epg?: string; // 节目单
    direct?: boolean; // 浏览器直连：分片不经服务器代理（源需支持 CORS）
    from: 'config' | 'custom';
    channelNumber?: number;
    disabled?: boolean;
  }[];
  /** 独立分片代理配置（优先于环境变量 SEGMENT_PROXY_BASE/TOKEN） */
  LiveProxyConfig?: {
    baseUrl?: string;
    token?: string;
  };
  NetDiskConfig?: {
    enabled: boolean; // 是否启用网盘搜索
    pansouUrl: string; // PanSou服务地址
    timeout: number; // 请求超时时间(秒)
    enabledCloudTypes: string[]; // 启用的网盘类型
  };
  AIRecommendConfig?: {
    enabled: boolean; // 是否启用AI推荐功能
    apiUrl: string; // OpenAI兼容API地址
    apiKey: string; // API密钥
    model: string; // 模型名称
    temperature: number; // 温度参数 0-2
    maxTokens: number; // 最大token数
  };
  YouTubeConfig?: {
    enabled: boolean; // 是否启用YouTube搜索功能
    apiKey: string; // YouTube Data API v3密钥
    enableDemo: boolean; // 是否启用演示模式
    maxResults: number; // 每页最大搜索结果数
    enabledRegions: string[]; // 启用的地区代码列表
    enabledCategories: string[]; // 启用的视频分类列表
  };
  DanmuConfig?: {
    apiBaseUrl: string; // 弹幕 API 服务地址
  };
  GuestConfig?: {
    enabled: boolean; // 是否开启访客访问（未登录可浏览首页/播放/搜索），缺省视为 true
    sources: string[]; // 访客源 key 列表（顺序=优先级）；为空时回退默认访客源集合
  };
  HeroBannerConfig?: HeroBannerItem[]; // 首页自定义 Banner 列表（按顺序优先展示，其余走原规则补齐）
  TVBoxSecurityConfig?: {
    enableAuth: boolean; // 是否启用Token验证
    token: string; // 访问Token
    enableIpWhitelist: boolean; // 是否启用IP白名单
    allowedIPs: string[]; // 允许的IP地址列表
    enableRateLimit: boolean; // 是否启用频率限制
    rateLimit: number; // 每分钟允许的请求次数
  };
  Feedbacks?: Feedback[]; // 用户留言列表
}

export interface AdminConfigResult {
  Role: 'owner' | 'admin';
  Config: AdminConfig;
}
