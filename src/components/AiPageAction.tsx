'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import type { PageSuggestion } from '@/lib/ai-agent/page-actions';

interface Props {
  label: string;
  defaultQuestion?: string;
  emptyText: string;
  run: (question: string, signal: AbortSignal) => Promise<PageSuggestion[]>;
}

export default function AiPageAction({
  label,
  defaultQuestion,
  emptyText,
  run,
}: Props) {
  const [question, setQuestion] = useState(defaultQuestion ?? '');
  const [result, setResult] = useState<PageSuggestion[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit() {
    if (pending.current || (defaultQuestion && !question.trim())) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const rows = await run(question.trim(), controller.signal);
      if (!controller.signal.aborted) setResult(rows);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : '请求失败，请重试。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }

  return (
    <div className='my-3 space-y-2 text-sm'>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className='flex flex-wrap items-center gap-2'
      >
        {defaultQuestion && (
          <input
            aria-label='上映日历问题'
            value={question}
            disabled={busy}
            maxLength={300}
            onChange={(e) => {
              setQuestion(e.target.value);
              setResult(null);
              setError('');
            }}
            className='min-w-0 grow rounded-lg border border-gray-300 bg-transparent px-3 py-2 dark:border-gray-700'
          />
        )}
        <button
          type='submit'
          disabled={busy || Boolean(defaultQuestion && !question.trim())}
          className='inline-flex items-center gap-1.5 rounded-lg bg-green-50 px-3 py-2 font-medium text-green-800 hover:bg-green-100 disabled:opacity-60 dark:bg-green-950 dark:text-green-300'
        >
          <Sparkles size={15} aria-hidden />
          {label}
        </button>
      </form>
      {busy && <p role='status'>正在整理…</p>}
      {error && (
        <p role='alert' className='text-red-600'>
          {error}
        </p>
      )}
      {result &&
        (result.length ? (
          <ul aria-label={label} className='space-y-2'>
            {result.map((row, index) => (
              <li
                key={index}
                className='space-y-1 rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-900'
              >
                <p className='font-medium'>{row.title}</p>
                {row.detail && (
                  <p className='text-gray-600 dark:text-gray-300'>
                    {row.detail}
                  </p>
                )}
                {row.links.map((link) =>
                  link.href.startsWith('#') ? (
                    <a
                      key={link.href}
                      href={link.href}
                      className='mr-3 text-green-700 underline dark:text-green-400'
                    >
                      {link.label}
                    </a>
                  ) : (
                    <Link
                      key={link.href}
                      href={link.href}
                      prefetch={false}
                      className='mr-3 text-green-700 underline dark:text-green-400'
                    >
                      {link.label}
                    </Link>
                  ),
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p role='status'>{emptyText}</p>
        ))}
    </div>
  );
}
