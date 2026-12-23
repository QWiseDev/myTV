import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

import { requireUser } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { markRequestScoped } from '@/lib/request-scope';
import { safeFetch } from '@/lib/url-safety';
import { ensureUserAccessOrResponse } from '@/lib/user-access';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const auth = await requireUser(request);
  if (!auth.authInfo) return auth.response;

  const guardResult = await ensureUserAccessOrResponse(
    auth.authInfo.username,
    auth.authInfo.timestamp,
  );
  if ('response' in guardResult) {
    return guardResult.response;
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q');

  if (!query) {
    return NextResponse.json({ error: '搜索关键词不能为空' }, { status: 400 });
  }

  const config = await getConfig();
  const netDiskConfig = config.NetDiskConfig;

  // 检查是否启用网盘搜索 - 必须在缓存检查之前
  if (!netDiskConfig?.enabled) {
    return NextResponse.json({ error: '网盘搜索功能未启用' }, { status: 400 });
  }

  if (!netDiskConfig?.pansouUrl) {
    return NextResponse.json(
      { error: 'PanSou服务地址未配置' },
      { status: 400 },
    );
  }

  // 网盘搜索缓存：30分钟
  const NETDISK_CACHE_TIME = 30 * 60; // 30分钟（秒）
  const enabledCloudTypesStr = [...(netDiskConfig.enabledCloudTypes || [])]
    .sort()
    .join(',');
  // 定长哈希键避免超长/特殊字符查询污染 Redis key
  const queryDigest = crypto
    .createHash('sha256')
    .update(`${query}\u0000${enabledCloudTypesStr}`)
    .digest('hex')
    .slice(0, 32);
  const cacheKey = `netdisk-search-enabled-${queryDigest}`;

  // 服务端直接调用数据库（不用ClientCache，避免HTTP循环调用）
  try {
    const cached = await db.getCache(cacheKey);
    if (cached) {
      return NextResponse.json({
        ...cached,
        fromCache: true,
        cacheSource: 'database',
        cacheTimestamp: new Date().toISOString(),
      });
    }
  } catch (cacheError) {
    console.warn('网盘搜索缓存读取失败:', cacheError);
    // 缓存失败不影响主流程，继续执行
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    (netDiskConfig.timeout || 30) * 1000,
  );
  try {
    // 调用管理端配置的 PanSou 服务（允许 docker 内网地址，仍校验协议与凭据）
    const pansouBaseUrl = netDiskConfig.pansouUrl.trim().replace(/\/+$/, '');
    const pansouResponse = await safeFetch(`${pansouBaseUrl}/api/search`, {
      allowPrivateNetwork: true,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'KLM-TV/1.0',
      },
      signal: controller.signal,
      body: JSON.stringify({
        kw: query,
        res: 'merge',
        cloud_types: netDiskConfig.enabledCloudTypes || [
          'baidu',
          'aliyun',
          'quark',
          'tianyi',
          'uc',
        ],
      }),
    });

    if (!pansouResponse.ok) {
      throw new Error(
        `PanSou服务响应错误: ${pansouResponse.status} ${pansouResponse.statusText}`,
      );
    }

    const result = await pansouResponse.json();

    // 统一返回格式
    const responseData = {
      success: true,
      data: {
        total: result.data?.total || 0,
        merged_by_type: result.data?.merged_by_type || {},
        source: 'pansou',
        query: query,
        timestamp: new Date().toISOString(),
      },
    };

    // 服务端直接保存到数据库（不用ClientCache，避免HTTP循环调用）
    try {
      await db.setCache(cacheKey, responseData, NETDISK_CACHE_TIME);
    } catch (cacheError) {
      console.warn('网盘搜索缓存保存失败:', cacheError);
    }

    return NextResponse.json(responseData);
  } catch (error) {
    console.error('网盘搜索失败:', error);

    let errorMessage = '网盘搜索失败';
    if (error instanceof Error && error.name === 'AbortError') {
      errorMessage = '网盘搜索请求超时';
    } else if (error instanceof Error && error.message) {
      errorMessage = `网盘搜索失败: ${error.message}`;
    }

    return NextResponse.json(
      {
        success: false,
        error: errorMessage,
        suggestion: '请检查PanSou服务是否正常运行或联系管理员',
      },
      { status: 500 },
    );
  } finally {
    clearTimeout(timeout);
  }
}
