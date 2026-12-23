import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

import { getAdminRoleFromRequest } from '@/lib/admin-auth';
import { getConfig } from '@/lib/config';
import { getClientIp } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { markRequestScoped } from '@/lib/request-scope';
import { readAllCachedSourceCategories } from '@/lib/source-browser.server';
import { getCandidates, getSpiderJar } from '@/lib/spiderJar';
import {
  applyTvboxMode,
  buildTvboxBaseConfig,
  buildTvboxLives,
  buildTvboxSites,
  resolveFinalSpiderUrl,
} from '@/lib/tvbox/builder';
import { getRequestOrigin, isIpInWhitelist } from '@/lib/url-safety';

const TVBOX_RESPONSE_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-cache, no-store, must-revalidate',
};

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function getBaseUrl(request: NextRequest): string {
  const envBase = (process.env.SITE_BASE || '').trim().replace(/\/$/, '');
  if (envBase) return envBase;
  return getRequestOrigin(request) || 'http://localhost:3000';
}

async function checkRateLimit(
  ip: string,
  limit = 60,
  windowMs = 60000,
): Promise<boolean> {
  const { allowed } = await checkSharedRateLimit(
    `tvbox:${ip}`,
    limit,
    windowMs,
  );
  return allowed;
}

export async function GET(request: NextRequest) {
  await markRequestScoped();
  try {
    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format') || 'json'; // 支持json和base64格式
    const mode = (searchParams.get('mode') || '').toLowerCase(); // 支持safe|min|fast|optimize|yingshicang
    const token = searchParams.get('token');
    // 仅允许管理员显式强制刷新 spider 缓存，防止普通客户端触发全量候选源重试放大
    const requestedForceSpiderRefresh =
      searchParams.get('forceSpiderRefresh') === '1';
    const forceSpiderRefresh =
      requestedForceSpiderRefresh &&
      (await getAdminRoleFromRequest(request)) !== null;

    const config = await getConfig();
    const securityConfig = config.TVBoxSecurityConfig;

    // 基于用户 Token 的身份识别（禁止已封禁用户，常量时间比较防时序侧信道）
    let currentUser: {
      username: string;
      tvboxEnabledSources?: string[];
    } | null = null;

    if (token) {
      const user = config.UserConfig.Users.find(
        (u) => !u.banned && u.tvboxToken && safeTokenEqual(u.tvboxToken, token),
      );
      if (user) {
        currentUser = {
          username: user.username,
          tvboxEnabledSources: user.tvboxEnabledSources,
        };
      }
    }

    // Token 验证（兼容旧的全局 Token 模式）
    if (securityConfig?.enableAuth) {
      const validToken = securityConfig.token;
      if (
        !currentUser &&
        (!token || !validToken || !safeTokenEqual(token, validToken))
      ) {
        return NextResponse.json(
          {
            error: 'Invalid token. Please add ?token=YOUR_TOKEN to the URL',
            hint: '请在URL中添加 ?token=你的密钥 参数',
          },
          { status: 401 },
        );
      }
    }

    // IP 白名单检查（支持标准 IPv4/IPv6 与 CIDR）
    if (
      securityConfig?.enableIpWhitelist &&
      securityConfig.allowedIPs.length > 0
    ) {
      const clientIP = getClientIp(request);
      if (!isIpInWhitelist(clientIP, securityConfig.allowedIPs)) {
        return NextResponse.json(
          {
            error: `Access denied for IP: ${clientIP}`,
            hint: '该IP地址不在白名单中',
          },
          { status: 403 },
        );
      }
    }

    // 访问频率限制
    if (securityConfig?.enableRateLimit) {
      const clientIP = getClientIp(request);
      const rateLimit = securityConfig.rateLimit || 60;
      if (!(await checkRateLimit(clientIP, rateLimit))) {
        return NextResponse.json(
          {
            error: 'Rate limit exceeded',
            hint: `访问频率超限，每分钟最多${rateLimit}次请求`,
          },
          { status: 429 },
        );
      }
    }

    const baseUrl = getBaseUrl(request);
    const sourceConfigs = config.SourceConfig || [];
    if (sourceConfigs.length === 0) {
      return NextResponse.json(
        { error: '没有配置任何视频源' },
        { status: 500 },
      );
    }

    let enabledSources = sourceConfigs.filter(
      (source) => !source.disabled && source.api && source.api.trim() !== '',
    );

    if (
      currentUser?.tvboxEnabledSources &&
      currentUser.tvboxEnabledSources.length > 0
    ) {
      const allowedSourceKeys = new Set(currentUser.tvboxEnabledSources);
      enabledSources = enabledSources.filter((source) =>
        allowedSourceKeys.has(source.key),
      );
    }

    // 并行读取缓存分类与 Spider Jar 信息，降低总耗时
    const [cachedCategoriesMap, jarInfo] = await Promise.all([
      readAllCachedSourceCategories(),
      getSpiderJar(forceSpiderRefresh),
    ]);

    const { sites, globalSpiderJar } = buildTvboxSites(
      enabledSources,
      cachedCategoriesMap,
    );
    const lives = buildTvboxLives(
      config.LiveConfig,
      baseUrl,
      Boolean(securityConfig?.enableAuth),
      token,
    );
    const finalSpiderUrl = resolveFinalSpiderUrl(
      jarInfo,
      baseUrl,
      globalSpiderJar,
    );

    const baseConfig = buildTvboxBaseConfig({
      baseUrl,
      sites,
      lives,
      finalSpiderUrl,
      jarInfo,
    });
    const tvboxConfig = applyTvboxMode(baseConfig, mode, baseUrl);

    // 添加 Spider 状态透明化字段（帮助诊断）
    tvboxConfig.spider_backup = `${baseUrl}/api/proxy/spider.jar`;
    tvboxConfig.spider_candidates = getCandidates();

    const body =
      format === 'base64' || format === 'txt'
        ? Buffer.from(JSON.stringify(tvboxConfig, null, 2)).toString('base64')
        : JSON.stringify(tvboxConfig);

    return new NextResponse(body, { headers: TVBOX_RESPONSE_HEADERS });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'TVBox配置生成失败',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
