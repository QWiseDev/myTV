// TVBox源格式接口 (基于官方标准)
export interface TVBoxSource {
  key: string;
  name: string;
  type: number; // 0=XML接口, 1=JSON接口, 3=Spider/JAR接口
  api: string;
  searchable?: number; // 0=不可搜索, 1=可搜索
  quickSearch?: number; // 0=不支持快速搜索, 1=支持快速搜索
  filterable?: number; // 0=不支持分类筛选, 1=支持分类筛选
  changeable?: number; // 0=不可换源, 1=允许换源
  ext?: string; // 扩展数据字段，可包含配置规则或外部文件URL
  jar?: string; // 自定义JAR文件地址
  playerType?: number; // 播放器类型 (0: 系统, 1: ijk, 2: exo, 10: mxplayer, -1: 使用设置页默认)
  playerUrl?: string; // 站点解析URL
  categories?: string[]; // 自定义资源分类和排序
  hide?: number; // 是否隐藏源站 (1: 隐藏, 0: 显示)
  header?: Record<string, string>;
  timeout?: number;
  retry?: number;
}

export interface TVBoxConfig {
  spider?: string; // 爬虫jar包地址
  wallpaper?: string; // 壁纸地址
  lives?: Array<{
    name: string;
    type: number;
    url: string;
    epg?: string;
    logo?: string;
  }>; // 直播源
  sites: TVBoxSource[]; // 影视源
  parses?: Array<{
    name: string;
    type: number;
    url: string;
    ext?: Record<string, unknown>;
    header?: Record<string, string>;
  }>; // 解析源
  flags?: string[]; // 播放标识
  ijk?: Array<{
    group: string;
    options: Array<{
      category: number;
      name: string;
      value: string;
    }>;
  }>; // IJK播放器配置
  ads?: string[]; // 广告过滤规则
  doh?: Array<{
    name: string;
    url: string;
    ips: string[];
  }>; // DNS over HTTPS 配置
  rules?: Array<{
    name: string;
    hosts: string[];
    regex: string[];
  }>; // 播放规则（用于影视仓模式）
  maxHomeVideoContent?: string; // 首页最大视频数量
  spider_backup?: string; // 备用本地代理地址
  spider_url?: string; // 实际使用的 spider URL
  spider_md5?: string; // spider jar 的 MD5
  spider_cached?: boolean; // 是否来自缓存
  spider_real_size?: number; // 实际 jar 大小（字节）
  spider_tried?: number; // 尝试次数
  spider_success?: boolean; // 是否成功获取远程 jar
  spider_candidates?: string[]; // 候选地址列表
}

// TVBox 默认兜底分类（定时任务缓存未命中或该源无有效分类能力时使用）
export const DEFAULT_TVBOX_CATEGORIES = [
  '电影',
  '电视剧',
  '综艺',
  '动漫',
  '纪录片',
];

export const DEFAULT_TVBOX_FLAGS = [
  'youku',
  'qq',
  'iqiyi',
  'qiyi',
  'letv',
  'sohu',
  'tudou',
  'pptv',
  'mgtv',
  'wasu',
  'bilibili',
  'le',
  'duoduozy',
  'renrenmi',
  'xigua',
  '优酷',
  '腾讯',
  '爱奇艺',
  '奇艺',
  '乐视',
  '搜狐',
  '土豆',
  'PPTV',
  '芒果',
  '华数',
  '哔哩',
  '1905',
];

export const DEFAULT_TVBOX_IJK = [
  {
    group: '软解码',
    options: [
      { category: 4, name: 'opensles', value: '0' },
      { category: 4, name: 'overlay-format', value: '842225234' },
      { category: 4, name: 'framedrop', value: '1' },
      { category: 4, name: 'start-on-prepared', value: '1' },
      { category: 1, name: 'http-detect-range-support', value: '0' },
      { category: 1, name: 'fflags', value: 'fastseek' },
      { category: 4, name: 'reconnect', value: '1' },
      { category: 4, name: 'enable-accurate-seek', value: '0' },
      { category: 4, name: 'mediacodec', value: '0' },
      { category: 4, name: 'mediacodec-auto-rotate', value: '0' },
      {
        category: 4,
        name: 'mediacodec-handle-resolution-change',
        value: '0',
      },
      { category: 2, name: 'skip_loop_filter', value: '48' },
      { category: 4, name: 'packet-buffering', value: '0' },
      { category: 1, name: 'analyzeduration', value: '2000000' },
      { category: 1, name: 'probesize', value: '10485760' },
      { category: 1, name: 'flush_packets', value: '1' },
    ],
  },
  {
    group: '硬解码',
    options: [
      { category: 4, name: 'opensles', value: '0' },
      { category: 4, name: 'overlay-format', value: '842225234' },
      { category: 4, name: 'framedrop', value: '1' },
      { category: 4, name: 'start-on-prepared', value: '1' },
      { category: 1, name: 'http-detect-range-support', value: '0' },
      { category: 1, name: 'fflags', value: 'fastseek' },
      { category: 4, name: 'reconnect', value: '1' },
      { category: 4, name: 'enable-accurate-seek', value: '0' },
      { category: 4, name: 'mediacodec', value: '1' },
      { category: 4, name: 'mediacodec-auto-rotate', value: '1' },
      {
        category: 4,
        name: 'mediacodec-handle-resolution-change',
        value: '1',
      },
      { category: 2, name: 'skip_loop_filter', value: '48' },
      { category: 4, name: 'packet-buffering', value: '0' },
      { category: 1, name: 'analyzeduration', value: '2000000' },
      { category: 1, name: 'probesize', value: '10485760' },
    ],
  },
];

export const DEFAULT_TVBOX_ADS = [
  'mimg.0c1q0l.cn',
  'www.googletagmanager.com',
  'www.google-analytics.com',
  'mc.usihnbcq.cn',
  'mg.g1mm3d.cn',
  'mscs.svaeuzh.cn',
  'cnzz.hhurm.com',
  'tp.vinuxhome.com',
  'cnzz.mmstat.com',
  'www.baihuillq.com',
  's23.cnzz.com',
  'z3.cnzz.com',
  'c.cnzz.com',
  'stj.v1vo.top',
  'z12.cnzz.com',
  'img.mosflower.cn',
  'tips.gamevvip.com',
  'ehwe.yhdtns.com',
  'xdn.cqqc3.com',
  'www.jixunkyy.cn',
  'sp.chemacid.cn',
  'hm.baidu.com',
  's9.cnzz.com',
  'z6.cnzz.com',
  'um.cavuc.com',
  'mav.mavuz.com',
  'wofwk.aoidf3.com',
  'z5.cnzz.com',
  'xc.hubeijieshikj.cn',
  'tj.tianwenhu.com',
  'xg.gars57.cn',
  'k.jinxiuzhilv.com',
  'cdn.bootcss.com',
  'ppl.xunzhuo123.com',
  'xomk.jiangjunmh.top',
  'img.xunzhuo123.com',
  'z1.cnzz.com',
  's13.cnzz.com',
  'xg.huataisangao.cn',
  'z7.cnzz.com',
  'z2.cnzz.com',
  's96.cnzz.com',
  'q11.cnzz.com',
  'thy.dacedsfa.cn',
  'xg.whsbpw.cn',
  's19.cnzz.com',
  'z8.cnzz.com',
  's4.cnzz.com',
  'f5w.as12df.top',
  'ae01.alicdn.com',
  'www.92424.cn',
  'k.wudejia.com',
  'vivovip.mmszxc.top',
  'qiu.xixiqiu.com',
  'cdnjs.hnfenxun.com',
  'cms.qdwght.com',
];

export const DEFAULT_TVBOX_DOH = [
  {
    name: '阿里DNS',
    url: 'https://dns.alidns.com/dns-query',
    ips: ['223.5.5.5', '223.6.6.6'],
  },
  {
    name: '腾讯DNS',
    url: 'https://doh.pub/dns-query',
    ips: ['119.29.29.29', '119.28.28.28'],
  },
  {
    name: 'Google DNS',
    url: 'https://dns.google/dns-query',
    ips: ['8.8.8.8', '8.8.4.4'],
  },
];

export const YINGSHICANG_PARSES = [
  { name: '线路一', type: 0, url: 'https://jx.xmflv.com/?url=' },
  { name: '线路二', type: 0, url: 'https://www.yemu.xyz/?url=' },
  { name: '线路三', type: 0, url: 'https://jx.aidouer.net/?url=' },
  { name: '线路四', type: 0, url: 'https://www.8090g.cn/?url=' },
];

export const YINGSHICANG_FLAGS = [
  'youku',
  'qq',
  'iqiyi',
  'qiyi',
  'letv',
  'sohu',
  'tudou',
  'pptv',
  'mgtv',
  'wasu',
  'bilibili',
  'renrenmi',
];

export const YINGSHICANG_RULES = [
  {
    name: '量子资源',
    hosts: ['vip.lz', 'hd.lz', 'v.cdnlz.com'],
    regex: [
      '#EXT-X-DISCONTINUITY\\r?\\n\\#EXTINF:6.433333,[\\s\\S]*?#EXT-X-DISCONTINUITY',
      '#EXTINF.*?\\s+.*?1o.*?\\.ts\\s+',
    ],
  },
  {
    name: '非凡资源',
    hosts: ['vip.ffzy', 'hd.ffzy', 'v.ffzyapi.com'],
    regex: [
      '#EXT-X-DISCONTINUITY\\r?\\n\\#EXTINF:6.666667,[\\s\\S]*?#EXT-X-DISCONTINUITY',
      '#EXTINF.*?\\s+.*?1o.*?\\.ts\\s+',
    ],
  },
];
