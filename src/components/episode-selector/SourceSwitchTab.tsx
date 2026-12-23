/* eslint-disable @next/next/no-img-element */
'use client';

import type { SearchResult } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';

import {
  buildEpisodeProbeCacheKey,
  buildEpisodeSourceKey,
  classifyEpisodeProbeSpeed,
  type EpisodeSourceCheckResult,
} from '@/app/play/utils/episodeSourceCheck';

export interface EpisodeCheckRunState {
  runId: number;
  status: 'idle' | 'running' | 'cancelling' | 'done' | 'cancelled';
  episodeIndex: number | null;
  total: number;
  completed: number;
  currentSourceKey?: string;
}

interface SourceSwitchTabProps {
  value: number;
  selectedEpisodeIndex: number;
  sourceSearchLoading: boolean;
  sourceSearchError: string | null;
  availableSources: SearchResult[];
  orderedSources: SearchResult[];
  currentSource?: string;
  currentId?: string;
  switchingSourceKey?: string | null;
  isSourceSwitching: boolean;
  isEpisodeChecking: boolean;
  episodeCheckRun: EpisodeCheckRunState;
  probeResults: Map<string, EpisodeSourceCheckResult>;
  videoTitle?: string;
  onStartEpisodeCheck: (options: { force: boolean }) => void;
  onCancelEpisodeCheck: () => void;
  onSourceClick: (source: SearchResult) => void;
  onSearchFallback: () => void;
}

export function SourceSwitchTab({
  value,
  selectedEpisodeIndex,
  sourceSearchLoading,
  sourceSearchError,
  availableSources,
  orderedSources,
  currentSource,
  currentId,
  switchingSourceKey,
  isSourceSwitching,
  isEpisodeChecking,
  episodeCheckRun,
  probeResults,
  videoTitle,
  onStartEpisodeCheck,
  onCancelEpisodeCheck,
  onSourceClick,
  onSearchFallback,
}: SourceSwitchTabProps) {
  return (
    <div className='flex flex-col md:flex-1 mt-2 sm:mt-4 md:min-h-0'>
      {sourceSearchLoading && (
        <div className='flex items-center justify-center py-8'>
          <div className='animate-spin rounded-full h-8 w-8 border-b-2 border-green-500'></div>
          <span className='ml-2 text-sm text-gray-600 dark:text-gray-300'>
            搜索中...
          </span>
        </div>
      )}

      {sourceSearchError && (
        <div className='flex items-center justify-center py-8'>
          <div className='text-center'>
            <div className='text-red-500 text-2xl mb-2'>⚠️</div>
            <p className='text-sm text-red-600 dark:text-red-400'>
              {sourceSearchError}
            </p>
          </div>
        </div>
      )}

      {!sourceSearchLoading &&
        !sourceSearchError &&
        availableSources.length === 0 && (
          <div className='flex items-center justify-center py-8'>
            <div className='text-center'>
              <div className='text-gray-400 text-2xl mb-2'>📺</div>
              <p className='text-sm text-gray-600 dark:text-gray-300'>
                暂无可用的换源
              </p>
            </div>
          </div>
        )}

      {!sourceSearchLoading &&
        !sourceSearchError &&
        availableSources.length > 0 && (
          <div className='flex flex-col md:flex-1 md:min-h-0'>
            {/* "检查当前集" 控制条 */}
            <div className='flex items-center justify-between gap-2 px-2 sm:px-3 py-2 rounded-lg border border-blue-200/30 dark:border-blue-800/30 bg-gradient-to-r from-blue-50/60 via-cyan-50/40 to-sky-50/60 dark:from-blue-900/20 dark:via-cyan-900/10 dark:to-sky-900/20 mb-2'>
              <div className='min-w-0 flex-1'>
                <div className='text-xs text-gray-700 dark:text-gray-200 font-semibold truncate'>
                  检查当前集：第{value}集
                </div>
                <div className='text-[10px] text-gray-500 dark:text-gray-400 truncate'>
                  {isEpisodeChecking
                    ? `检查中 ${episodeCheckRun.completed}/${episodeCheckRun.total}`
                    : episodeCheckRun.status === 'done'
                      ? `已完成 ${episodeCheckRun.completed}/${episodeCheckRun.total}`
                      : episodeCheckRun.status === 'cancelled'
                        ? `已取消 ${episodeCheckRun.completed}/${episodeCheckRun.total}`
                        : '点击后将并发检测每个源（3 路并发）'}
                </div>
              </div>
              <div className='flex items-center gap-2 flex-shrink-0'>
                {isEpisodeChecking ? (
                  <button
                    type='button'
                    onClick={onCancelEpisodeCheck}
                    className='px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-200/80 hover:bg-gray-200 text-gray-700 dark:bg-white/10 dark:hover:bg-white/15 dark:text-gray-200 transition-colors'
                  >
                    取消
                  </button>
                ) : (
                  <button
                    type='button'
                    onClick={() =>
                      onStartEpisodeCheck({
                        force:
                          episodeCheckRun.status === 'done' ||
                          episodeCheckRun.status === 'cancelled',
                      })
                    }
                    className='px-3 py-1.5 text-xs font-semibold rounded-lg bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white shadow-sm'
                  >
                    {episodeCheckRun.status === 'done' ||
                    episodeCheckRun.status === 'cancelled'
                      ? '重新检查'
                      : '检查'}
                  </button>
                )}
              </div>
            </div>

            {/* 桌面端固定高度内部滚动，移动端跟随整页流式滚动 */}
            <div className='md:flex-1 md:min-h-0 md:overflow-y-auto space-y-1 sm:space-y-2'>
              {orderedSources.map((source, index) => {
                const sourceKey = buildEpisodeSourceKey(source);
                const isCurrentSource =
                  source.source?.toString() === currentSource?.toString() &&
                  source.id?.toString() === currentId?.toString();
                const isPendingTarget = switchingSourceKey === sourceKey;
                const isSwitchingThisSource =
                  isPendingTarget ||
                  (isCurrentSource && isSourceSwitching && !switchingSourceKey);
                const isClickDisabled = isCurrentSource || isPendingTarget;
                const check = probeResults.get(
                  buildEpisodeProbeCacheKey(sourceKey, selectedEpisodeIndex),
                );
                return (
                  <div
                    key={sourceKey}
                    aria-busy={isSwitchingThisSource || undefined}
                    onClick={() => !isClickDisabled && onSourceClick(source)}
                    className={`group flex items-start gap-2 sm:gap-3 px-2 sm:px-3 py-2 sm:py-3 rounded-lg sm:rounded-xl transition-all select-none duration-300 relative overflow-hidden
                      ${
                        isSwitchingThisSource
                          ? 'bg-gradient-to-r from-blue-50 via-cyan-50 to-sky-50 dark:from-blue-900/30 dark:via-cyan-900/30 dark:to-sky-900/30 border-2 border-blue-500/60 dark:border-blue-400/60 shadow-md shadow-blue-500/10 cursor-wait'
                          : isCurrentSource
                            ? 'bg-gradient-to-r from-green-50 via-emerald-50 to-teal-50 dark:from-green-900/30 dark:via-emerald-900/30 dark:to-teal-900/30 border-2 border-green-500/50 dark:border-green-400/50 shadow-lg shadow-green-500/10'
                            : 'bg-gradient-to-r from-gray-50 to-gray-100/50 dark:from-white/5 dark:to-white/10 hover:from-blue-50 hover:to-cyan-50 dark:hover:from-blue-900/20 dark:hover:to-cyan-900/20 hover:scale-[1.02] hover:shadow-md cursor-pointer border border-gray-200/50 dark:border-white/10'
                      }`.trim()}
                  >
                    {!isClickDisabled && (
                      <div className='absolute inset-0 bg-gradient-to-r from-transparent via-white/0 to-transparent group-hover:via-white/30 dark:group-hover:via-white/5 transition-all duration-500 pointer-events-none'></div>
                    )}

                    {/* 封面 */}
                    <div className='flex-shrink-0 w-10 h-14 sm:w-12 sm:h-20 bg-gradient-to-br from-gray-300 to-gray-200 dark:from-gray-600 dark:to-gray-700 rounded-md sm:rounded-lg overflow-hidden shadow-sm group-hover:shadow-md transition-shadow duration-300'>
                      {source.episodes && source.episodes.length > 0 && (
                        <img
                          src={processImageUrl(source.poster)}
                          alt={source.title}
                          className='w-full h-full object-cover'
                          onError={(e) => {
                            const target = e.target as HTMLImageElement;
                            target.style.display = 'none';
                          }}
                        />
                      )}
                    </div>

                    {/* 信息区域 */}
                    <div className='flex-1 min-w-0 flex flex-col justify-between h-14 sm:h-20'>
                      {/* 标题和分辨率 - 顶部 */}
                      <div className='flex items-start justify-between gap-1 sm:gap-3 h-5 sm:h-6'>
                        <div className='flex-1 min-w-0 relative group/title'>
                          <h3 className='font-medium text-xs sm:text-sm truncate text-gray-900 dark:text-gray-100 leading-none'>
                            {source.title}
                          </h3>
                          {index !== 0 && (
                            <div className='absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 sm:px-3 py-1 bg-gray-800 text-white text-[10px] sm:text-xs rounded-md shadow-lg opacity-0 invisible group-hover/title:opacity-100 group-hover/title:visible transition-all duration-200 ease-out delay-100 whitespace-nowrap z-30 pointer-events-none'>
                              {source.title}
                              <div className='absolute top-full left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-gray-800'></div>
                            </div>
                          )}
                        </div>
                        {check && <SourceProbeStatusBadge check={check} />}
                      </div>

                      {/* 源名称和集数信息 - 垂直居中 */}
                      <div className='flex items-center justify-between gap-1 sm:gap-2 min-w-0'>
                        <div className='flex items-center gap-1 sm:gap-1.5 min-w-0'>
                          <span className='text-[10px] sm:text-xs px-1.5 sm:px-2 py-0.5 sm:py-1 border border-gray-500/60 rounded text-gray-700 dark:text-gray-300 truncate'>
                            {source.source_name}
                          </span>
                          {isSwitchingThisSource ? (
                            <span className='flex-shrink-0 inline-flex items-center gap-1 bg-gradient-to-r from-blue-500 to-cyan-500 text-white text-[10px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded-full font-semibold shadow-sm whitespace-nowrap'>
                              <span className='inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white/40 border-t-white' />
                              切换中
                            </span>
                          ) : (
                            isCurrentSource && (
                              <span className='flex-shrink-0 bg-gradient-to-r from-green-500 to-emerald-500 text-white text-[10px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded-full font-semibold shadow-sm whitespace-nowrap'>
                                当前源
                              </span>
                            )
                          )}
                        </div>
                        {source.episodes.length > 1 && (
                          <span className='flex-shrink-0 text-[10px] sm:text-xs text-gray-500 dark:text-gray-400 font-medium'>
                            {source.episodes.length} 集
                          </span>
                        )}
                      </div>

                      {/* 网络信息 - 底部 */}
                      <div className='flex items-end h-5 sm:h-6'>
                        {check && <SourceProbeNetworkMeta check={check} />}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 搜索提示按钮 */}
            {videoTitle !== undefined && (
              <div className='flex-shrink-0 mt-2 sm:mt-4 pt-2 border-t border-gray-400 dark:border-gray-700'>
                <button
                  type='button'
                  onClick={onSearchFallback}
                  className='w-full text-center text-[10px] sm:text-xs text-gray-500 dark:text-gray-400 hover:text-green-500 dark:hover:text-green-400 transition-colors py-1.5 sm:py-2'
                >
                  影片匹配有误？点击去搜索
                </button>
              </div>
            )}
          </div>
        )}
    </div>
  );
}

function SourceProbeStatusBadge({
  check,
}: {
  check: EpisodeSourceCheckResult;
}) {
  const status = check.status;
  const speedTier =
    status === 'success'
      ? classifyEpisodeProbeSpeed(check.loadSpeed, check.slow)
      : 'normal';
  const hasQuality = Boolean(check.quality) && check.quality !== '未知';
  const label =
    status === 'checking'
      ? '检查中'
      : status === 'success'
        ? speedTier === 'slow'
          ? hasQuality
            ? `较慢 ${check.quality}`
            : '较慢'
          : speedTier === 'unknown'
            ? hasQuality
              ? `未测速 ${check.quality}`
              : '未测速'
            : hasQuality
              ? `可播 ${check.quality}`
              : '可播放'
        : status === 'skipped'
          ? check.message || '跳过'
          : status === 'cancelled'
            ? '已取消'
            : '异常';

  const className =
    status === 'checking'
      ? 'bg-blue-500/10 dark:bg-blue-400/20 text-blue-600 dark:text-blue-400'
      : status === 'success'
        ? speedTier === 'normal'
          ? 'bg-green-500/10 dark:bg-green-400/20 text-green-600 dark:text-green-400'
          : 'bg-amber-500/15 dark:bg-amber-400/20 text-amber-700 dark:text-amber-300'
        : status === 'skipped' || status === 'cancelled'
          ? 'bg-gray-500/10 dark:bg-gray-400/20 text-gray-600 dark:text-gray-300'
          : 'bg-red-500/10 dark:bg-red-400/20 text-red-600 dark:text-red-400';

  return (
    <div
      title={check.details || check.message}
      className={`${className} px-1 sm:px-1.5 py-0 rounded text-[10px] sm:text-xs flex-shrink-0 min-w-[70px] sm:min-w-[80px] text-center`}
    >
      {label}
    </div>
  );
}

function SourceProbeNetworkMeta({
  check,
}: {
  check: EpisodeSourceCheckResult;
}) {
  if (check.status === 'success') {
    const speedTier = classifyEpisodeProbeSpeed(check.loadSpeed, check.slow);
    return (
      <div className='flex items-end gap-1 sm:gap-3 text-[10px] sm:text-xs'>
        <div
          className={`${
            speedTier === 'normal'
              ? 'text-green-600 dark:text-green-400'
              : 'text-amber-600 dark:text-amber-400'
          } font-medium text-[10px] sm:text-xs`}
        >
          {check.loadSpeed || '未知'}
        </div>
        <div className='text-orange-600 dark:text-orange-400 font-medium text-[10px] sm:text-xs'>
          {(check.pingTimeMs ?? 0) > 0 ? `${check.pingTimeMs}ms` : '未知'}
        </div>
      </div>
    );
  }

  if (check.status === 'checking') {
    return (
      <div className='text-blue-600 dark:text-blue-400 font-medium text-[10px] sm:text-xs'>
        检查中...
      </div>
    );
  }

  if (check.status === 'skipped') {
    return (
      <div className='text-gray-600 dark:text-gray-400 font-medium text-[10px] sm:text-xs'>
        {check.message || '已跳过'}
      </div>
    );
  }

  if (check.status === 'cancelled') {
    return (
      <div className='text-gray-600 dark:text-gray-400 font-medium text-[10px] sm:text-xs'>
        已取消
      </div>
    );
  }

  return (
    <div
      title={check.details}
      className='text-red-500/90 dark:text-red-400 font-medium text-[10px] sm:text-xs truncate max-w-[160px]'
    >
      {check.message || '异常'}
    </div>
  );
}
