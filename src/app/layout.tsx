import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';

import './globals.css';

import { managed } from '@/lib/deployment.server';

import { ClarityTracker } from '@/components/ClarityTracker';
import LineProbeBootstrap from '@/components/LineProbeBootstrap';

import { GlobalErrorIndicator } from '../components/GlobalErrorIndicator';
import GuestCacheMergePrompt from '../components/GuestCacheMergePrompt';
import LoginModal from '../components/LoginModal';
import { SessionTracker } from '../components/SessionTracker';
import { SiteProvider, SiteRuntimeSync } from '../components/SiteProvider';
import { ThemeProvider } from '../components/ThemeProvider';

// 动态生成 metadata，支持配置更新后的标题变化
export async function generateMetadata(): Promise<Metadata> {
  // 🔥 构建时避免数据库调用，只使用环境变量
  const siteName = process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视';

  return {
    title: siteName,
    description: '影视聚合',
    manifest: '/manifest.json',
    icons: { icon: '/favicon.ico?v=2' },
  };
}

export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: '#111214',
};

const DEFAULT_SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视';
const DEFAULT_ANNOUNCEMENT =
  process.env.ANNOUNCEMENT ||
  '本网站仅提供影视信息搜索服务，所有内容均来自第三方网站。本站不存储任何视频资源，不对任何内容的准确性、合法性、完整性负责。';

/**
 * 非包裹型运行时配置叶子节点：
 * 仅自身进入请求态边界，向客户端注入 window.RUNTIME_CONFIG、Clarity 与运行时站点信息，
 * 不包裹 {children}，让 Next.js 16 cacheComponents / partialPrefetching 可预渲染完整静态壳。
 */
async function RuntimeConfigBootstrap() {
  await connection();

  const siteName = process.env.NEXT_PUBLIC_SITE_NAME || '卡拉米影视';
  const announcement =
    process.env.ANNOUNCEMENT ||
    '本网站仅提供影视信息搜索服务，所有内容均来自第三方网站。本站不存储任何视频资源，不对任何内容的准确性、合法性、完整性负责。';

  const doubanProxyType = process.env.NEXT_PUBLIC_DOUBAN_PROXY_TYPE || 'direct';
  const doubanProxy = process.env.NEXT_PUBLIC_DOUBAN_PROXY || '';
  const doubanImageProxyType =
    process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY_TYPE || 'direct';
  const doubanImageProxy = process.env.NEXT_PUBLIC_DOUBAN_IMAGE_PROXY || '';
  const disableYellowFilter =
    process.env.NEXT_PUBLIC_DISABLE_YELLOW_FILTER === 'true';
  const fluidSearch = process.env.NEXT_PUBLIC_FLUID_SEARCH !== 'false';

  const customCategories: {
    name: string;
    type: 'movie' | 'tv';
    query: string;
  }[] = [];

  const runtimeConfig = {
    STORAGE_TYPE:
      process.env.CORE_STORAGE_TYPE ||
      process.env.NEXT_PUBLIC_STORAGE_TYPE ||
      'redis',
    DOUBAN_PROXY_TYPE: doubanProxyType,
    DOUBAN_PROXY: doubanProxy,
    DOUBAN_IMAGE_PROXY_TYPE: doubanImageProxyType,
    DOUBAN_IMAGE_PROXY: doubanImageProxy,
    DISABLE_YELLOW_FILTER: disableYellowFilter,
    CUSTOM_CATEGORIES: customCategories,
    FLUID_SEARCH: fluidSearch,
    CLARITY_PROJECT_ID:
      process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID || 'u6fla6fy8x',
    CLARITY_ENABLED: process.env.NODE_ENV === 'production',
  };

  return (
    <>
      <script
        data-auth-domain={process.env.AUTH_COOKIE_DOMAIN || undefined}
        data-multi-node={managed() ? 'true' : undefined}
        dangerouslySetInnerHTML={{
          __html: `window.RUNTIME_CONFIG = ${JSON.stringify(runtimeConfig)};`,
        }}
      />
      {runtimeConfig.CLARITY_ENABLED && (
        <ClarityTracker projectId={runtimeConfig.CLARITY_PROJECT_ID} />
      )}
      <SiteRuntimeSync siteName={siteName} announcement={announcement} />
    </>
  );
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang='zh-CN' suppressHydrationWarning>
      <head>
        <link rel='apple-touch-icon' href='/icons/icon-192x192.png' />
        {/* 处理字体加载失败 */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
              .font-loading {
                font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif;
              }
            `,
          }}
        />
      </head>
      <body className='min-h-screen bg-white text-gray-900 dark:bg-[#111214] dark:text-gray-200 font-loading'>
        <Suspense fallback={null}>
          <LineProbeBootstrap />
        </Suspense>
        <ThemeProvider
          attribute='class'
          defaultTheme='system'
          enableSystem
          disableTransitionOnChange
        >
          <SiteProvider
            siteName={DEFAULT_SITE_NAME}
            announcement={DEFAULT_ANNOUNCEMENT}
          >
            <Suspense fallback={null}>
              <RuntimeConfigBootstrap />
            </Suspense>
            <SessionTracker />
            {children}
            <LoginModal />
            <GuestCacheMergePrompt />
            <GlobalErrorIndicator />
          </SiteProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
