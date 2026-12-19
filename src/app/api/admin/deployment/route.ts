import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { db } from '@/lib/db';
import {
  canCompute,
  deployment,
  managed,
  saveDeployment,
} from '@/lib/deployment.server';
import {
  adminView,
  changeDeployment,
  InputError,
} from '@/lib/deployment-admin.server';
import { clearDetails } from '@/lib/detail-cache.server';
import {
  clearServerHomeDataMemoryCache,
  HOME_CRITICAL_MOVIES_DB_KEY,
} from '@/lib/home-data.server';
import { imageCache, logoCache } from '@/lib/image-cache.server';
import { clearLiveMemory } from '@/lib/live';
import { markRequestScoped } from '@/lib/request-scope';
import { clearSourceBrowserMemoryCache } from '@/lib/source-browser.server';
import { getRequestOrigin } from '@/lib/url-safety';

import { GET as cron } from '@/app/api/cron/route';

function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const admin = await requireAdmin(request, { ownerOnly: true });
  if (admin.response) return admin.response;
  if (!managed()) return error('设置 NODE_ID 与 SERVER_MODE 后即可管理多节点');
  try {
    return NextResponse.json(await adminView(await deployment(true)), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return error('读取节点配置失败', 503);
  }
}
const prefixes = [
  'detail:',
  'search-',
  'suggestions:',
  'guest-home-rows',
  'live:channels:',
  'source-browser:categories',
  'source-browser:lists',
  'metadata:',
  HOME_CRITICAL_MOVIES_DB_KEY,
];
export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (
    (origin && origin !== getRequestOrigin(request)) ||
    !request.headers.get('content-type')?.startsWith('application/json')
  )
    return error('拒绝跨站请求', 403);
  const admin = await requireAdmin(request, { ownerOnly: true });
  if (admin.response) return admin.response;
  if (!managed()) return error('请先设置节点环境变量');
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return error('无效请求');
  const conflict = () => error('配置已变更，请重新加载后再操作', 409);
  try {
    const current = await deployment(true);
    if (body.version !== current.version) return conflict();
    if (body.action === 'refresh') {
      if (!(await canCompute()))
        return error('请在指定的完整节点执行刷新', 403);
      if (!process.env.CRON_SECRET) return error('执行节点需要 CRON_SECRET');
      const response = await cron(
        new NextRequest('http://localhost/api/cron?force=1', {
          headers: { authorization: 'Bearer ' + process.env.CRON_SECRET },
        }),
      );
      if (!response.ok) return error('刷新未完成，请查看任务状态', 503);
    } else if (body.action === 'clear' && body.prefix === 'image') {
      imageCache.clear();
    } else if (body.action === 'clear' && body.prefix === 'logo') {
      logoCache.clear();
    } else if (body.action === 'clear') {
      if (body.prefix === 'home') body.prefix = HOME_CRITICAL_MOVIES_DB_KEY;
      if (!prefixes.includes(body.prefix)) return error('未知缓存类型');
      await db.clearCacheByPrefix(body.prefix);
      if (body.prefix === 'live:channels:') clearLiveMemory();
      if (body.prefix === 'detail:') clearDetails();
      if (body.prefix === HOME_CRITICAL_MOVIES_DB_KEY)
        clearServerHomeDataMemoryCache();
      if (body.prefix.startsWith('source-browser:'))
        clearSourceBrowserMemoryCache();
    } else {
      const next = await changeDeployment(
        current,
        body,
        getRequestOrigin(request),
      );
      if (body.action !== 'test' && !(await saveDeployment(next)))
        return conflict();
    }
    return NextResponse.json(await adminView(await deployment(true)), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (reason) {
    return reason instanceof InputError
      ? error(reason.message)
      : error('操作失败，请检查配置、加密密钥及存储连接', 503);
  }
}
