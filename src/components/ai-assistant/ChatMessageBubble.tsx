'use client';

import { ExternalLink, Globe } from 'lucide-react';

import type { AgentChatMessage } from '@/lib/ai-agent/types';

import SimpleMarkdown, {
  isSafeExternalUrl,
} from '@/components/play/SimpleMarkdown';

import { extractSiteVideoCards } from './chatTraceUtils';
import { SiteVideoMiniCard } from './SiteVideoMiniCard';
import { ToolTraceList } from './ToolTraceList';

export function ChatMessageBubble({
  message,
  isModal,
  onVideoNavigate,
}: {
  message: AgentChatMessage;
  isModal: boolean;
  onVideoNavigate?: () => void;
}) {
  const isUser = message.role === 'user';
  const siteVideos = isUser ? [] : extractSiteVideoCards(message.toolTraces);

  return (
    <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[92%] rounded-xl text-xs leading-relaxed ${
          isModal ? 'px-3.5 py-2.5 sm:max-w-[88%]' : 'px-3 py-2'
        } ${
          isUser
            ? 'bg-[#00b84d] text-white'
            : message.error
              ? 'border border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300'
              : 'border border-gray-200/80 bg-gray-50 text-gray-800 dark:border-[#292c33] dark:bg-[#1a1c22] dark:text-gray-200'
        }`}
      >
        {!isUser && message.toolTraces && message.toolTraces.length > 0 && (
          <ToolTraceList traces={message.toolTraces} />
        )}

        {isUser ? (
          <div className='whitespace-pre-wrap break-words'>
            {message.content}
          </div>
        ) : (
          <SimpleMarkdown
            onInternalNavigate={onVideoNavigate}
            content={message.content}
          />
        )}

        {/* 站内片源快捷播放卡片 */}
        {siteVideos.length > 0 && (
          <div
            className={`border-t border-gray-200/70 dark:border-[#2c3038] ${
              isModal ? 'mt-3 space-y-2 pt-2.5' : 'mt-2.5 space-y-1.5 pt-2'
            }`}
          >
            <p className='text-[11px] font-medium text-gray-500 dark:text-gray-400'>
              站内可播片源
            </p>
            <div
              className={
                isModal
                  ? 'grid grid-cols-1 gap-2 sm:grid-cols-2'
                  : 'space-y-1.5'
              }
            >
              {siteVideos.map((video) => (
                <SiteVideoMiniCard
                  key={video.playPath}
                  video={video}
                  onNavigate={onVideoNavigate}
                />
              ))}
            </div>
          </div>
        )}

        {/* 联网搜索参考来源 */}
        {!isUser && message.citations && message.citations.length > 0 && (
          <div
            className={`space-y-1 border-t border-gray-200/70 dark:border-[#2c3038] ${
              isModal ? 'mt-3 pt-2.5' : 'mt-2.5 pt-2'
            }`}
          >
            <p className='flex items-center gap-1 text-[11px] font-medium text-gray-500 dark:text-gray-400'>
              <Globe className='h-3 w-3' />
              联网参考来源
            </p>
            <ul className='space-y-1'>
              {message.citations.slice(0, 5).map((cite, citeIndex) => {
                const safeHref = isSafeExternalUrl(cite.url);
                return (
                  <li key={`${cite.url}-${citeIndex}`}>
                    {safeHref ? (
                      <a
                        href={cite.url}
                        target='_blank'
                        rel='noopener noreferrer'
                        className='flex items-center gap-1 text-[11px] text-[#009940] hover:underline dark:text-[#57e07a]'
                      >
                        <ExternalLink className='h-2.5 w-2.5 shrink-0' />
                        <span className='truncate'>{cite.title}</span>
                      </a>
                    ) : (
                      <span className='flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400'>
                        <span className='truncate'>{cite.title}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
