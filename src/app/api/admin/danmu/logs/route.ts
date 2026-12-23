import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { getConfig } from '@/lib/config';
import {
  readResponseTextWithLimit,
  resolveAndValidateRemoteUrl,
  safeFetch,
} from '@/lib/url-safety';

/**
 * 管理员查看已配置弹幕服务（danmu_api）最近日志（GET /api/logs，最多 500 行）。
 */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if ('response' in admin) return admin.response;

  try {
    const config = await getConfig();
    const base = config.DanmuConfig?.apiBaseUrl?.trim().replace(/\/+$/, '');
    if (!base) {
      return NextResponse.json(
        { error: '请先保存弹幕 API 地址' },
        { status: 400 },
      );
    }

    const targetUrl = `${base}/api/logs`;
    await resolveAndValidateRemoteUrl(targetUrl, {
      allowHttp: true,
      allowPrivateNetwork: true,
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await safeFetch(targetUrl, {
        signal: controller.signal,
        allowPrivateNetwork: true,
        headers: { Accept: 'text/plain, application/json, */*' },
      });

      if (!response.ok) {
        return NextResponse.json(
          { error: `获取弹幕日志失败: HTTP ${response.status}` },
          { status: 502 },
        );
      }

      const logs = await readResponseTextWithLimit(response, 2 * 1024 * 1024);
      return NextResponse.json(
        { logs: logs.slice(-200_000) },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === 'AbortError'
        ? '获取弹幕日志超时'
        : error instanceof Error
          ? error.message
          : '获取弹幕日志失败';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
