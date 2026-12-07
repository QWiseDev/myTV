'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { useSiteAiTools } from '@/hooks/useSiteAiTools';

import AiAssistantChat from '@/components/AiAssistantChat';
import { useSite } from '@/components/SiteProvider';

export interface HeaderAiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPath?: string;
}

const QUICK_PROMPTS = [
  '翻翻我的追剧历史，分析下我的口味再安利几部！',
  '片荒啦！最近有哪些高分下饭剧或电影，顺便查查站内能不能看',
  '推荐几部全程高能、不烂尾的悬疑神剧，附上豆瓣评分和站内入口',
  '帮我扒一下《三体》的豆瓣评分、主演阵容和大家怎么评价',
  '联网看看近期最值得蹲的新剧和上映动态',
];

export default function HeaderAiAssistantModal({
  isOpen,
  onClose,
  currentPath = '/',
}: HeaderAiAssistantModalProps) {
  const { siteName } = useSite();
  const tools = useSiteAiTools();
  const [hasEverOpened, setHasEverOpened] = useState(isOpen);
  if (isOpen && !hasEverOpened) {
    setHasEverOpened(true);
  }

  const contextHint = useMemo(
    () => ({
      page: currentPath || '/',
      siteName,
    }),
    [currentPath, siteName],
  );

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  if ((!hasEverOpened && !isOpen) || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role={isOpen ? 'dialog' : undefined}
      aria-modal={isOpen ? 'true' : undefined}
      aria-label={isOpen ? '爆米花 · 追剧搭子' : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className={
        isOpen
          ? 'fixed inset-0 z-[900] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-5'
          : 'hidden'
      }
    >
      <div className='h-[88dvh] w-full max-w-3xl overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-2xl dark:border-[#292c33] dark:bg-[#111214] sm:h-[82vh] sm:max-h-[760px]'>
        <AiAssistantChat
          tools={tools}
          contextHint={contextHint}
          sessionKey='header-site-ai'
          subtitle='你的元气追剧搭子 · 口味荐片 · 豆瓣口碑 · 站内直达'
          layout='modal'
          visible={isOpen}
          placeholder='片荒求安利、查豆瓣口碑、翻站内片源，或找爆米花唠唠剧情…'
          quickPrompts={QUICK_PROMPTS}
          onClose={onClose}
          onVideoNavigate={onClose}
          welcomeContent={
            <>
              嗨！我是你的追剧搭子
              <span className='font-medium text-gray-900 dark:text-gray-100'>
                爆米花
              </span>
              ，捧好零食随时陪你刷剧～我可以看看你的
              <span className='font-medium text-gray-900 dark:text-gray-100'>
                观影历史与收藏口味
              </span>
              ，去
              <span className='font-medium text-gray-900 dark:text-gray-100'>
                豆瓣 / TMDB
              </span>
              扒评分口碑、顺手翻出站内能直接开播的片源，也能
              <span className='font-medium text-[#009940] dark:text-[#57e07a]'>
                联网搜
              </span>
              新剧动态和幕后八卦！
            </>
          }
        />
      </div>
    </div>,
    document.body,
  );
}
