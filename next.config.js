/** @type {import('next').NextConfig} */
/* eslint-disable @typescript-eslint/no-var-requires */

const path = require('path');

const isProd = process.env.NODE_ENV === 'production';

const nextConfig = {
  output: 'standalone',
  // 锁定 workspace root，避免多 lockfile 时 Next 推断错误
  outputFileTracingRoot: path.join(__dirname),
  serverExternalPackages: ['redis'],
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,

  reactStrictMode: true,

  experimental: {
    // 使用 Turbopack 原生 Rust React Compiler，避免 Babel 开销
    turbopackRustReactCompiler: true,
    // 客户端路由缓存：从播放页返回首页等动态页导航时，30s 内复用缓存不再整页重拉
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },

  // 禁用静态优化，强制所有页面动态渲染
  trailingSlash: false,

  // 🔥 生产环境移除 console.* 但保留 console.error 和 console.warn
  compiler: isProd
    ? {
        removeConsole: {
          exclude: ['error', 'warn'],
        },
      }
    : {},

  // 静态资源缓存配置
  async headers() {
    return [
      {
        source: '/slot-symbols/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable', // 1年缓存，资源不可变
          },
        ],
      },
      {
        source: '/sounds/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            value:
              'public, max-age=31536000, immutable, stale-while-revalidate=86400', // 1年缓存 + 24小时过期宽限期
          },
          {
            key: 'ETag',
            value: '"v1"', // ETag 用于资源版本验证
          },
        ],
      },
      {
        // 为其他静态资源添加缓存（图片、音频、视频等）
        source: '/_next/static/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            // dev 环境下 _next/static 的文件名不带内容 hash，若强缓存会导致：
            // 1) 修改代码后浏览器继续使用旧 chunk（演员阵容/豆瓣短评等 UI 不更新）
            // 2) 本地同时运行多个 Next 项目时静态资源互相串缓存
            value: isProd
              ? 'public, max-age=31536000, immutable'
              : 'no-store, must-revalidate',
          },
        ],
      },
      {
        // 为 manifest.json 和 PWA 资源添加缓存
        source: '/(manifest\\.json|sw\\.js|workbox-.*\\.js)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate', // 每次检查更新
          },
        ],
      },
    ];
  },

  // Uncoment to add domain whitelist
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
};

module.exports = nextConfig;
