/**
 * 智能缓存系统
 * 基于源稳定性动态调整缓存时间，供全站媒体探测与选源/容灾模块共享。
 */

interface HLSLevel {
  width: number;
  height: number;
  bitrate: number;
  name?: string;
  codecSet?: string;
  frameRate?: number;
}

interface SourceTestResult {
  quality: string;
  loadSpeed: string;
  pingTime: number;
  timestamp: number;
  success: boolean;
  levels?: HLSLevel[];
  maxResolution?: string;
  minResolution?: string;
  maxBandwidth?: number;
  minBandwidth?: number;
}

interface SourceReliability {
  sourceKey: string;
  successCount: number;
  totalCount: number;
  avgResponseTime: number;
  avgQuality: string;
  lastTestTime: number;
  stability: number; // 0-1 之间，表示稳定性
}

class SmartCache {
  private cache = new Map<string, SourceTestResult>();
  private reliability = new Map<string, SourceReliability>();
  private pingSampleCount = new Map<string, number>();
  private qualitySampleCount = new Map<string, number>();
  private readonly DEFAULT_CACHE_TTL = 15 * 60 * 1000;
  private readonly MAX_CACHE_TTL = 60 * 60 * 1000;
  private readonly MIN_CACHE_TTL = 5 * 60 * 1000;

  private readonly MAX_CACHE_SIZE = 50;
  private readonly MAX_RELIABILITY_SIZE = 100;

  /**
   * 生成结果缓存键：按归一化完整地址区分（保留查询参数、忽略 hash），
   * 避免同一 CDN 域名下不同影片、不同清晰度或失效链接互相串台。
   */
  private generateCacheKey(m3u8Url: string): string {
    try {
      const url = new URL(m3u8Url);
      return `${url.origin}${url.pathname}${url.search}`;
    } catch {
      return m3u8Url;
    }
  }

  /**
   * 生成域名可靠性统计键：用于跨视频累积域名级稳定性与动态 TTL。
   */
  private generateReliabilityKey(m3u8Url: string): string {
    try {
      const url = new URL(m3u8Url);
      return url.hostname || m3u8Url;
    } catch {
      return m3u8Url;
    }
  }

  private calculateStability(reliability: SourceReliability): number {
    const successRate =
      reliability.totalCount > 0
        ? reliability.successCount / reliability.totalCount
        : 0;

    const testConfidence = Math.min(reliability.totalCount / 10, 1);
    return successRate * testConfidence;
  }

  private getCacheTTL(reliability: SourceReliability | undefined): number {
    if (!reliability) {
      return this.DEFAULT_CACHE_TTL;
    }

    const stability = this.calculateStability(reliability);
    const successRate =
      reliability.totalCount > 0
        ? reliability.successCount / reliability.totalCount
        : 0;

    let ttl: number;

    if (stability > 0.9 && successRate > 0.95) {
      ttl = this.MAX_CACHE_TTL;
    } else if (stability > 0.8 && successRate > 0.85) {
      ttl = 30 * 60 * 1000;
    } else if (stability > 0.6 && successRate > 0.7) {
      ttl = this.DEFAULT_CACHE_TTL;
    } else if (stability > 0.4 && successRate > 0.5) {
      ttl = 10 * 60 * 1000;
    } else {
      ttl = this.MIN_CACHE_TTL;
    }

    if (reliability.avgResponseTime < 200) {
      ttl *= 1.2;
    } else if (reliability.avgResponseTime > 1000) {
      ttl *= 0.8;
    }

    return Math.max(this.MIN_CACHE_TTL, Math.min(this.MAX_CACHE_TTL, ttl));
  }

  get(m3u8Url: string): SourceTestResult | null {
    const cacheKey = this.generateCacheKey(m3u8Url);
    const cached = this.cache.get(cacheKey);
    if (!cached || !cached.success) {
      return null;
    }

    const reliability = this.reliability.get(
      this.generateReliabilityKey(m3u8Url),
    );
    const ttl = this.getCacheTTL(reliability);
    const now = Date.now();

    if (now - cached.timestamp < ttl) {
      return cached;
    }

    this.cache.delete(cacheKey);
    return null;
  }

  private cleanupOldestEntries(): void {
    if (this.cache.size >= this.MAX_CACHE_SIZE) {
      const oldestKeys = Array.from(this.cache.keys())
        .sort((a, b) => {
          const timeA = this.cache.get(a)?.timestamp || 0;
          const timeB = this.cache.get(b)?.timestamp || 0;
          return timeA - timeB;
        })
        .slice(0, Math.floor(this.MAX_CACHE_SIZE * 0.3));

      oldestKeys.forEach((key) => {
        this.cache.delete(key);
      });
    }

    if (this.reliability.size >= this.MAX_RELIABILITY_SIZE) {
      const oldestReliabilityKeys = Array.from(this.reliability.keys())
        .sort((a, b) => {
          const timeA = this.reliability.get(a)?.lastTestTime || 0;
          const timeB = this.reliability.get(b)?.lastTestTime || 0;
          return timeA - timeB;
        })
        .slice(0, Math.floor(this.MAX_RELIABILITY_SIZE * 0.3));

      oldestReliabilityKeys.forEach((key) => {
        this.reliability.delete(key);
        this.pingSampleCount.delete(key);
        this.qualitySampleCount.delete(key);
      });
    }
  }

  set(m3u8Url: string, result: Omit<SourceTestResult, 'timestamp'>): void {
    const cacheKey = this.generateCacheKey(m3u8Url);
    const reliabilityKey = this.generateReliabilityKey(m3u8Url);
    const now = Date.now();

    this.cleanupOldestEntries();

    if (result.success) {
      this.cache.set(cacheKey, {
        ...result,
        timestamp: now,
      });
    } else {
      this.cache.delete(cacheKey);
    }

    const reliability = this.reliability.get(reliabilityKey) || {
      sourceKey: reliabilityKey,
      successCount: 0,
      totalCount: 0,
      avgResponseTime: 0,
      avgQuality: '未知',
      lastTestTime: 0,
      stability: 0,
    };

    reliability.totalCount++;
    if (result.success) {
      reliability.successCount++;
    }

    if (result.success && result.pingTime > 0 && result.pingTime < 9999) {
      const prevPingSamples =
        this.pingSampleCount.get(reliabilityKey) ??
        (reliability.avgResponseTime > 0
          ? Math.max(1, reliability.successCount - 1)
          : 0);
      reliability.avgResponseTime =
        prevPingSamples > 0
          ? (reliability.avgResponseTime * prevPingSamples + result.pingTime) /
            (prevPingSamples + 1)
          : result.pingTime;
      this.pingSampleCount.set(reliabilityKey, prevPingSamples + 1);
    }

    const qualityScore = this.getQualityScore(result.quality);
    if (result.success && qualityScore > 0) {
      const currentQualityScore = this.getQualityScore(reliability.avgQuality);
      const prevQualitySamples =
        this.qualitySampleCount.get(reliabilityKey) ??
        (currentQualityScore > 0
          ? Math.max(1, reliability.successCount - 1)
          : 0);
      reliability.avgQuality =
        prevQualitySamples > 0 && currentQualityScore > 0
          ? this.getQualityFromScore(
              (currentQualityScore * prevQualitySamples + qualityScore) /
                (prevQualitySamples + 1),
            )
          : result.quality;
      this.qualitySampleCount.set(reliabilityKey, prevQualitySamples + 1);
    }

    reliability.lastTestTime = now;
    reliability.stability = this.calculateStability(reliability);

    this.reliability.set(reliabilityKey, reliability);
  }

  private getQualityScore(quality: string): number {
    switch (quality) {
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
  }

  private getQualityFromScore(score: number): string {
    if (score >= 95) return '4K';
    if (score >= 80) return '2K';
    if (score >= 70) return '1080p';
    if (score >= 55) return '720p';
    if (score >= 35) return '480p';
    if (score >= 15) return 'SD';
    return '未知';
  }

  getReliability(m3u8Url: string): SourceReliability | undefined {
    const reliabilityKey = this.generateReliabilityKey(m3u8Url);
    return this.reliability.get(reliabilityKey);
  }

  cleanup(): void {
    const now = Date.now();

    this.cache.forEach((cached, key) => {
      if (!cached.success) {
        this.cache.delete(key);
        return;
      }

      const reliability = this.reliability.get(
        this.generateReliabilityKey(key),
      );
      const ttl = this.getCacheTTL(reliability);
      if (now - cached.timestamp >= ttl) {
        this.cache.delete(key);
      }
    });
  }

  getStats(): {
    cacheSize: number;
    reliabilitySize: number;
    avgStability: number;
    totalTests: number;
    avgSuccessRate: number;
  } {
    const stabilities = Array.from(this.reliability.values()).map(
      (r) => r.stability,
    );
    const successRates = Array.from(this.reliability.values()).map((r) =>
      r.totalCount > 0 ? r.successCount / r.totalCount : 0,
    );

    return {
      cacheSize: this.cache.size,
      reliabilitySize: this.reliability.size,
      avgStability:
        stabilities.length > 0
          ? stabilities.reduce((sum, s) => sum + s, 0) / stabilities.length
          : 0,
      totalTests: Array.from(this.reliability.values()).reduce(
        (sum, r) => sum + r.totalCount,
        0,
      ),
      avgSuccessRate:
        successRates.length > 0
          ? successRates.reduce((sum, r) => sum + r, 0) / successRates.length
          : 0,
    };
  }

  exportReliabilityData(): Record<string, SourceReliability> {
    const data: Record<string, SourceReliability> = {};
    this.reliability.forEach((reliability, key) => {
      data[key] = { ...reliability };
    });
    return data;
  }

  importReliabilityData(data: Record<string, SourceReliability>): void {
    for (const [key, reliability] of Object.entries(data)) {
      this.reliability.set(key, { ...reliability });
    }
  }
}

const smartCache = new SmartCache();

export { SmartCache, smartCache };
export type { HLSLevel, SourceReliability, SourceTestResult };
