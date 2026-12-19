import { NextRequest, NextResponse } from 'next/server';

import { getConfig } from '@/lib/config';
import { markRequestScoped } from '@/lib/request-scope';
import { CURRENT_VERSION } from '@/lib/version';

// 强制动态渲染，避免在构建时预生成
export async function GET(_request: NextRequest) {
  await markRequestScoped();
  const config = await getConfig();

  const result: Record<string, unknown> = {
    SiteName: config.SiteConfig.SiteName,
    DoubanProxyType: config.SiteConfig.DoubanProxyType,
    DoubanProxy: config.SiteConfig.DoubanProxy,
    DoubanImageProxyType: config.SiteConfig.DoubanImageProxyType,
    DoubanImageProxy: config.SiteConfig.DoubanImageProxy,
    DisableYellowFilter: config.SiteConfig.DisableYellowFilter,
    FluidSearch: config.SiteConfig.FluidSearch,
    // 访客访问开关：登录/注册页据此显隐「游客访问」入口
    GuestEnabled: config.GuestConfig?.enabled !== false,
    // 用户注册开关：供注册页/登录弹窗直接读取，无需空 POST /api/register 探活消耗限速
    AllowRegister: config.UserConfig?.AllowRegister !== false,
    StorageType:
      process.env.CORE_STORAGE_TYPE ||
      process.env.NEXT_PUBLIC_STORAGE_TYPE ||
      'redis',
    Version: CURRENT_VERSION,
  };

  return NextResponse.json(result, {
    headers: {
      // 配置可被管理员随时修改（如访客开关），禁止缓存避免登录页入口显隐滞后
      'Cache-Control': 'no-store',
    },
  });
}
