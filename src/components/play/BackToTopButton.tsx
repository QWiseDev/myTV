'use client';

import { ChevronUp } from 'lucide-react';
import { useState } from 'react';

import { useBackToTopController } from '@/hooks/useBackToTopController';

interface BackToTopButtonProps {
  show: boolean;
  onClick: () => void;
}

export default function BackToTopButton({
  show,
  onClick,
}: BackToTopButtonProps) {
  return (
    <button
      onClick={onClick}
      className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-6 z-[500] flex h-12 w-12 items-center justify-center overflow-hidden rounded-full shadow-lg backdrop-blur-sm transition-all duration-300 ease-in-out group md:bottom-6 ${
        show
          ? 'opacity-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 translate-y-4 pointer-events-none'
      }`}
      aria-label='返回顶部'
    >
      <div className='absolute inset-0 bg-gradient-to-r from-green-500 via-emerald-500 to-teal-500 group-hover:from-green-600 group-hover:via-emerald-600 group-hover:to-teal-600 transition-all duration-300'></div>
      <div className='absolute inset-0 bg-gradient-to-r from-green-400 to-emerald-400 opacity-0 group-hover:opacity-50 blur-md transition-all duration-300'></div>
      <div className='absolute inset-0 rounded-full border-2 border-white/30 animate-ping group-hover:opacity-0 transition-opacity duration-300'></div>
      <ChevronUp className='w-6 h-6 text-white relative z-10 transition-all duration-300 group-hover:scale-110 group-hover:-translate-y-1' />
    </button>
  );
}

/**
 * 自治返回顶部按钮：将高频滚动可见状态隔离在叶子组件内，
 * 避免窗口滚动触发整个 PlayPageClient 整树重渲染。
 */
export function PlayBackToTop() {
  const [show, setShow] = useState(false);
  const { scrollToTop } = useBackToTopController({
    setShowBackToTop: setShow,
  });

  return <BackToTopButton show={show} onClick={scrollToTop} />;
}
