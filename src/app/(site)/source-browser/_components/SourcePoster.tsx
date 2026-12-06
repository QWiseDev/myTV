'use client';

import { Tv } from 'lucide-react';
import Image from 'next/image';

interface SourcePosterProps {
  src?: string;
  alt: string;
  emptyLabel: string;
  iconClassName?: string;
  sizes?: string;
}

function normalizePosterSrc(src?: string): string | null {
  const trimmed = (src || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return null;
}

export function SourcePoster({
  src,
  alt,
  emptyLabel,
  iconClassName = 'w-8 h-8 opacity-50 mb-1',
  sizes = '(max-width: 640px) 33vw, (max-width: 1024px) 20vw, 16vw',
}: SourcePosterProps) {
  const normalizedSrc = normalizePosterSrc(src);

  if (!normalizedSrc) {
    return (
      <div className='w-full h-full flex flex-col items-center justify-center text-[#868c96]'>
        <Tv className={iconClassName} />
        <span className='text-xs'>{emptyLabel}</span>
      </div>
    );
  }

  return (
    <Image
      src={normalizedSrc}
      alt={alt}
      fill
      unoptimized
      sizes={sizes}
      className='object-cover'
    />
  );
}
