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
import { SiteProvider } from '../components/SiteProvider';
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

async function RuntimeLayoutShell({ children }: { children: React.ReactNode }) {
  // 显式标记请求态边界：确保 Docker 容器运行时注入的环境变量每次请求按实读取，不在构建期固化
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

  // 🔥 自定义分类在客户端动态加载，构建时使用空数组
  const customCategories: {
    name: string;
    type: 'movie' | 'tv';
    query: string;
  }[] = [];

  // 将运行时配置注入到全局 window 对象，供客户端在运行时读取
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
    CLARITY_ENABLED: process.env.NODE_ENV === 'production', // 仅在生产环境启用
  };

  return (
    <>
      {/* 将配置序列化后直接写入脚本，浏览器端可通过 window.RUNTIME_CONFIG 获取 */}
      <script
        data-auth-domain={process.env.AUTH_COOKIE_DOMAIN || undefined}
        data-multi-node={managed() ? 'true' : undefined}
        dangerouslySetInnerHTML={{
          __html: `window.RUNTIME_CONFIG = ${JSON.stringify(runtimeConfig)};`,
        }}
      />
      {/* 仅在生产环境启用 Clarity 埋点 */}
      {runtimeConfig.CLARITY_ENABLED && (
        <ClarityTracker projectId={runtimeConfig.CLARITY_PROJECT_ID} />
      )}
      <SiteProvider siteName={siteName} announcement={announcement}>
        <SessionTracker />
        {children}
        <LoginModal />
        <GuestCacheMergePrompt />
        <GlobalErrorIndicator />
      </SiteProvider>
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
          <Suspense fallback={null}>
            <RuntimeLayoutShell>{children}</RuntimeLayoutShell>
          </Suspense>
        </ThemeProvider>
      </body>
    </html>
  );
}
