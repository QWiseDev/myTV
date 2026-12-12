import type {
  DynamicBufferArtLike,
  DynamicBufferHlsLike,
} from './dynamicBuffer';
import type { BufferStrategy, DynamicBufferPlan } from './dynamicBufferPolicy';

const BUFFER_SETTING_NAME = 'dynamic-buffer';

/** 注册 Artplayer 设置项中的「动态缓冲」模式切换器 */
export function registerDynamicBufferSetting(params: {
  art: DynamicBufferArtLike;
  initialStrategy: BufferStrategy;
  initialTooltip: string;
  getLastTooltip: () => string;
  getStrategyLabel: (strategy: BufferStrategy) => string;
  onSelectStrategy: (next: BufferStrategy) => DynamicBufferPlan;
}): void {
  params.art.setting?.add?.({
    name: BUFFER_SETTING_NAME,
    html: '动态缓冲',
    tooltip: params.initialTooltip,
    width: 240,
    selector: (['auto', 'aggressive', 'balanced'] as const).map((value) => ({
      html:
        value === 'auto'
          ? '智能动态（推荐）'
          : value === 'aggressive'
            ? '强力预缓'
            : '标准省流',
      value,
      default: params.initialStrategy === value,
    })),
    onSelect(item) {
      const next = item?.value;
      if (next !== 'auto' && next !== 'aggressive' && next !== 'balanced') {
        return params.getLastTooltip();
      }
      const updated = params.onSelectStrategy(next);
      if (params.art.notice) {
        params.art.notice.show = `缓冲模式已切换为${params.getStrategyLabel(next)}（目标 ${updated.maxBufferLength}s，上限 ${updated.maxMaxBufferLength}s）`;
      }
      return updated.tooltip;
    },
  });
}

/** 更新 Artplayer 设置项右侧的缓冲状态提示文案 */
export function updateDynamicBufferSettingTooltip(
  art: DynamicBufferArtLike,
  tooltip: string,
): void {
  const setting = art.setting;
  if (!setting) return;
  try {
    const existing = setting.find?.(BUFFER_SETTING_NAME);
    if (existing) {
      existing.tooltip = tooltip;
      return;
    }
    setting.update?.({
      name: BUFFER_SETTING_NAME,
      tooltip,
    });
  } catch {
    /* 播放器正在销毁或模拟桩无此方法时忽略 */
  }
}

/** 绑定 `<video>`、网络变化、页面可见性与 Artplayer 生命周期事件，返回统一解绑函数 */
export function bindDynamicBufferMediaListeners(deps: {
  art: DynamicBufferArtLike;
  video: HTMLVideoElement | null | undefined;
  connection: {
    addEventListener?: (type: 'change', listener: () => void) => void;
    removeEventListener?: (type: 'change', listener: () => void) => void;
  } | null;
  onPlaying: () => void;
  onPlay: () => void;
  onProgress: () => void;
  onCanPlay: () => void;
  onPause: () => void;
  onRateChange: () => void;
  onSeeking: () => void;
  onWaiting: () => void;
  onTimeUpdate: () => void;
  onPageHide: () => void;
  onVisibilityChange: () => void;
  onConnectionChange: () => void;
  onArtRestart: () => void;
  onDispose: () => void;
  attachExistingHls: (hls: DynamicBufferHlsLike) => void;
}): () => void {
  const { art, video, connection } = deps;

  video?.addEventListener('playing', deps.onPlaying);
  video?.addEventListener('play', deps.onPlay);
  video?.addEventListener('progress', deps.onProgress);
  video?.addEventListener('canplay', deps.onCanPlay);
  video?.addEventListener('pause', deps.onPause);
  video?.addEventListener('ratechange', deps.onRateChange);
  video?.addEventListener('seeking', deps.onSeeking);
  video?.addEventListener('waiting', deps.onWaiting);
  video?.addEventListener('timeupdate', deps.onTimeUpdate);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', deps.onPageHide);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', deps.onVisibilityChange);
  }
  connection?.addEventListener?.('change', deps.onConnectionChange);
  art.on?.('restart', deps.onArtRestart);
  art.on?.('destroy', deps.onDispose);

  // 若创建播放器时 video.hls 已经挂载，立即接管
  const existingHls = (
    video as (HTMLVideoElement & { hls?: DynamicBufferHlsLike | null }) | null
  )?.hls;
  if (existingHls) {
    deps.attachExistingHls(existingHls);
  }

  return () => {
    video?.removeEventListener('playing', deps.onPlaying);
    video?.removeEventListener('play', deps.onPlay);
    video?.removeEventListener('progress', deps.onProgress);
    video?.removeEventListener('canplay', deps.onCanPlay);
    video?.removeEventListener('pause', deps.onPause);
    video?.removeEventListener('ratechange', deps.onRateChange);
    video?.removeEventListener('seeking', deps.onSeeking);
    video?.removeEventListener('waiting', deps.onWaiting);
    video?.removeEventListener('timeupdate', deps.onTimeUpdate);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', deps.onPageHide);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', deps.onVisibilityChange);
    }
    connection?.removeEventListener?.('change', deps.onConnectionChange);
    art.off?.('restart', deps.onArtRestart);
    art.off?.('destroy', deps.onDispose);
  };
}
