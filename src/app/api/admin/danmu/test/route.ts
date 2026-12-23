import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { resolveAndValidateRemoteUrl, safeFetch } from '@/lib/url-safety';

export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if ('response' in admin) return admin.response;

  try {
    const { apiBaseUrl } = await request.json();
    if (typeof apiBaseUrl !== 'string' || !apiBaseUrl.trim()) {
      return NextResponse.json(
        { error: '请先填写弹幕 API 地址' },
        { status: 400 },
      );
    }

    const normalizedBaseUrl = apiBaseUrl.trim().replace(/\/+$/, '');
    const targetUrl = `${normalizedBaseUrl}/api/config`;
    try {
      // 管理端配置的弹幕服务允许走 docker 内网（如 danmu-api）。
      const parsedBase = await resolveAndValidateRemoteUrl(normalizedBaseUrl, {
        allowHttp: true,
        allowPrivateNetwork: true,
      });
      if (parsedBase.search || parsedBase.hash) {
        return NextResponse.json(
          { error: '弹幕 API 地址不能包含查询参数或锚点' },
          { status: 400 },
        );
      }
    } catch (validationError) {
      return NextResponse.json(
        {
          error:
            validationError instanceof Error
              ? validationError.message
              : '弹幕 API 地址不合法或指向受限网络',
        },
        { status: 400 },
      );
    }

    const response = await safeFetch(targetUrl, {
      signal: AbortSignal.timeout(10000),
      allowPrivateNetwork: true,
      headers: {
        Accept: 'application/json, text/plain, */*',
      },
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `弹幕 API 连接失败: HTTP ${response.status}` },
        { status: 400 },
      );
    }

    const data = await response.json();
    const rawRateLimit =
      data?.originalEnvVars?.RATE_LIMIT_MAX_REQUESTS ??
      data?.envs?.RATE_LIMIT_MAX_REQUESTS;
    const rateLimit =
      rawRateLimit !== undefined && rawRateLimit !== ''
        ? Number(rawRateLimit)
        : undefined;
    return NextResponse.json({
      success: true,
      message: '弹幕 API 连接正常',
      version: data?.version,
      repository: data?.repository,
      hasAdminToken: data?.hasAdminToken,
      rateLimitMaxRequests: Number.isFinite(rateLimit) ? rateLimit : undefined,
    });
  } catch (error) {
    const isTimeout =
      (error instanceof DOMException || error instanceof Error) &&
      (error.name === 'AbortError' || error.name === 'TimeoutError');
    const message = isTimeout
      ? '弹幕 API 连接超时'
      : error instanceof Error
        ? error.message
        : '弹幕 API 连接测试失败';

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
