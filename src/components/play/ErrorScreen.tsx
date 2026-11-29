'use client';

import { AlertCircle, RotateCw } from 'lucide-react';

import PageLayout from '@/components/PageLayout';

interface ErrorScreenProps {
  error: string;
  withLayout?: boolean;
  guest?: boolean;
}

export default function ErrorScreen({
  error,
  withLayout = true,
  guest = false,
}: ErrorScreenProps) {
  const content = (
    <div className='flex min-h-[calc(100vh-4rem)] items-center justify-center bg-transparent px-4 md:h-full md:min-h-0'>
      <div className='mx-auto w-full max-w-md rounded-2xl border border-gray-200/70 bg-white/80 p-8 text-center shadow-xl backdrop-blur-md dark:border-white/10 dark:bg-[#17191d]/90'>
        <div className='relative mx-auto mb-6 flex h-16 w-16 items-center justify-center'>
          <div className='absolute inset-0 rounded-full bg-red-500/15 blur-xl' />
          <div className='relative flex h-14 w-14 items-center justify-center rounded-full border border-red-500/25 bg-red-500/10 text-red-500 dark:text-red-400'>
            <AlertCircle className='h-7 w-7' strokeWidth={1.85} />
          </div>
        </div>

        <div className='mb-6 space-y-3'>
          <h2 className='text-xl font-semibold text-gray-900 dark:text-white'>
            暂时无法加载影片
          </h2>
          <div className='rounded-xl border border-red-200/80 bg-red-50/80 px-4 py-3 dark:border-red-500/25 dark:bg-red-500/10'>
            <p className='text-sm font-medium text-red-600 dark:text-red-300'>
              {error}
            </p>
          </div>
          <p className='text-xs text-gray-500 dark:text-gray-400'>
            请检查网络连接后重试，或返回选择其他片源
          </p>
        </div>

        <button
          type='button'
          onClick={() => window.location.reload()}
          className='inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-200 hover:bg-emerald-600 active:scale-[0.99]'
        >
          <RotateCw className='h-4 w-4' />
          重新加载
        </button>
      </div>
    </div>
  );

  if (!withLayout) {
    return content;
  }

  return (
    <PageLayout activePath='/play' fullWidth theater guest={guest}>
      {content}
    </PageLayout>
  );
}
