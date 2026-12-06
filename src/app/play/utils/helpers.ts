export { filterAdsFromM3U8, filterAdsFromM3U8Async } from '@/lib/ad-filter';
export {
  generateChinesePunctuationVariants,
  generateSearchVariants,
} from '@/lib/media/search-variants';

/**
 * 格式化时间（秒）为 HH:MM:SS 或 MM:SS 格式
 */
export const formatTime = (seconds: number): string => {
  if (seconds === 0) return '00:00';

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.round(seconds % 60);

  if (hours === 0) {
    // 不到一小时，格式为 00:00
    return `${minutes.toString().padStart(2, '0')}:${remainingSeconds
      .toString()
      .padStart(2, '0')}`;
  } else {
    // 超过一小时，格式为 00:00:00
    return `${hours.toString().padStart(2, '0')}:${minutes
      .toString()
      .padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  }
};

/**
 * 检查是否包含查询中的所有关键词
 */
export const checkAllKeywordsMatch = (
  queryTitle: string,
  resultTitle: string,
): boolean => {
  const queryWords = queryTitle
    .replace(/[^\w\s\u4e00-\u9fff]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  if (queryWords.length === 0) {
    return false;
  }

  // 检查结果标题是否包含查询中的所有关键词
  return queryWords.every((word) => resultTitle.includes(word));
};

/**
 * 将测速文本（如 `1.50 MB/s` / `512.00 KB/s`）统一解析为 KB/s；
 * 未知、测量中或非法值返回 0。
 */
export function parseSpeedToKBps(speedStr: string | undefined): number {
  if (!speedStr || speedStr === '未知' || speedStr === '测量中...') return 0;
  const match = speedStr.match(/^([\d.]+)\s*(KB\/s|MB\/s)$/i);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return match[2].toUpperCase() === 'MB/S' ? value * 1024 : value;
}

/**
 * 计算播放源综合评分
 */
export const calculateSourceScore = (
  testResult: {
    quality: string;
    loadSpeed: string;
    pingTime: number;
  },
  maxSpeed: number,
  minPing: number,
  maxPing: number,
): number => {
  let score = 0;

  // 分辨率评分 (40% 权重)
  const qualityScore = (() => {
    switch (testResult.quality) {
      case '4K':
        return 100;
      case '2K':
        return 85;
      case '1080p':
        return 75;
      case '720p':
        return 60;
      case '480p':
        return 40;
      case 'SD':
        return 20;
      default:
        return 0;
    }
  })();
  score += qualityScore * 0.4;

  // 下载速度评分 (40% 权重) - 基于最大速度线性映射
  // 未测出速度或采样无效不得高于实测正速度源
  const speedScore = (() => {
    const speedKBps = parseSpeedToKBps(testResult.loadSpeed);
    if (speedKBps <= 0 || maxSpeed <= 0) return 0;

    // 基于最大速度线性映射，最高100分
    const speedRatio = speedKBps / maxSpeed;
    return Math.min(100, Math.max(0, speedRatio * 100));
  })();
  score += speedScore * 0.4;

  // 网络延迟评分 (20% 权重) - 基于延迟范围线性映射
  const pingScore = (() => {
    const ping = testResult.pingTime;
    if (ping <= 0 || ping >= 9999) return 0; // 无效或超时兜底延迟不参与高分

    // 如果所有延迟都相同，给满分
    if (maxPing <= minPing) return 100;

    // 线性映射：最低延迟=100分，最高延迟=0分
    const pingRatio = (maxPing - ping) / (maxPing - minPing);
    return Math.min(100, Math.max(0, pingRatio * 100));
  })();
  score += pingScore * 0.2;

  return Math.round(score * 100) / 100; // 保留两位小数
};
