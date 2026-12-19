import { NextRequest, NextResponse } from 'next/server';

import {
  clearAuthCookiesOnResponse,
  getAuthInfoFromCookie,
  hasAuthCookie,
  migrateAuthCookie,
  verifyAuthInfo,
} from '@/lib/auth';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 跳过不需要认证的路径；对访客页面若携带了失效/过期登录 cookie，主动清除以防前后端登录态分裂
  // 点播授权由各媒体入口验证，访客也需要读取已签发的子列表与分片。
  if (
    request.nextUrl.searchParams.get('kind') === 'vod' &&
    request.nextUrl.searchParams.has('ticket') &&
    ['/api/proxy/m3u8', '/api/proxy/key', '/api/proxy/segment'].includes(
      pathname,
    )
  )
    return NextResponse.next();
  if (shouldSkipAuth(pathname)) {
    if (GUEST_PAGE_PATHS.includes(pathname) && hasAuthCookie(request)) {
      const authInfo = getAuthInfoFromCookie(request);
      const verified = await verifyAuthInfo(authInfo, process.env.PASSWORD);
      if (!verified || !authInfo) {
        return clearAuthCookiesOnResponse(NextResponse.next(), request);
      }
      return migrateAuthCookie(NextResponse.next(), request, authInfo);
    }
    return NextResponse.next();
  }

  if (!process.env.PASSWORD) {
    // 如果没有设置密码，重定向到警告页面
    const warningUrl = new URL('/warning', request.url);
    return NextResponse.redirect(warningUrl);
  }

  const authInfo = getAuthInfoFromCookie(request);
  const verified = await verifyAuthInfo(authInfo, process.env.PASSWORD);
  if (verified && authInfo) {
    const response = NextResponse.next();
    return pathname.startsWith('/api/') || pathname.startsWith('/_next/')
      ? response
      : migrateAuthCookie(response, request, authInfo);
  }

  // 签名验证失败、缺少字段或会话过期
  return handleAuthFailure(request, pathname);
}

// 处理认证失败的情况
function handleAuthFailure(
  request: NextRequest,
  pathname: string,
): NextResponse {
  // API 路由与图片优化器返回 401 状态码（图片请求重定向到登录页没有意义）
  const response =
    pathname.startsWith('/api') || pathname.startsWith(IMAGE_OPTIMIZER_PATH)
      ? new NextResponse('Unauthorized', { status: 401 })
      : (() => {
          const loginUrl = new URL('/login', request.url);
          // 保留完整的URL，包括查询参数
          const fullUrl = `${pathname}${request.nextUrl.search}`;
          loginUrl.searchParams.set('redirect', fullUrl);
          return NextResponse.redirect(loginUrl);
        })();

  if (hasAuthCookie(request)) {
    clearAuthCookiesOnResponse(response, request);
  }

  return response;
}

// 图片优化器会让源站抓取并转码任意外链，必须鉴权，避免被当作开放代理耗尽源站并发
const IMAGE_OPTIMIZER_PATH = '/_next/image';

// 访客模式与外部设备对接精确放行路径：
// - 访客页面在服务端检查访客开关；片源库的成人分组还需有效登录态
// - '/api/search'、'/api/search/suggestions'、'/api/search/ws'：访客聚合搜索（路由内限访客源+限速）；
//   注意不可用前缀 '/api/search' 放行，会误伤 '/api/searchhistory'（登录态写接口）
// - '/api/guest-home/rows'：访客首页聚合分类行（路由内限速）
// - '/api/guest/watching'：访客播放进度实时心跳上报（路由内限速+服务端取 IP）
// - '/api/tmdb/hero'：首页 Banner TMDB 横图/简介增强（路由内限速+24h 缓存）
// - '/api/tvbox'：TVBox 客户端拉取配置（使用路由内 token / IP 白名单 / 限速校验），
//   注意不可放行 /api/tvbox-config 与 /api/tvbox/* 诊断端点
// - '/api/feedback'：POST 允许访客提交反馈，GET/DELETE/PATCH 由路由内 requireAdmin 严校验
const GUEST_PAGE_PATHS = [
  '/',
  '/play',
  '/search',
  '/history',
  '/source-browser',
];
const GUEST_EXACT_PATHS = [
  ...GUEST_PAGE_PATHS,
  '/poster-fallback.webp',
  '/api/proxy/routes',
  '/api/ping',
  '/api/lines',
  '/api/line-check',
  '/api/tvbox',
  '/api/feedback',
  '/api/search',
  '/api/search/suggestions',
  '/api/search/ws',
  '/api/guest-home/rows',
  '/api/guest/watching',
  '/api/tmdb/hero',
];
const GUEST_PREFIX_PATHS = [
  '/api/detail',
  '/api/source-browser/',
  '/api/douban/details',
  '/api/douban/comments',
  '/api/danmaku',
  '/api/danmu-external',
  '/api/ad-filter',
];

// 判断是否需要跳过认证的路径
function shouldSkipAuth(pathname: string): boolean {
  if (pathname.startsWith(IMAGE_OPTIMIZER_PATH)) {
    return false;
  }

  if (
    GUEST_EXACT_PATHS.includes(pathname) ||
    GUEST_PREFIX_PATHS.some((path) => pathname.startsWith(path))
  ) {
    return true;
  }

  const skipPaths = [
    '/_next',
    '/favicon.ico',
    '/robots.txt',
    '/manifest.json',
    '/sw.js', // Service Worker：放行以便浏览器能完成 SW 更新检查
    '/workbox-', // SW 运行时 importScripts 依赖
    '/icons/',
    '/logo.svg',
    '/api/image-proxy',
    '/slot-symbols/', // 老虎机符号图片
    '/sounds/', // 音频文件
  ];

  return skipPaths.some((path) => pathname.startsWith(path));
}

// 配置middleware匹配规则（仅排除登录/注册/静态公共端点，避免前缀误放行 /api/tvbox-* 等）
export const config = {
  matcher: [
    '/((?!_next/static|favicon\\.ico|login$|register$|warning$|api/login$|api/register$|api/logout$|api/cron$|api/server-config$|api/live/merged$|api/image-proxy$|api/proxy/spider\\.jar$).*)',
  ],
};
