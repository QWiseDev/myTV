'use client';

import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useContext } from 'react';

/**
 * 在存在 App Router 上下文时返回 router 实例，脱离路由上下文（如独立组件单测）时安全返回 null。
 */
export function useOptionalAppRouter() {
  return useContext(AppRouterContext);
}
