import { NextResponse } from 'next/server';

import { PayloadTooLargeError } from '@/lib/url-safety';

interface ProxyErrorOptions {
  logLabel: string;
  timeoutMessage: string;
  fallbackMessage: string;
  payloadTooLargeMessage?: string;
}

export function createProxyErrorResponse(
  error: unknown,
  options: ProxyErrorOptions,
): NextResponse {
  if (options.payloadTooLargeMessage && error instanceof PayloadTooLargeError) {
    return NextResponse.json(
      { error: options.payloadTooLargeMessage },
      { status: 413 },
    );
  }

  const errObj = error as {
    name?: string;
    code?: string;
    message?: string;
  } | null;

  if (errObj?.name === 'TimeoutError' || errObj?.name === 'AbortError') {
    return NextResponse.json(
      { error: options.timeoutMessage },
      { status: 408 },
    );
  }

  if (errObj?.code === 'ENOTFOUND' || errObj?.code === 'ECONNREFUSED') {
    return NextResponse.json(
      { error: 'Network connection failed' },
      { status: 503 },
    );
  }

  if (process.env.NODE_ENV === 'development') {
    console.error(`${options.logLabel}:`, error);
  }

  return NextResponse.json(
    {
      error: options.fallbackMessage,
      details:
        process.env.NODE_ENV === 'development' ? errObj?.message : undefined,
    },
    { status: 500 },
  );
}
