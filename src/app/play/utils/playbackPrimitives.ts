/**
 * play 模块跨文件共享的轻量基础原语：
 * 统一 Record 断言、NetworkInformation 读取、前向缓冲秒数计算与通用设备子集类型，
 * 避免在缓冲/探活/事件绑定/HLS 配置中反复拷贝。
 */

export interface BasicDeviceInfo {
  userAgent: string;
  isIOS: boolean;
  isIOS13: boolean;
  isMobile: boolean;
  isTablet?: boolean;
}

export interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (event: string, listener: () => void) => void;
  removeEventListener?: (event: string, listener: () => void) => void;
}

export interface NetworkHint {
  effectiveType?: string;
  downlinkMbps?: number;
  saveData?: boolean;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

export function getNavigatorConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection ?? null;
}

export function readNetworkHint(): NetworkHint {
  const conn = getNavigatorConnection();
  if (!conn) return {};
  const downlink =
    typeof conn.downlink === 'number' &&
    Number.isFinite(conn.downlink) &&
    conn.downlink > 0
      ? conn.downlink
      : undefined;
  return {
    effectiveType:
      typeof conn.effectiveType === 'string' ? conn.effectiveType : undefined,
    downlinkMbps: downlink,
    saveData: typeof conn.saveData === 'boolean' ? conn.saveData : undefined,
  };
}

/** 计算当前播放位置之后、包含当前时间点的连续已缓冲时长（秒） */
export function getForwardBufferedSeconds(
  video: Pick<HTMLVideoElement, 'buffered' | 'currentTime'> | null | undefined,
  currentTimeOverride?: number,
): number {
  if (!video?.buffered || video.buffered.length === 0) return 0;
  const currentTime =
    typeof currentTimeOverride === 'number' &&
    Number.isFinite(currentTimeOverride)
      ? currentTimeOverride
      : Number.isFinite(video.currentTime)
        ? video.currentTime
        : 0;
  let forward = 0;
  try {
    for (let i = 0; i < video.buffered.length; i += 1) {
      const start = video.buffered.start(i);
      const end = video.buffered.end(i);
      if (currentTime >= start - 0.5 && currentTime <= end) {
        forward = Math.max(forward, end - currentTime);
      }
    }
  } catch {
    return 0;
  }
  return forward;
}
