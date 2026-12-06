'use client';

import {
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface VideoItem {
  id: string;
  url: string;
  timestamp: number;
}

interface Category {
  id: string;
  name: string;
  apiUrl: string;
}

// 栏目配置（api.yujn.cn 随机视频源，由前端直接发 HEAD/GET 请求并追踪重定向获取最终视频直链）
const CATEGORIES: Category[] = [
  {
    id: 'featured',
    name: '精选',
    apiUrl: 'https://api.yujn.cn/api/zzxjj.php?type=video',
  },
  {
    id: 'selfie',
    name: '自拍',
    apiUrl: 'https://api.yujn.cn/api/duilian.php?type=video',
  },
  {
    id: 'recommend',
    name: '推荐',
    apiUrl: 'https://api.yujn.cn/api/xjj.php?type=video',
  },
  {
    id: 'female',
    name: '女大',
    apiUrl: 'https://api.yujn.cn/api/nvda.php?type=video',
  },
  {
    id: 'suspenders',
    name: '吊带',
    apiUrl: 'https://api.yujn.cn/api/diaodai.php?type=video',
  },
  {
    id: 'pure',
    name: '清纯',
    apiUrl: 'https://api.yujn.cn/api/qingchun.php?type=video',
  },
  {
    id: 'schoolgirl',
    name: '女高',
    apiUrl: 'https://api.yujn.cn/api/nvgao.php?type=video',
  },
  {
    id: 'sweet',
    name: '甜妹',
    apiUrl: 'https://api.yujn.cn/api/tianmei.php?type=video',
  },
  {
    id: 'jade',
    name: '玉足',
    apiUrl: 'https://api.yujn.cn/api/jpmt.php?type=video',
  },
  {
    id: 'black',
    name: '黑丝',
    apiUrl: 'https://api.yujn.cn/api/heisis.php?type=video',
  },
  {
    id: 'white',
    name: '白丝',
    apiUrl: 'https://api.yujn.cn/api/baisis.php?type=video',
  },
  {
    id: 'cosplay',
    name: 'cosplay',
    apiUrl: 'https://api.yujn.cn/api/manzhan.php?type=video',
  },
];

const FETCH_TIMEOUT_MS = 10_000;
const MAX_FETCH_ATTEMPTS = 3;
const INVALID_URL_KEYWORDS = [
  '404',
  'error',
  'notfound',
  'not-found',
  'undefined',
];

function buildRandomizedApiUrl(baseApiUrl: string): string {
  const url = new URL(baseApiUrl);
  url.searchParams.set('t', String(Date.now()));
  url.searchParams.set('r', Math.random().toString(36).slice(2, 10));
  return url.toString();
}

function isLikelyValidVideoUrl(videoUrl: string, requestUrl: string): boolean {
  if (!videoUrl || !videoUrl.startsWith('http') || videoUrl === requestUrl) {
    return false;
  }
  const lower = videoUrl.toLowerCase();
  return !INVALID_URL_KEYWORDS.some((kw) => lower.includes(kw));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveDirectVideoUrl(baseApiUrl: string): Promise<string> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
    const requestUrl = buildRandomizedApiUrl(baseApiUrl);
    try {
      let response: Response | null = null;
      try {
        response = await fetchWithTimeout(requestUrl, {
          method: 'HEAD',
          redirect: 'follow',
          cache: 'no-store',
        });
      } catch (headErr) {
        if (headErr instanceof DOMException && headErr.name === 'AbortError') {
          throw headErr;
        }
        // HEAD 失败（如跨域预检或上游不支持 HEAD）时回退到带 Range 的 GET
        response = null;
      }

      if (
        !response ||
        (!response.ok && response.status !== 206) ||
        !isLikelyValidVideoUrl(response.url, requestUrl)
      ) {
        response = await fetchWithTimeout(requestUrl, {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store',
          headers: { Range: 'bytes=0-1023' },
        });
        await response.body?.cancel().catch(() => undefined);
      }

      if (
        (response.ok || response.status === 206) &&
        isLikelyValidVideoUrl(response.url, requestUrl)
      ) {
        return response.url;
      }

      lastError = new Error(
        response.ok ? '无法解析有效视频直链' : `HTTP ${response.status}`,
      );
    } catch (err) {
      lastError = err;
      // 浏览器因上游未配置 CORS 拦截 fetch（TypeError）时，直接交给 <video> 跟随 302 重定向
      if (err instanceof TypeError) {
        return requestUrl;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('获取视频失败');
}

// 当前视频之后至少缓冲的数量，不足时自动预取下一条
const PRELOAD_AHEAD = 2;
// 切换节流间隔，防止滚轮/滑动连跳
const NAV_THROTTLE_MS = 400;
// 倍速选项
const RATE_OPTIONS = [2, 1.5, 1.25, 1, 0.75, 0.5];

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

/**
 * 短视频页（参考爱奇艺短视频频道）：
 * 剧场模式布局 + 顶部栏目 Tab + 居中竖屏视频（两侧模糊预览可点击切换）
 * + 右侧操作栏 + 底部爱奇艺式控制条（进度条/连播/倍速/音量/全屏）。
 */
export default function ShortVideoPage() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState(CATEGORIES[0].id);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [rate, setRate] = useState(1);
  const [rateMenuOpen, setRateMenuOpen] = useState(false);
  const [progress, setProgress] = useState({
    time: 0,
    duration: 0,
    buffered: 0,
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadingFirst, setLoadingFirst] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHint, setShowHint] = useState(true);

  const stageRef = useRef<HTMLDivElement>(null);
  const centerVideoRef = useRef<HTMLVideoElement | null>(null);
  const progressTrackRef = useRef<HTMLDivElement>(null);
  const touchStartY = useRef(0);
  const lastNavTime = useRef(0);
  const isFetchingRef = useRef(false);
  const seekingRef = useRef(false);
  const pendingAdvanceRef = useRef(false);
  const selectedCategoryRef = useRef(selectedCategory);
  const autoAdvanceRef = useRef(autoAdvance);
  const videosRef = useRef<VideoItem[]>([]);
  const currentIndexRef = useRef(0);

  const currentVideo = videos[currentIndex];
  const prevVideo = currentIndex > 0 ? videos[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex + 1 < videos.length ? videos[currentIndex + 1] : undefined;

  // 禁用页面滚动：滑动切换视频时整页（含顶部分类栏）保持固定，不被手势拖动
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  useEffect(() => {
    videosRef.current = videos;
  }, [videos]);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
  }, [autoAdvance]);

  // 提示 3.5 秒后自动隐藏
  useEffect(() => {
    const timer = setTimeout(() => setShowHint(false), 3500);
    return () => clearTimeout(timer);
  }, []);

  // 单次拉取：前端直接发 HEAD/GET 请求并追踪重定向获取最终视频直链
  const fetchVideoItem = useCallback(
    async (categoryId: string): Promise<VideoItem | null> => {
      const category = CATEGORIES.find((c) => c.id === categoryId);
      if (!category) return null;
      try {
        const videoUrl = await resolveDirectVideoUrl(category.apiUrl);
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          url: videoUrl,
          timestamp: Date.now(),
        };
      } catch (err) {
        console.error('获取短视频失败:', err);
        return null;
      }
    },
    [],
  );

  // 追加式拉取：栏目切换后到达的过期结果直接丢弃
  const fetchMore = useCallback(async (): Promise<VideoItem | null> => {
    const categoryId = selectedCategoryRef.current;
    if (isFetchingRef.current) return null;
    isFetchingRef.current = true;
    try {
      const item = await fetchVideoItem(categoryId);
      if (!item) {
        if (videosRef.current.length === 0) {
          setError('获取视频失败，请稍后重试');
          setLoadingFirst(false);
        }
        return null;
      }
      if (categoryId !== selectedCategoryRef.current) return null;
      setError(null);
      setVideos((prev) => [...prev, item]);
      // 连播/跳过时若已到列表末尾，取回新视频后自动跳过去
      if (
        pendingAdvanceRef.current &&
        currentIndexRef.current === videosRef.current.length - 1
      ) {
        pendingAdvanceRef.current = false;
        setCurrentIndex(videosRef.current.length);
      }
      return item;
    } finally {
      isFetchingRef.current = false;
    }
  }, [fetchVideoItem]);

  // 初始化 / 栏目切换：清空列表重新拉取
  useEffect(() => {
    selectedCategoryRef.current = selectedCategory;
    pendingAdvanceRef.current = false;
    isFetchingRef.current = false;
    setVideos([]);
    setCurrentIndex(0);
    setProgress({ time: 0, duration: 0, buffered: 0 });
    setError(null);
    setLoadingFirst(true);
    fetchMore();
  }, [selectedCategory, fetchMore]);

  useEffect(() => {
    if (videos.length > 0) setLoadingFirst(false);
  }, [videos.length]);

  // 缓冲不足时预取
  useEffect(() => {
    if (videos.length === 0) return;
    if (videos.length - currentIndex - 1 >= PRELOAD_AHEAD) return;
    fetchMore();
  }, [videos.length, currentIndex, fetchMore]);

  const navigate = useCallback((direction: 1 | -1) => {
    const now = Date.now();
    if (now - lastNavTime.current < NAV_THROTTLE_MS) return;
    const next = currentIndexRef.current + direction;
    if (next < 0 || next >= videosRef.current.length) return;
    lastNavTime.current = now;
    centerVideoRef.current?.pause();
    setProgress({ time: 0, duration: 0, buffered: 0 });
    setCurrentIndex(next);
  }, []);

  const goToNext = useCallback(() => navigate(1), [navigate]);
  const goToPrev = useCallback(() => navigate(-1), [navigate]);

  // 「换一个」：有缓冲直接切，没有就先补一条再跳
  const skipToNext = useCallback(() => {
    if (currentIndexRef.current + 1 < videosRef.current.length) {
      goToNext();
      return;
    }
    pendingAdvanceRef.current = true;
    fetchMore();
  }, [goToNext, fetchMore]);

  // 同步进度条（timeupdate 与拖动进度条时调用；播放中由 rAF 持续刷新）
  const syncProgress = useCallback(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    const buffered = video.buffered.length
      ? video.buffered.end(video.buffered.length - 1)
      : 0;
    setProgress({
      time: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      buffered,
    });
  }, []);

  // 切换后：按倍速自动播放新视频，并把两侧预览归位静音
  useEffect(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    const request = video.play();
    if (request) request.catch(() => setPlaying(false));
    stageRef.current?.querySelectorAll('video').forEach((el) => {
      if (el !== video) {
        el.pause();
        el.currentTime = 0;
      }
    });
    // rate 变化时也走该副作用同步播放速率
  }, [currentIndex, videos, rate]);

  // 播放期间用 rAF 平滑刷新进度条
  useEffect(() => {
    if (!playing) return;
    let rafId = requestAnimationFrame(function tick() {
      syncProgress();
      rafId = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(rafId);
  }, [playing, syncProgress]);

  const togglePlay = useCallback(() => {
    const video = centerVideoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {
        /* 自动播放被拦截时忽略 */
      });
    } else {
      video.pause();
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await stageRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* 忽略全屏失败 */
    }
  }, []);

  useEffect(() => {
    const handleChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleChange);
    };
  }, []);

  // 播完：连播开启则切下一条（无缓冲先补），关闭则循环当前
  const handleEnded = useCallback(() => {
    if (!autoAdvanceRef.current) {
      const video = centerVideoRef.current;
      if (video) {
        video.currentTime = 0;
        video.play().catch(() => {
          /* 自动播放被拦截时忽略 */
        });
      }
      return;
    }
    skipToNext();
  }, [skipToNext]);

  // 加载失败：静默跳过失效视频
  const handleVideoError = useCallback(() => {
    skipToNext();
  }, [skipToNext]);

  // 进度条拖动（pointer capture 支持按住拖拽）
  const seekToClientX = useCallback(
    (clientX: number) => {
      const track = progressTrackRef.current;
      const video = centerVideoRef.current;
      if (!track || !video || !video.duration) return;
      const rect = track.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (clientX - rect.left) / rect.width),
      );
      video.currentTime = ratio * video.duration;
      syncProgress();
    },
    [syncProgress],
  );

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 20 && Math.abs(e.deltaX) < 20) return;
      e.preventDefault();
      if (e.deltaY > 0 || e.deltaX > 0) goToNext();
      else goToPrev();
    },
    [goToNext, goToPrev],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => stage.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const diff = touchStartY.current - e.changedTouches[0].clientY;
      if (Math.abs(diff) < 48) return;
      if (diff > 0) goToNext();
      else goToPrev();
    },
    [goToNext, goToPrev],
  );

  // 键盘：↑↓ 切换、←→ 快进快退、空格暂停、M 静音、F 全屏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement) {
        const tag = e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      }
      const video = centerVideoRef.current;
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          goToNext();
          break;
        case 'ArrowUp':
          e.preventDefault();
          goToPrev();
          break;
        case 'ArrowLeft':
          if (video) video.currentTime = Math.max(0, video.currentTime - 5);
          break;
        case 'ArrowRight':
          if (video)
            video.currentTime = Math.min(
              video.duration || 0,
              video.currentTime + 5,
            );
          break;
        case ' ':
          e.preventDefault();
          togglePlay();
          break;
        case 'm':
        case 'M':
          setMuted((prev) => !prev);
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToNext, goToPrev, togglePlay, toggleFullscreen]);

  // 卸载时暂停所有视频，释放占用
  useEffect(() => {
    const stage = stageRef.current;
    return () => {
      stage?.querySelectorAll('video').forEach((el) => el.pause());
    };
  }, []);

  const timePercent = progress.duration
    ? (progress.time / progress.duration) * 100
    : 0;
  const bufferedPercent = progress.duration
    ? Math.min(100, (progress.buffered / progress.duration) * 100)
    : 0;

  const railBottomClass = isFullscreen
    ? 'bottom-28'
    : 'bottom-[calc(12rem+env(safe-area-inset-bottom))] md:bottom-28';
  const barBottomClass = isFullscreen
    ? 'bottom-0'
    : 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0';

  return (
    <div className='flex h-[calc(100dvh-env(safe-area-inset-top))] flex-col bg-[#0d0e12] text-white md:h-full'>
      {/* 顶部栏目 Tab：爱奇艺式横向排布，激活项白字加粗 + 绿色下划线 */}
      <div className='scrollbar-hide flex h-11 shrink-0 items-center gap-1 overflow-x-auto px-3 md:h-12 md:gap-2 md:px-6'>
        {CATEGORIES.map((category) => {
          const isActive = selectedCategory === category.id;
          return (
            <button
              key={category.id}
              onClick={() => setSelectedCategory(category.id)}
              className={`relative shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors md:text-[15px] ${
                isActive
                  ? 'font-semibold text-white'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              {category.name}
              {isActive && (
                <span className='absolute inset-x-3 bottom-0.5 h-0.5 rounded-full bg-[#57e07a]' />
              )}
            </button>
          );
        })}
      </div>

      {/* 舞台：全屏根节点（含控制条），两侧为前后视频的模糊预览 */}
      <div
        ref={stageRef}
        className='relative min-h-0 flex-1 touch-none overflow-hidden bg-black'
        onTouchStart={(e) => {
          touchStartY.current = e.touches[0].clientY;
        }}
        onTouchEnd={handleTouchEnd}
      >
        {/* 左右模糊预览（桌面端），点击切换 */}
        {prevVideo && (
          <div
            className='group absolute inset-y-0 left-0 z-0 hidden w-[30%] cursor-pointer overflow-hidden md:block'
            onClick={goToPrev}
            title='上一个（↑）'
          >
            <video
              src={prevVideo.url}
              muted
              playsInline
              preload='auto'
              className='pointer-events-none h-full w-full scale-110 object-cover brightness-[.4] blur-2xl'
            />
          </div>
        )}
        {nextVideo && (
          <div
            className='absolute inset-y-0 right-0 z-0 hidden w-[30%] cursor-pointer overflow-hidden md:block'
            onClick={goToNext}
            title='下一个（↓）'
          >
            <video
              src={nextVideo.url}
              muted
              playsInline
              preload='auto'
              className='pointer-events-none h-full w-full scale-110 object-cover brightness-[.4] blur-2xl'
            />
          </div>
        )}

        {/* 中央视频：移动端在「tab 栏～底部控制条」的可见区域内居中；播放中控制条收起后进一步下探扩大播放面积 */}
        <div
          className={`pointer-events-none absolute inset-0 z-[1] flex items-center justify-center ${
            isFullscreen
              ? ''
              : playing
                ? 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0'
                : 'pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-0'
          }`}
        >
          {currentVideo && (
            <video
              key={currentVideo.id}
              ref={(el) => {
                centerVideoRef.current = el;
              }}
              src={currentVideo.url}
              className='sv-center pointer-events-auto h-full w-auto max-w-full cursor-pointer object-contain md:max-w-[56%]'
              playsInline
              muted={muted}
              autoPlay
              controls={false}
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={syncProgress}
              onLoadedMetadata={syncProgress}
              onEnded={handleEnded}
              onError={handleVideoError}
              preload='auto'
            />
          )}

          {/* 首次加载 */}
          {loadingFirst && !currentVideo && !error && (
            <div className='absolute inset-0 flex flex-col items-center justify-center gap-4'>
              <span className='h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#57e07a]' />
              <p className='text-sm text-white/60'>正在加载短视频...</p>
            </div>
          )}

          {/* 错误卡片 */}
          {error && (
            <div className='pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-black/70 px-6'>
              <div className='w-full max-w-sm space-y-4 rounded-2xl border border-white/15 bg-[#1c1e24]/90 p-6 text-center'>
                <p className='text-sm leading-relaxed text-white/90'>{error}</p>
                <button
                  onClick={() => {
                    setError(null);
                    setLoadingFirst(true);
                    fetchMore();
                  }}
                  className='w-full rounded-lg bg-[#2bbf5e] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#25a852]'
                >
                  重试
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 右侧操作栏 */}
        {currentVideo && (
          <div
            className={`absolute right-2.5 z-10 flex flex-col items-center gap-5 md:right-5 ${railBottomClass}`}
          >
            <button
              onClick={skipToNext}
              className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
              title='换一个（↓）'
            >
              <RefreshCw className='h-[22px] w-[22px]' />
              <span className='text-[11px]'>换一个</span>
            </button>
            <button
              onClick={toggleFullscreen}
              className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
              title={isFullscreen ? '退出全屏（F）' : '全屏（F）'}
            >
              {isFullscreen ? (
                <Minimize className='h-[22px] w-[22px]' />
              ) : (
                <Maximize className='h-[22px] w-[22px]' />
              )}
              <span className='text-[11px]'>
                {isFullscreen ? '退出全屏' : '全屏'}
              </span>
            </button>
            <button
              onClick={() => setMuted((prev) => !prev)}
              className='flex flex-col items-center gap-1 text-white/80 transition-colors hover:text-white'
              title={muted ? '开启声音（M）' : '静音（M）'}
            >
              {muted ? (
                <VolumeX className='h-[22px] w-[22px]' />
              ) : (
                <Volume2 className='h-[22px] w-[22px]' />
              )}
              <span className='text-[11px]'>静音</span>
            </button>
          </div>
        )}

        {/* 操作提示（自动隐藏） */}
        <div
          className={`absolute right-4 top-3 z-10 hidden transition-opacity duration-500 md:block ${
            showHint && !error ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className='rounded-lg bg-black/50 px-3 py-2 text-xs text-white/60 backdrop-blur'>
            滚轮或 ↑↓ 切换 · 空格暂停/播放 · F 全屏
          </div>
        </div>

        {/* 底部控制条（爱奇艺式）：播放中只保留最底部进度条以扩大播放面积，暂停时展开完整控件 */}
        <div className={`absolute inset-x-0 z-10 ${barBottomClass}`}>
          {/* 进度条（常驻） */}
          <div
            className={`px-3 md:px-4 ${
              playing
                ? 'py-1'
                : 'bg-gradient-to-t from-black/85 via-black/55 to-transparent pt-6'
            }`}
          >
            <div
              ref={progressTrackRef}
              className='group relative flex h-4 cursor-pointer items-center'
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                seekingRef.current = true;
                seekToClientX(e.clientX);
              }}
              onPointerMove={(e) => {
                if (seekingRef.current) seekToClientX(e.clientX);
              }}
              onPointerUp={() => {
                seekingRef.current = false;
              }}
              onPointerCancel={() => {
                seekingRef.current = false;
              }}
            >
              <div className='relative h-[3px] w-full rounded-full bg-white/20 transition-all duration-150 group-hover:h-[5px]'>
                <div
                  className='absolute inset-y-0 left-0 rounded-full bg-white/35'
                  style={{ width: `${bufferedPercent}%` }}
                />
                <div
                  className='absolute inset-y-0 left-0 rounded-full bg-[#57e07a]'
                  style={{ width: `${timePercent}%` }}
                />
                <div
                  className='absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#57e07a] opacity-0 shadow transition-opacity group-hover:opacity-100'
                  style={{ left: `${timePercent}%` }}
                />
              </div>
            </div>
          </div>

          {/* 控件行：暂停时才显示 */}
          {!playing && (
            <div className='flex h-11 items-center gap-3 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3 pb-1.5 md:h-12 md:gap-4 md:px-4'>
              <button
                onClick={togglePlay}
                className='text-white transition-colors hover:text-white/80'
                title={playing ? '暂停（空格）' : '播放（空格）'}
              >
                {playing ? (
                  <Pause className='h-5 w-5 fill-white' />
                ) : (
                  <Play className='h-5 w-5 fill-white' />
                )}
              </button>
              <span className='text-xs tabular-nums text-white/80'>
                {formatTime(progress.time)} / {formatTime(progress.duration)}
              </span>
              <div className='flex-1' />
              {/* 连播开关 */}
              <button
                onClick={() => setAutoAdvance((prev) => !prev)}
                className='flex items-center gap-1.5 text-xs text-white/80 transition-colors hover:text-white'
                title='播完自动下一个'
              >
                <span
                  className={`relative h-4 w-7 rounded-full transition-colors ${
                    autoAdvance ? 'bg-[#2bbf5e]' : 'bg-white/25'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${
                      autoAdvance ? 'left-3.5' : 'left-0.5'
                    }`}
                  />
                </span>
                连播
              </button>
              {/* 倍速 */}
              <div className='relative'>
                <button
                  onClick={() => setRateMenuOpen((prev) => !prev)}
                  className='text-xs text-white/80 transition-colors hover:text-white'
                  title='倍速'
                >
                  {rate === 1 ? '倍速' : `${rate}x`}
                </button>
                {rateMenuOpen && (
                  <>
                    <div
                      className='fixed inset-0 z-10'
                      onClick={() => setRateMenuOpen(false)}
                    />
                    <div className='absolute bottom-7 right-0 z-20 flex flex-col rounded-lg bg-[#1c1e24]/95 py-1.5 shadow-xl backdrop-blur'>
                      {RATE_OPTIONS.map((option) => (
                        <button
                          key={option}
                          onClick={() => {
                            setRate(option);
                            setRateMenuOpen(false);
                          }}
                          className={`px-4 py-1.5 text-xs transition-colors ${
                            option === rate
                              ? 'text-[#57e07a]'
                              : 'text-white/80 hover:text-white'
                          }`}
                        >
                          {option === 1 ? '1.0x' : `${option}x`}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {/* 静音 */}
              <button
                onClick={() => setMuted((prev) => !prev)}
                className='text-white transition-colors hover:text-white/80'
                title={muted ? '开启声音（M）' : '静音（M）'}
              >
                {muted ? (
                  <VolumeX className='h-5 w-5' />
                ) : (
                  <Volume2 className='h-5 w-5' />
                )}
              </button>
              {/* 全屏 */}
              <button
                onClick={toggleFullscreen}
                className='text-white transition-colors hover:text-white/80'
                title={isFullscreen ? '退出全屏（F）' : '全屏（F）'}
              >
                {isFullscreen ? (
                  <Minimize className='h-5 w-5' />
                ) : (
                  <Maximize className='h-5 w-5' />
                )}
              </button>
            </div>
          )}
        </div>

        {/* 移动端滑动提示 */}
        <div
          className={`absolute inset-x-0 top-4 z-10 flex justify-center transition-opacity duration-500 md:hidden ${
            showHint && !error ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className='rounded-full bg-black/50 px-4 py-2 text-xs text-white/70 backdrop-blur'>
            上下滑动切换视频
          </div>
        </div>
      </div>

      <style jsx global>{`
        html,
        body {
          overscroll-behavior: none;
        }
        .scrollbar-hide {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        .scrollbar-hide::-webkit-scrollbar {
          display: none;
        }
        @keyframes svFade {
          from {
            opacity: 0.35;
          }
          to {
            opacity: 1;
          }
        }
        .sv-center {
          animation: svFade 0.28s ease;
        }
      `}</style>
    </div>
  );
}
