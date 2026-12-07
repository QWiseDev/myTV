import { Radio } from 'lucide-react';
import type { RefObject } from 'react';

import type { LiveChannel, LiveSource } from '../hooks/useLiveSources';

export interface LivePlayerAreaProps {
  artRef: RefObject<HTMLDivElement | null>;
  currentSource: LiveSource | null;
  currentChannel: LiveChannel | null;
  isChannelListCollapsed: boolean;
  onToggleCollapse: () => void;
  unsupportedType: string | null;
  isVideoLoading: boolean;
}

/**
 * 直播页播放器列：播放器容器、顶部频道标题悬浮层与折叠按钮、
 * 不支持类型提示蒙层和视频加载蒙层。
 */
export function LivePlayerArea({
  artRef,
  currentSource,
  currentChannel,
  isChannelListCollapsed,
  onToggleCollapse,
  unsupportedType,
  isVideoLoading,
}: LivePlayerAreaProps) {
  return (
    <div
      className={`relative h-full transition-all duration-300 ease-in-out ${
        isChannelListCollapsed ? 'col-span-1' : 'md:col-span-3'
      }`}
    >
      <div className='relative w-full aspect-video md:aspect-auto md:h-full'>
        <div
          ref={artRef}
          className='bg-black w-full h-full rounded-xl overflow-hidden shadow-lg border border-white/0 dark:border-white/30'
        ></div>

        {/* 频道标题悬浮层（爱奇艺式：覆盖在播放器顶部） */}
        <div className='absolute top-0 left-0 right-0 z-[500] flex items-center justify-between bg-gradient-to-b from-black/70 via-black/30 to-transparent p-2 lg:p-3 pointer-events-none rounded-t-xl'>
          <div className='min-w-0 flex-1 flex items-center gap-1.5 text-xs lg:text-sm font-semibold text-white/95 drop-shadow'>
            <Radio className='w-4 h-4 text-blue-400 flex-shrink-0' />
            <span className='truncate'>
              {currentSource?.name}
              {currentSource && currentChannel && (
                <span className='text-white/70'>
                  {` > ${currentChannel.name}`}
                </span>
              )}
              {currentSource && !currentChannel && (
                <span className='text-white/70'>
                  {` > ${currentSource.name}`}
                </span>
              )}
            </span>
          </div>
          {/* 折叠控制 - 仅在 lg 及以上屏幕显示 */}
          <button
            onClick={onToggleCollapse}
            className='hidden lg:flex pointer-events-auto items-center space-x-1.5 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm border border-white/20 transition-all duration-200'
            title={isChannelListCollapsed ? '显示频道列表' : '隐藏频道列表'}
          >
            <svg
              className={`w-3.5 h-3.5 text-white/80 transition-transform duration-200 ${
                isChannelListCollapsed ? 'rotate-180' : 'rotate-0'
              }`}
              fill='none'
              stroke='currentColor'
              viewBox='0 0 24 24'
            >
              <path
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth='2'
                d='M9 5l7 7-7 7'
              />
            </svg>
            <span className='text-xs font-medium text-white/85'>
              {isChannelListCollapsed ? '显示' : '隐藏'}
            </span>
            <div
              className={`w-1.5 h-1.5 rounded-full ${
                isChannelListCollapsed
                  ? 'bg-orange-400 animate-pulse'
                  : 'bg-green-400'
              }`}
            ></div>
          </button>
        </div>

        {/* 不支持的直播类型提示 */}
        {unsupportedType && (
          <div className='absolute inset-0 bg-black/90 backdrop-blur-sm rounded-xl overflow-hidden shadow-lg border border-white/0 dark:border-white/30 flex items-center justify-center z-[600] transition-all duration-300'>
            <div className='text-center max-w-md mx-auto px-6'>
              <div className='relative mb-8'>
                <div className='relative mx-auto w-24 h-24 bg-gradient-to-r from-orange-500 to-red-600 rounded-2xl shadow-2xl flex items-center justify-center transform hover:scale-105 transition-transform duration-300'>
                  <div className='text-white text-4xl'>⚠️</div>
                  <div className='absolute -inset-2 bg-gradient-to-r from-orange-500 to-red-600 rounded-2xl opacity-20 animate-pulse'></div>
                </div>
              </div>
              <div className='space-y-4'>
                <h3 className='text-xl font-semibold text-white'>
                  {unsupportedType === 'channel-unavailable'
                    ? '该频道暂时不可用'
                    : '暂不支持的直播流类型'}
                </h3>
                <div className='bg-orange-500/20 border border-orange-500/30 rounded-lg p-4'>
                  <p className='text-orange-300 font-medium'>
                    {unsupportedType === 'channel-unavailable'
                      ? '频道可能需要特殊访问权限或链接已过期'
                      : unsupportedType === 'hls-unsupported'
                        ? '当前浏览器不支持 HLS 播放'
                        : `当前频道直播流类型：${unsupportedType.toUpperCase()}`}
                  </p>
                  <p className='text-sm text-orange-200 mt-2'>
                    {unsupportedType === 'channel-unavailable'
                      ? '请联系IPTV提供商或尝试其他频道'
                      : unsupportedType === 'hls-unsupported'
                        ? '请更换支持 HLS 的浏览器后重试'
                        : '目前仅支持 M3U8 格式的直播流'}
                  </p>
                </div>
                <p className='text-sm text-gray-300'>请尝试其他频道</p>
              </div>
            </div>
          </div>
        )}

        {/* 视频加载蒙层 */}
        {isVideoLoading && (
          <div className='absolute inset-0 bg-black/85 backdrop-blur-sm rounded-xl overflow-hidden shadow-lg border border-white/0 dark:border-white/30 flex items-center justify-center z-[500] transition-all duration-300'>
            <div className='text-center max-w-md mx-auto px-6'>
              <div className='relative mb-8'>
                <div className='relative mx-auto w-24 h-24 bg-gradient-to-r from-green-500 to-emerald-600 rounded-2xl shadow-2xl flex items-center justify-center transform hover:scale-105 transition-transform duration-300'>
                  <div className='text-white text-4xl'>📺</div>
                  <div className='absolute -inset-2 bg-gradient-to-r from-green-500 to-emerald-600 rounded-2xl opacity-20 animate-spin'></div>
                </div>
              </div>
              <div className='space-y-2'>
                <p className='text-xl font-semibold text-white animate-pulse'>
                  🔄 IPTV 加载中...
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
