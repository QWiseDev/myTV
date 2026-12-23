import { NextRequest, NextResponse } from 'next/server';

import { AdminConfig, AdminConfigResult } from '@/lib/admin.types';
import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';
import { markRequestScoped } from '@/lib/request-scope';

// 强制动态渲染，避免在构建时预生成
export async function GET(request: NextRequest) {
  await markRequestScoped();
  const admin = await requireAdmin(request, {
    forbiddenMessage: '你是管理员吗你就访问？',
  });
  if ('response' in admin) return admin.response;

  try {
    const result: AdminConfigResult = {
      Role: admin.role,
      Config: {
        ...admin.config,
        LiveProxyConfig: admin.config.LiveProxyConfig
          ? { ...admin.config.LiveProxyConfig, token: '' }
          : undefined,
      },
    };

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'no-store', // 管理员配置不缓存
      },
    });
  } catch (error) {
    console.error('获取管理员配置失败:', error);
    return NextResponse.json(
      {
        error: '获取管理员配置失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request, {
    ownerOnly: true,
    forbiddenMessage: '只有站长可以修改配置',
  });
  if ('response' in admin) return admin.response;

  try {
    const newConfig: AdminConfig = await request.json();

    // 通过 mutateAdminConfig 串行化并保留现有 LiveProxyConfig.token
    await mutateAdminConfig((current) => {
      const merged: AdminConfig = { ...newConfig };
      if (
        merged.LiveProxyConfig?.baseUrl === current.LiveProxyConfig?.baseUrl &&
        merged.LiveProxyConfig &&
        !merged.LiveProxyConfig.token
      ) {
        merged.LiveProxyConfig = {
          ...merged.LiveProxyConfig,
          token: current.LiveProxyConfig?.token ?? '',
        };
      }
      for (const key of Object.keys(current) as (keyof AdminConfig)[]) {
        if (!(key in merged)) {
          delete current[key];
        }
      }
      Object.assign(current, merged);
    });

    // 清除缓存，强制下次重新从数据库读取
    clearConfigCache();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('保存管理员配置失败:', error);
    return NextResponse.json(
      {
        error: '保存配置失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
