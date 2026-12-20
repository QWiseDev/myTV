'use client';

import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  MessageSquare,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  clampDanmakuTimeOffset,
  type DanmakuAnime,
  type DanmakuEpisode,
  type DanmakuFilters,
  DEFAULT_DANMAKU_FILTERS,
  fetchSharedDanmakuSelection,
  type ManualDanmakuSelection,
  readDanmakuFilters,
  readDanmakuSelection,
  readDanmakuTimeOffset,
  saveDanmakuFilters,
  saveDanmakuSelection,
  saveDanmakuTimeOffset,
  syncSharedDanmakuSelection,
} from '@/lib/danmaku';

import {
  DANMAKU_CONFIG_UPDATED_EVENT,
  getDanmakuVisibilityHint,
  resetDanmakuConfigInStorage,
} from '@/app/play/utils/danmakuConfig';

interface Props {
  mediaKey: string;
  title: string;
  episodeIndex: number;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  /** 重置播放器内弹幕样式与模式屏蔽配置（含本地存储与运行期插件状态） */
  onResetDisplaySettings?: () => void;
  /** 是否允许读写服务端共享选集（未登录访客传 false，避免无意义的 401 请求） */
  canUseSharedCache?: boolean;
}

export default function DanmakuPanel({
  mediaKey,
  title,
  episodeIndex,
  enabled,
  onToggle,
  onResetDisplaySettings,
  canUseSharedCache = true,
}: Props) {
  const [keyword, setKeyword] = useState(title);
  const [expanded, setExpanded] = useState(true);
  const [animes, setAnimes] = useState<DanmakuAnime[]>([]);
  const [anime, setAnime] = useState<DanmakuAnime | null>(null);
  const [episodes, setEpisodes] = useState<DanmakuEpisode[]>([]);
  const selectionKey = `${mediaKey}\u0000${episodeIndex}`;
  const [prevSelectionKey, setPrevSelectionKey] = useState(selectionKey);
  const [selection, setSelection] = useState(() =>
    readDanmakuSelection(mediaKey, episodeIndex),
  );
  const [timeOffset, setTimeOffset] = useState(() =>
    readDanmakuTimeOffset(mediaKey, episodeIndex),
  );
  // 本地没有手动选择时，展示其他用户的选择（播放端也会默认采用它）
  const [sharedSelectionState, setSharedSelectionState] = useState<{
    key: string;
    value: ManualDanmakuSelection | null;
  }>({ key: selectionKey, value: null });
  if (prevSelectionKey !== selectionKey) {
    setPrevSelectionKey(selectionKey);
    setSelection(readDanmakuSelection(mediaKey, episodeIndex));
    setTimeOffset(readDanmakuTimeOffset(mediaKey, episodeIndex));
  }
  const sharedSelection =
    !selection && canUseSharedCache && sharedSelectionState.key === selectionKey
      ? sharedSelectionState.value
      : null;
  const [filters, setFilters] = useState(readDanmakuFilters);
  const [words, setWords] = useState(filters.keywords.join('\n'));
  const [visibilityHint, setVisibilityHint] = useState<string | null>(() =>
    getDanmakuVisibilityHint(),
  );
  const [statusMessage, setStatusMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    const syncVisibilityHint = () => {
      setVisibilityHint(getDanmakuVisibilityHint());
    };
    window.addEventListener(DANMAKU_CONFIG_UPDATED_EVENT, syncVisibilityHint);
    window.addEventListener('storage', syncVisibilityHint);
    return () => {
      window.removeEventListener(
        DANMAKU_CONFIG_UPDATED_EVENT,
        syncVisibilityHint,
      );
      window.removeEventListener('storage', syncVisibilityHint);
    };
  }, []);

  useEffect(() => {
    if (selection || !canUseSharedCache) {
      return;
    }
    let cancelled = false;
    fetchSharedDanmakuSelection(mediaKey, episodeIndex)
      .then((value) => {
        if (!cancelled) {
          setSharedSelectionState({ key: selectionKey, value });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mediaKey, episodeIndex, selectionKey, selection, canUseSharedCache]);

  async function query(
    params: Record<string, string>,
    apply: (data: {
      animes?: DanmakuAnime[];
      episodes?: DanmakuEpisode[];
    }) => void,
  ) {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/danmaku?${new URLSearchParams(params)}`,
        { signal: controller.signal },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '弹幕请求失败');
      if (controller.signal.aborted) return;
      apply(data);
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : '弹幕请求失败');
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }

  function select(episode: DanmakuEpisode | null) {
    const value = episode
      ? {
          episodeId: episode.id,
          title: `${anime?.title || ''} · ${episode.title}`,
        }
      : null;
    try {
      const hadSelection = Boolean(selection || sharedSelection);
      saveDanmakuSelection(mediaKey, episodeIndex, value);
      setSelection(value);
      if (!value) {
        setSharedSelectionState({ key: selectionKey, value: null });
      }
      setError('');

      // 恢复自动匹配且需清除服务端共享记录时，先等待服务端清除完成再触发弹幕重载，
      // 避免 loadExternalDanmu 在 300ms 后抢先读回尚未删除的共享选择。
      if (!value && canUseSharedCache && hadSelection) {
        void syncSharedDanmakuSelection(mediaKey, episodeIndex, null)
          .catch(() => undefined)
          .finally(() => {
            if (enabled) {
              onToggle(true);
            }
          });
        return;
      }

      if (value || enabled) {
        onToggle(true);
      }
      // 手动选择镜像到服务端：其他用户播放同一内容且未选择时默认采用。
      if (canUseSharedCache && value) {
        void syncSharedDanmakuSelection(mediaKey, episodeIndex, value);
      }
    } catch {
      setError('无法保存弹幕选择，请检查浏览器存储权限');
    }
  }

  function updateFilters(next: DanmakuFilters) {
    try {
      saveDanmakuFilters(next);
      setFilters(next);
      setStatusMessage('');
      setError('');
      if (enabled) onToggle(true);
    } catch {
      setError('无法保存屏蔽设置，请检查浏览器存储权限');
    }
  }

  function updateTimeOffset(nextOffset: number) {
    const clamped = clampDanmakuTimeOffset(nextOffset);
    try {
      saveDanmakuTimeOffset(mediaKey, episodeIndex, clamped);
      setTimeOffset(clamped);
      setError('');
      setStatusMessage(
        clamped === 0
          ? '弹幕时间偏移已归零'
          : `弹幕时间已${clamped > 0 ? '延后' : '提前'} ${Math.abs(clamped)} 秒`,
      );
      if (enabled) onToggle(true);
    } catch {
      setError('无法保存时间偏移，请检查浏览器存储权限');
    }
  }

  function resetDisplayAndFilters() {
    try {
      saveDanmakuFilters(DEFAULT_DANMAKU_FILTERS);
      setFilters(DEFAULT_DANMAKU_FILTERS);
      setWords('');
      if (onResetDisplaySettings) {
        onResetDisplaySettings();
      } else {
        resetDanmakuConfigInStorage();
      }
      setVisibilityHint(getDanmakuVisibilityHint());
      setError('');
      setStatusMessage('已重置弹幕样式与屏蔽设置');
      if (enabled) onToggle(true);
    } catch {
      setError('无法重置弹幕设置，请检查浏览器存储权限');
    }
  }

  return (
    <details
      open={expanded}
      onToggle={(event) =>
        setExpanded((event.target as HTMLDetailsElement).open)
      }
      className='border-b border-gray-200 px-4 py-3 text-sm @container dark:border-gray-700'
    >
      <summary className='cursor-pointer select-none font-medium'>
        <span className='ml-1 inline-flex max-w-full items-center gap-2 align-middle'>
          <MessageSquare size={16} className='shrink-0' />
          弹幕管理
          <span className='truncate font-normal text-gray-500'>
            {selection?.title ||
              (sharedSelection
                ? `共享 · ${sharedSelection.title}`
                : '自动匹配')}
          </span>
        </span>
      </summary>
      {visibilityHint && (
        <div
          role='status'
          className='mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200'
        >
          <span className='flex items-center gap-1.5'>
            <AlertTriangle size={14} className='shrink-0' />
            当前弹幕显示设置：{visibilityHint}，可能导致画面看不到弹幕。
          </span>
        </div>
      )}
      <div className='mt-4 grid min-w-0 gap-6 @[420px]:grid-cols-2'>
        <section className='min-w-0'>
          <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                checked={enabled}
                onChange={(event) => onToggle(event.target.checked)}
              />
              显示弹幕
            </label>
            <button
              type='button'
              disabled={!selection && !sharedSelection}
              onClick={() => select(null)}
              className='flex items-center gap-1 text-green-600 disabled:cursor-not-allowed disabled:opacity-40'
            >
              <RotateCcw size={14} />
              恢复自动匹配
            </button>
          </div>
          <form
            className='flex min-w-0 gap-2'
            onSubmit={(event) => {
              event.preventDefault();
              if (!keyword.trim()) return;
              setAnime(null);
              setEpisodes([]);
              setSearched(false);
              void query(
                { action: 'search', keyword: keyword.trim() },
                (data) => {
                  setAnimes(data.animes || []);
                  setSearched(true);
                },
              );
            }}
          >
            <input
              aria-label='弹幕搜索关键词'
              maxLength={1000}
              placeholder='输入剧名，或粘贴播放链接（支持空格合并多链及 @±秒 偏移）'
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              className='min-w-0 flex-1 rounded-md border-gray-300 bg-transparent text-sm dark:border-gray-600'
            />
            <button
              type='submit'
              disabled={loading || !keyword.trim()}
              title='搜索弹幕'
              aria-label='搜索弹幕'
              className='flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-green-600 text-white disabled:opacity-50'
            >
              <Search size={18} />
            </button>
          </form>
          {loading && (
            <p role='status' className='py-3 text-gray-500'>
              加载中...
            </p>
          )}
          {error && (
            <p role='alert' className='py-3 text-red-500'>
              {error}
            </p>
          )}
          {anime && (
            <button
              type='button'
              className='my-3 flex items-center gap-2'
              onClick={() => {
                requestRef.current?.abort();
                setLoading(false);
                setAnime(null);
                setEpisodes([]);
              }}
            >
              <ArrowLeft size={16} />
              {anime.title}
            </button>
          )}
          <div className='mt-2 max-h-64 overflow-y-auto'>
            {!anime &&
              animes.map((item) => (
                <button
                  type='button'
                  key={item.id}
                  disabled={loading}
                  className='block w-full border-b border-gray-100 px-2 py-3 text-left hover:bg-gray-100 disabled:opacity-50 dark:border-gray-800 dark:hover:bg-gray-800'
                  onClick={() => {
                    setAnime(item);
                    setEpisodes([]);
                    void query({ action: 'episodes', id: item.id }, (data) =>
                      setEpisodes(data.episodes || []),
                    );
                  }}
                >
                  {item.title}
                  {item.typeDescription ? ` · ${item.typeDescription}` : ''}
                  {item.episodeCount > 0 ? ` · ${item.episodeCount} 集` : ''}
                </button>
              ))}
            {anime &&
              episodes.map((episode) => (
                <div
                  key={episode.id}
                  className='flex items-center justify-between gap-2 rounded hover:bg-gray-100 dark:hover:bg-gray-800'
                >
                  <button
                    type='button'
                    aria-pressed={selection?.episodeId === episode.id}
                    className={`min-w-0 flex-1 truncate px-2 py-2 text-left ${selection?.episodeId === episode.id ? 'text-green-600' : ''}`}
                    onClick={() => select(episode)}
                  >
                    {episode.title || episode.id}
                  </button>
                  <a
                    href={`/api/danmaku?action=export_ass&id=${encodeURIComponent(episode.id)}`}
                    download={`danmaku-${episode.id}.ass`}
                    title='导出 ASS 弹幕字幕'
                    aria-label={`导出 ${episode.title || episode.id} ASS 弹幕`}
                    className='flex shrink-0 items-center gap-1 px-2 py-1 text-xs text-gray-500 hover:text-green-600 dark:text-gray-400 dark:hover:text-green-400'
                  >
                    <Download size={13} />
                    ASS
                  </a>
                </div>
              ))}
          </div>
          {!loading &&
            !error &&
            ((searched && !anime && !animes.length) ||
              (anime && !episodes.length)) && (
              <p className='py-3 text-gray-500'>暂无匹配结果</p>
            )}
        </section>
        <section className='min-w-0'>
          <label className='mb-2 block' htmlFor='danmaku-filter-words'>
            屏蔽词
          </label>
          <textarea
            id='danmaku-filter-words'
            rows={3}
            value={words}
            maxLength={5000}
            onChange={(event) => setWords(event.target.value)}
            className='w-full rounded-md border-gray-300 bg-transparent text-sm dark:border-gray-600'
          />
          <div className='mt-2 flex flex-wrap gap-x-4 gap-y-2'>
            {(
              [
                ['blockTop', '屏蔽顶部'],
                ['blockBottom', '屏蔽底部'],
                ['blockColor', '屏蔽彩色'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className='flex items-center gap-2'>
                <input
                  type='checkbox'
                  checked={filters[key]}
                  onChange={(event) =>
                    updateFilters({ ...filters, [key]: event.target.checked })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <div className='mt-3 flex flex-wrap items-center gap-4'>
            <button
              type='button'
              className='flex items-center gap-2 text-green-600'
              onClick={() =>
                updateFilters({
                  ...filters,
                  keywords: Array.from(
                    new Set(
                      words
                        .split(/[\n,，]/)
                        .map((word) => word.trim())
                        .filter(Boolean),
                    ),
                  ).slice(0, 100),
                })
              }
            >
              <Save size={16} />
              保存屏蔽词
            </button>
            <button
              type='button'
              className='flex items-center gap-1.5 text-gray-600 hover:text-green-600 dark:text-gray-300 dark:hover:text-green-400'
              onClick={resetDisplayAndFilters}
            >
              <RotateCcw size={14} />
              重置弹幕样式/屏蔽设置
            </button>
          </div>
          {statusMessage && (
            <p role='status' className='mt-2 text-xs text-green-600'>
              {statusMessage}
            </p>
          )}
          <div className='mt-4 border-t border-gray-200/80 pt-3 dark:border-gray-700/80'>
            <div className='mb-2 flex items-center justify-between gap-2'>
              <span className='flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-300'>
                <Clock size={13} />
                本集时间微调
              </span>
              <span
                data-testid='danmaku-time-offset-value'
                className='text-xs text-gray-500 dark:text-gray-400'
              >
                {timeOffset === 0
                  ? '0s（默认）'
                  : `${timeOffset > 0 ? '+' : ''}${timeOffset}s`}
              </span>
            </div>
            <div className='flex flex-wrap items-center gap-1.5'>
              {([-5, -1, 1, 5] as const).map((delta) => (
                <button
                  key={delta}
                  type='button'
                  onClick={() => updateTimeOffset(timeOffset + delta)}
                  className='rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:border-green-500 hover:text-green-600 dark:border-gray-600 dark:text-gray-200 dark:hover:border-green-400 dark:hover:text-green-400'
                >
                  {delta > 0 ? `+${delta}s` : `${delta}s`}
                </button>
              ))}
              {timeOffset !== 0 && (
                <button
                  type='button'
                  onClick={() => updateTimeOffset(0)}
                  className='rounded px-2 py-1 text-xs text-gray-500 hover:text-green-600 dark:text-gray-400 dark:hover:text-green-400'
                >
                  归零
                </button>
              )}
              {(selection?.episodeId || sharedSelection?.episodeId) && (
                <a
                  href={`/api/danmaku?action=export_ass&id=${encodeURIComponent(
                    selection?.episodeId || sharedSelection?.episodeId || '',
                  )}`}
                  download={`danmaku-${selection?.episodeId || sharedSelection?.episodeId}.ass`}
                  className='ml-auto inline-flex items-center gap-1 rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:border-green-500 hover:text-green-600 dark:border-gray-600 dark:text-gray-200 dark:hover:border-green-400 dark:hover:text-green-400'
                >
                  <Download size={12} />
                  导出 ASS
                </a>
              )}
            </div>
          </div>
        </section>
      </div>
    </details>
  );
}
