'use client';

import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Film,
  Globe,
  History,
  Info,
  Loader2,
  Tv,
} from 'lucide-react';

import type { ToolExecutionTrace } from '@/lib/ai-agent/types';

function ToolTraceIcon({ name }: { name: string }) {
  if (name === 'web_search') return <Globe className='h-3 w-3 shrink-0' />;
  if (name === 'search_media_info')
    return <BookOpen className='h-3 w-3 shrink-0' />;
  if (name === 'get_playback_info') return <Tv className='h-3 w-3 shrink-0' />;
  if (name === 'get_user_watch_history')
    return <History className='h-3 w-3 shrink-0' />;
  if (name === 'get_site_info') return <Info className='h-3 w-3 shrink-0' />;
  return <Film className='h-3 w-3 shrink-0' />;
}

export function ToolTraceList({ traces }: { traces: ToolExecutionTrace[] }) {
  if (traces.length === 0) return null;
  return (
    <div className='mb-2 flex flex-wrap gap-1.5'>
      {traces.map((trace) => {
        const isRunning = trace.status === 'running';
        const isError = trace.status === 'error';
        return (
          <span
            key={trace.id}
            className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight ${
              isRunning
                ? 'border-[#00b84d]/40 bg-[#00b84d]/10 text-[#009940] dark:border-[#57e07a]/40 dark:bg-[#00b84d]/15 dark:text-[#57e07a]'
                : isError
                  ? 'border-red-300/60 bg-red-50 text-red-600 dark:border-red-500/40 dark:bg-red-950/30 dark:text-red-300'
                  : 'border-gray-200 bg-gray-100/80 text-gray-600 dark:border-[#3a3d44] dark:bg-[#23262d] dark:text-gray-300'
            }`}
            title={trace.error || `${trace.label}${trace.summary || ''}`}
          >
            {isRunning ? (
              <Loader2 className='h-3 w-3 shrink-0 animate-spin' />
            ) : isError ? (
              <AlertCircle className='h-3 w-3 shrink-0' />
            ) : (
              <CheckCircle2 className='h-3 w-3 shrink-0 text-[#00b84d] dark:text-[#57e07a]' />
            )}
            <ToolTraceIcon name={trace.name} />
            <span className='truncate'>
              {trace.label}
              {trace.summary ? ` ${trace.summary}` : ''}
            </span>
          </span>
        );
      })}
    </div>
  );
}
