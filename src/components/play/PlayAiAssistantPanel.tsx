'use client';

import { useMemo } from 'react';

import {
  getPlaybackProgressReply,
  type PlayPageAiContextSource,
  usePlayPageAiTools,
} from '@/hooks/usePlayPageAiTools';

import AiAssistantChat from '@/components/AiAssistantChat';
import { useSite } from '@/components/SiteProvider';

export interface PlayAiAssistantPanelProps {
  contextSource: PlayPageAiContextSource;
  onClose: () => void;
}

const PROGRESS_PROMPT = '我现在看到哪一集、什么进度了？';
const QUICK_PROMPTS = [
  '别剧透！聊聊这部剧的看点、豆瓣评分和大家口碑咋样',
  '看完这部想接着刷，推荐几部类似风格且站内能看的剧',
  '翻翻我的历史记录分析下观影口味，再安利几部我会喜欢的',
  PROGRESS_PROMPT,
  '联网扒一下这部剧的幕后花絮和原著背景',
];

export default function PlayAiAssistantPanel({
  contextSource,
  onClose,
}: PlayAiAssistantPanelProps) {
  const { siteName } = useSite();
  const tools = usePlayPageAiTools(contextSource);

  const contextHint = useMemo(
    () => ({
      page: '播放页 (/play)',
      siteName,
      videoTitle: contextSource.detail?.title || contextSource.videoTitle,
    }),
    [contextSource.detail?.title, contextSource.videoTitle, siteName],
  );

  const sessionKey = `${contextSource.currentSource}:${contextSource.currentId}:${contextSource.videoTitle}`;

  const displayTitle =
    contextSource.detail?.title || contextSource.videoTitle || '当前影片';
  const episodeBadge =
    contextSource.totalEpisodes > 1
      ? contextSource.detail?.episodes_titles?.[
          contextSource.currentEpisodeIndex
        ]?.trim() || `第 ${contextSource.currentEpisodeIndex + 1} 集`
      : '';
  const subtitle = episodeBadge
    ? `陪看中 · ${displayTitle} · ${episodeBadge}`
    : `陪看中 · ${displayTitle}`;

  return (
    <AiAssistantChat
      tools={tools}
      contextHint={contextHint}
      sessionKey={sessionKey}
      subtitle={subtitle}
      layout='sidebar'
      placeholder='问剧情防剧透、查豆瓣口碑、找同类下饭剧，随时找爆米花…'
      runningToolText='爆米花正在翻剧集资料...'
      quickPrompts={QUICK_PROMPTS}
      getQuickReply={(prompt) =>
        prompt === PROGRESS_PROMPT
          ? getPlaybackProgressReply(contextSource)
          : undefined
      }
      onClose={onClose}
      welcomeContent={
        <>
          嗨！我是陪你刷剧的
          <span className='font-medium text-gray-900 dark:text-gray-100'>
            爆米花
          </span>
          ～正跟着你同步看这部剧的
          <span className='font-medium text-gray-900 dark:text-gray-100'>
            当前集数与进度
          </span>
          （放心，绝不乱剧透！），可以查豆瓣口碑、找站内同类好剧，也能
          <span className='font-medium text-[#009940] dark:text-[#57e07a]'>
            联网扒
          </span>
          幕后花絮和原著彩蛋。
        </>
      }
    />
  );
}
