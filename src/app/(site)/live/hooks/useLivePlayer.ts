import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { ensureVideoSource } from '@/lib/hls-playback';
import { type HlsKeyLoadErrorCounters, m3u8Loader } from '@/lib/live-hls';
import {
  loadArtplayerModule,
  loadHlsModule,
} from '@/lib/media/player-cdn-loader';
import { mediaFallback } from '@/lib/media-fallback';

import { setupArtplayerGlobals } from '@/app/play/utils/artplayerConfig';

import type { LiveChannel, LiveSource } from './useLiveSources';

interface DestroyableFlv {
  unload?: () => void;
  destroy: () => void;
}

type LiveVideoElement = HTMLVideoElement & {
  flv?: DestroyableFlv | null;
};

interface ArtPlayerLike {
  video?: LiveVideoElement;
  volume: number;
  fullscreen: boolean;
  notice: { show: string };
  toggle: () => void;
  on: (event: string, cb: (...args: unknown[]) => void) => void;
  off: (event: string) => void;
  destroy: () => void;
}

// 扩展 HTMLVideoElement 类型以支持 hls 属性（保持与原直播页及全仓库测试兼容）
declare global {
  interface HTMLVideoElement {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 兼容仓库内其他模块对 video.hls 的扩展声明
    hls?: any;
  }
}

export interface UseLivePlayerOptions {
  videoUrl: string;
  currentChannel: LiveChannel | null;
  channels: LiveChannel[];
  currentSourceRef: MutableRefObject<LiveSource | null>;
  loading: boolean;
  setError: (error: string | null) => void;
  setIsVideoLoading: (loading: boolean) => void;
}

/**
 * 直播页播放器生命周期管理：
 * - Artplayer 与 hls.js 动态按需加载与初始化（含防竞态）
 * - HLS/FLV/Artplayer 实例清理（切源/切频道/卸载/beforeunload）
 * - 重复点击异常频道重试与全局快捷键（音量/播放暂停/全屏）
 */
export function useLivePlayer({
  videoUrl,
  currentChannel,
  channels,
  currentSourceRef,
  loading,
  setError,
  setIsVideoLoading,
}: UseLivePlayerOptions) {
  const [unsupportedType, setUnsupportedType] = useState<string | null>(null);
  const [playbackAttempt, setPlaybackAttempt] = useState(0);

  const artPlayerRef = useRef<ArtPlayerLike | null>(null);
  const artRef = useRef<HTMLDivElement>(null);

  // 每次渲染新建 keyLoadError 计数容器，保留原实现的闭包隔离语义（详见 @/lib/live-hls）
  const hlsErrorCounters: HlsKeyLoadErrorCounters = {
    keyLoadErrorCount: 0,
    lastErrorTime: 0,
  };

  const resetErrorCounters = () => {
    hlsErrorCounters.keyLoadErrorCount = 0;
    hlsErrorCounters.lastErrorTime = 0;
  };

  // 清理播放器资源的统一函数
  const cleanupPlayer = useCallback(() => {
    setUnsupportedType(null);

    if (artPlayerRef.current) {
      try {
        const video = artPlayerRef.current.video;
        if (video) {
          video.pause();
          video.src = '';
          video.load();
        }

        // 销毁 HLS 实例
        if (video && video.hls) {
          video.hls.destroy();
          video.hls = null;
        }

        // 销毁 FLV 实例 - 增强清理逻辑
        if (video && video.flv) {
          try {
            if (video.flv.unload) {
              video.flv.unload();
            }
            video.flv.destroy();
            video.flv = null;
          } catch (flvError) {
            console.warn('FLV实例销毁时出错:', flvError);
            video.flv = null;
          }
        }

        // 移除所有事件监听器
        artPlayerRef.current.off('ready');
        artPlayerRef.current.off('loadstart');
        artPlayerRef.current.off('loadeddata');
        artPlayerRef.current.off('canplay');
        artPlayerRef.current.off('waiting');
        artPlayerRef.current.off('error');

        // 销毁 ArtPlayer 实例
        artPlayerRef.current.destroy();
        artPlayerRef.current = null;
      } catch (err) {
        console.warn('清理播放器资源时出错:', err);
        artPlayerRef.current = null;
      }
    }
  }, []);

  // 重复点击当前频道时，若播放器缺失或处于错误/不支持状态则触发重建
  const retryIfFailed = useCallback(() => {
    const player = artPlayerRef.current;
    if (!player || player.video?.error || unsupportedType) {
      setPlaybackAttempt((attempt) => attempt + 1);
    }
  }, [unsupportedType]);

  // 播放器初始化
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const candidates = [
      currentChannel,
      ...channels.filter(
        (channel) =>
          channel.name === currentChannel?.name && channel.url !== videoUrl,
      ),
    ];
    async function* alternatives() {
      const used = new Set<string>();
      for (const channel of candidates) {
        if (!channel || used.has(channel.url)) continue;
        used.add(channel.url);
        if (channel !== currentChannel) yield channel.url;
        try {
          yield* mediaFallback(
            {
              url: channel.url,
              source: currentSourceRef.current?.key ?? '',
              id: channel.id,
              episode: 0,
              vod: false,
            },
            controller.signal,
          );
        } catch {
          if (!active) return;
        }
      }
    }
    const remaining = alternatives();
    const initPlayer = async (targetUrl: string) => {
      if (!videoUrl || !artRef.current || !currentChannel) {
        return;
      }

      if (artPlayerRef.current) {
        cleanupPlayer();
      }

      setUnsupportedType(null);

      const generation = ++attempt;
      let failed = false;
      const fail = () => {
        if (!active || failed || generation !== attempt) return;
        failed = true;
        clearTimeout(timer);
        void remaining.next().then((next) => {
          if (!active || generation !== attempt) return;
          if (next.done) {
            setIsVideoLoading(false);
            setUnsupportedType('channel-unavailable');
            return;
          }
          void initPlayer(next.value);
        });
      };

      try {
        // 优先走国内优化 CDN（带 SRI 与本地分包回退），避免竞态条件
        const [Artplayer, Hls, hlsRuntime] = await Promise.all([
          loadArtplayerModule(),
          loadHlsModule(),
          import('@/app/play/utils/hlsConfig'),
        ]);
        if (!active) return;

        setupArtplayerGlobals(Artplayer);

        const player = new Artplayer({
          container: artRef.current,
          url: targetUrl,
          // 代理 URL 没有扩展名。显式指定 type，使无后缀频道也按 HLS 能力选择播放方式。
          ...({
            type: /\.(mp4|ts|flv)(?:$|[?#])/i.test(videoUrl) ? 'mp4' : 'm3u8',
          } as Record<string, string>),
          poster: currentChannel.logo,
          volume: 0.7,
          muted: false,
          autoplay: true,
          pip: true,
          screenshot: false,
          setting: false,
          loop: false,
          fullscreen: true,
          fullscreenWeb: true,
          mutex: true,
          playsInline: true,
          theme: '#22c55e',
          lang: 'zh-cn',
          customType: {
            m3u8: (video: HTMLVideoElement, url: string) => {
              // Artplayer 会延后调用 customType，频道切换后跳过旧实例。
              if (!active || artPlayerRef.current?.video !== video) return;
              const supported = m3u8Loader(video, url, Hls, hlsRuntime, {
                // 与原实现一致：每次 load 时实时读取当前直播源 key
                getSourceKey: () => currentSourceRef.current?.key || '',
                errorCounters: hlsErrorCounters,
                callbacks: {
                  onFailure: fail,
                  onUnsupportedType: (type) =>
                    type === 'hls-unsupported'
                      ? setUnsupportedType(type)
                      : fail(),
                  onVideoLoadingChange: setIsVideoLoading,
                },
              });
              if (supported) ensureVideoSource(video, url);
            },
          },
        }) as unknown as ArtPlayerLike;

        artPlayerRef.current = player;
        timer = setTimeout(fail, 15000);
        player.video?.addEventListener('playing', () => {
          if (active && generation === attempt) clearTimeout(timer);
        });
        player.video?.addEventListener('error', fail, { once: true });

        // 监听播放器事件
        player.on('ready', () => {
          setError(null);
          setIsVideoLoading(false);
        });

        player.on('loadstart', () => {
          setIsVideoLoading(true);
        });

        player.on('loadeddata', () => {
          setIsVideoLoading(false);
        });

        player.on('canplay', () => {
          setIsVideoLoading(false);
        });

        player.on('waiting', () => {
          setIsVideoLoading(true);
        });

        player.on('error', (err: unknown) => {
          console.error('播放器错误:', err);
          fail();
        });
      } catch (err) {
        console.error('创建播放器失败:', err);
        fail();
      }
    };

    void initPlayer(videoUrl);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 保持原有初始化触发条件，避免引用变化导致播放器重复重建
  }, [videoUrl, currentChannel, loading, playbackAttempt]);

  // 组件卸载与页面关闭时清理播放器资源
  useEffect(() => {
    const handleBeforeUnload = () => {
      cleanupPlayer();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      cleanupPlayer();
    };
  }, [cleanupPlayer]);

  // 全局快捷键处理（↑↓ 音量、空格播放暂停、F 全屏）
  useEffect(() => {
    const handleKeyboardShortcuts = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') {
        return;
      }

      const player = artPlayerRef.current;
      if (!player) return;

      if (e.key === 'ArrowUp' && player.volume < 1) {
        player.volume = Math.round((player.volume + 0.1) * 10) / 10;
        player.notice.show = `音量: ${Math.round(player.volume * 100)}`;
        e.preventDefault();
      } else if (e.key === 'ArrowDown' && player.volume > 0) {
        player.volume = Math.round((player.volume - 0.1) * 10) / 10;
        player.notice.show = `音量: ${Math.round(player.volume * 100)}`;
        e.preventDefault();
      } else if (e.key === ' ') {
        player.toggle();
        e.preventDefault();
      } else if (e.key === 'f' || e.key === 'F') {
        player.fullscreen = !player.fullscreen;
        e.preventDefault();
      }
    };

    document.addEventListener('keydown', handleKeyboardShortcuts);
    return () => {
      document.removeEventListener('keydown', handleKeyboardShortcuts);
    };
  }, []);

  return {
    artRef,
    artPlayerRef,
    unsupportedType,
    setUnsupportedType,
    cleanupPlayer,
    retryIfFailed,
    resetErrorCounters,
  };
}
