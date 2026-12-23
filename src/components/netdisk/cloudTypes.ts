export interface NetDiskLink {
  url: string;
  password: string;
  note: string;
  datetime: string;
  source: string;
  images?: string[];
}

export interface CloudTypeMeta {
  name: string;
  color: string;
  tintColor: string;
  icon: string;
  domain: string;
}

export const CLOUD_TYPES: Record<string, CloudTypeMeta> = {
  baidu: {
    name: '百度网盘',
    color: 'bg-blue-500',
    tintColor: 'bg-blue-500/10 hover:bg-blue-500/20',
    icon: '📁',
    domain: 'pan.baidu.com',
  },
  aliyun: {
    name: '阿里云盘',
    color: 'bg-orange-500',
    tintColor: 'bg-orange-500/10 hover:bg-orange-500/20',
    icon: '☁️',
    domain: 'alipan.com',
  },
  quark: {
    name: '夸克网盘',
    color: 'bg-purple-500',
    tintColor: 'bg-purple-500/10 hover:bg-purple-500/20',
    icon: '⚡',
    domain: 'pan.quark.cn',
  },
  tianyi: {
    name: '天翼云盘',
    color: 'bg-red-500',
    tintColor: 'bg-red-500/10 hover:bg-red-500/20',
    icon: '📱',
    domain: 'cloud.189.cn',
  },
  uc: {
    name: 'UC网盘',
    color: 'bg-green-500',
    tintColor: 'bg-green-500/10 hover:bg-green-500/20',
    icon: '🌐',
    domain: 'drive.uc.cn',
  },
  mobile: {
    name: '移动云盘',
    color: 'bg-cyan-500',
    tintColor: 'bg-cyan-500/10 hover:bg-cyan-500/20',
    icon: '📲',
    domain: 'caiyun.139.com',
  },
  '115': {
    name: '115网盘',
    color: 'bg-gray-500',
    tintColor: 'bg-gray-500/10 hover:bg-gray-500/20',
    icon: '💾',
    domain: '115.com',
  },
  pikpak: {
    name: 'PikPak',
    color: 'bg-pink-500',
    tintColor: 'bg-pink-500/10 hover:bg-pink-500/20',
    icon: '📦',
    domain: 'mypikpak.com',
  },
  xunlei: {
    name: '迅雷网盘',
    color: 'bg-yellow-500',
    tintColor: 'bg-yellow-500/10 hover:bg-yellow-500/20',
    icon: '⚡',
    domain: 'pan.xunlei.com',
  },
  '123': {
    name: '123网盘',
    color: 'bg-indigo-500',
    tintColor: 'bg-indigo-500/10 hover:bg-indigo-500/20',
    icon: '🔢',
    domain: '123pan.com',
  },
  magnet: {
    name: '磁力链接',
    color: 'bg-black',
    tintColor: 'bg-black/10 hover:bg-black/20',
    icon: '🧲',
    domain: 'magnet:',
  },
  ed2k: {
    name: '电驴链接',
    color: 'bg-teal-500',
    tintColor: 'bg-teal-500/10 hover:bg-teal-500/20',
    icon: '🐴',
    domain: 'ed2k://',
  },
  others: {
    name: '其他',
    color: 'bg-gray-400',
    tintColor: 'bg-gray-400/10 hover:bg-gray-400/20',
    icon: '📄',
    domain: '',
  },
};

const ALLOWED_STANDARD_SCHEMES = new Set(['http:', 'https:', 'ftp:']);
const CUSTOM_DOWNLOAD_SCHEME_RE = /^(magnet:|ed2k:\/\/|thunder:\/\/)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * 过滤外部 PanSou 返回的 URL，阻止 javascript:/data: 等危险协议触发 DOM XSS；
 * 对 ed2k://|file|... 等含非标准主机字符的下载协议采用显式前缀白名单放行。
 */
export function sanitizeNetDiskUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || hasControlChar(trimmed)) return null;
  if (CUSTOM_DOWNLOAD_SCHEME_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_STANDARD_SCHEMES.has(parsed.protocol.toLowerCase())
      ? trimmed
      : null;
  } catch {
    return null;
  }
}
