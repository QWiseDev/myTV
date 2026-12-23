import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';

// 强制动态渲染，避免在构建时预生成
// 使用 CSPRNG 生成随机 Token
function generateToken(byteLength = 24): string {
  return randomBytes(byteLength).toString('base64url');
}

// POST - 为用户生成/更新 TVBox Token 和源权限
export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;

    const body = await request.json();
    const { username, tvboxEnabledSources, regenerateToken } = body;

    if (!username || typeof username !== 'string') {
      return NextResponse.json(
        { error: 'Username is required' },
        { status: 400 },
      );
    }

    const nextToken = regenerateToken ? generateToken() : undefined;
    let validationError: { status: number; message: string } | null = null;
    let finalToken = '';
    let finalEnabledSources: string[] = [];

    await mutateAdminConfig((config) => {
      validationError = null;
      const targetUser = config.UserConfig.Users.find(
        (u) => u.username === username,
      );
      if (!targetUser) {
        validationError = { status: 404, message: 'User not found' };
        return;
      }

      if (
        admin.role === 'admin' &&
        (targetUser.role === 'owner' || targetUser.role === 'admin')
      ) {
        validationError = {
          status: 403,
          message: 'Cannot modify admin or owner users',
        };
        return;
      }

      if (nextToken || !targetUser.tvboxToken) {
        targetUser.tvboxToken = nextToken ?? generateToken();
      }

      if (Array.isArray(tvboxEnabledSources)) {
        targetUser.tvboxEnabledSources = tvboxEnabledSources;
      }

      finalToken = targetUser.tvboxToken;
      finalEnabledSources = targetUser.tvboxEnabledSources || [];
    });

    if (validationError !== null) {
      const err = validationError as { status: number; message: string };
      return NextResponse.json({ error: err.message }, { status: err.status });
    }

    clearConfigCache();

    return NextResponse.json({
      success: true,
      token: finalToken,
      enabledSources: finalEnabledSources,
    });
  } catch (error) {
    console.error('Update user TVBox token failed:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}

// DELETE - 删除用户的 TVBox Token
export async function DELETE(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;

    const { searchParams } = new URL(request.url);
    const username = searchParams.get('username');

    if (!username) {
      return NextResponse.json(
        { error: 'Username is required' },
        { status: 400 },
      );
    }

    let validationError: { status: number; message: string } | null = null;
    await mutateAdminConfig((config) => {
      validationError = null;
      const targetUser = config.UserConfig.Users.find(
        (u) => u.username === username,
      );
      if (!targetUser) {
        validationError = { status: 404, message: 'User not found' };
        return;
      }

      if (
        admin.role === 'admin' &&
        (targetUser.role === 'owner' || targetUser.role === 'admin')
      ) {
        validationError = {
          status: 403,
          message: 'Cannot modify admin or owner users',
        };
        return;
      }

      delete targetUser.tvboxToken;
      delete targetUser.tvboxEnabledSources;
    });

    if (validationError !== null) {
      const err = validationError as { status: number; message: string };
      return NextResponse.json({ error: err.message }, { status: err.status });
    }

    clearConfigCache();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete user TVBox token failed:', error);
    return NextResponse.json(
      { error: 'Internal Server Error' },
      { status: 500 },
    );
  }
}
