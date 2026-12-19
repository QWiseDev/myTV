import { NextRequest, NextResponse } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import {
  AUTH_COOKIE_NAME,
  generateAuthCookie,
  getAuthCookieOptions,
} from '@/lib/auth';
import { clearConfigCache, getConfig, mutateAdminConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { getClientIp } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { UserAlreadyExistsError } from '@/lib/storage-shared';

const DEFAULT_USER_GROUP = (
  process.env.NEXT_PUBLIC_DEFAULT_USER_GROUP ||
  process.env.DEFAULT_USER_GROUP ||
  '普通用户组'
).trim();

export async function POST(req: NextRequest) {
  // 注册限速：防止批量注册灌库
  const registerGate = await checkSharedRateLimit(
    `register:${getClientIp(req)}`,
    5,
    60 * 60 * 1000,
  );
  if (!registerGate.allowed) {
    return NextResponse.json(
      { error: '注册过于频繁，请稍后再试' },
      {
        status: 429,
        headers: { 'Retry-After': String(registerGate.retryAfterSeconds) },
      },
    );
  }

  try {
    const { username, password, confirmPassword } = await req.json();

    // 先检查配置中是否允许注册（在验证输入之前）
    try {
      const config = await getConfig();
      const allowRegister = config.UserConfig?.AllowRegister !== false; // 默认允许注册

      if (!allowRegister) {
        return NextResponse.json(
          { error: '管理员已关闭用户注册功能' },
          { status: 403 },
        );
      }
    } catch (err) {
      console.error('检查注册配置失败', err);
      return NextResponse.json(
        { error: '注册失败，请稍后重试' },
        { status: 500 },
      );
    }

    // 验证输入
    if (!username || typeof username !== 'string' || username.trim() === '') {
      return NextResponse.json({ error: '用户名不能为空' }, { status: 400 });
    }

    if (!password || typeof password !== 'string') {
      return NextResponse.json({ error: '密码不能为空' }, { status: 400 });
    }

    if (password !== confirmPassword) {
      return NextResponse.json(
        { error: '两次输入的密码不一致' },
        { status: 400 },
      );
    }

    if (password.length < 8) {
      return NextResponse.json({ error: '密码长度至少8位' }, { status: 400 });
    }

    // 检查是否与管理员用户名冲突
    if (username === process.env.USERNAME) {
      return NextResponse.json({ error: '该用户名已被使用' }, { status: 400 });
    }

    // 检查用户名格式（只允许字母数字和下划线）
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return NextResponse.json(
        { error: '用户名只能包含字母、数字和下划线，长度3-20位' },
        { status: 400 },
      );
    }

    try {
      // 检查用户是否已存在
      const userExists = await db.checkUserExist(username);
      if (userExists) {
        return NextResponse.json(
          { error: '该用户名已被注册' },
          { status: 400 },
        );
      }

      // 原子注册用户（SET NX 防止并发同名注册覆写密码）
      try {
        await db.registerUser(username, password);
      } catch (registerErr) {
        if (registerErr instanceof UserAlreadyExistsError) {
          return NextResponse.json(
            { error: '该用户名已被注册' },
            { status: 400 },
          );
        }
        throw registerErr;
      }

      // 串行读改写最新配置，防止并发注册互相覆盖 admin:config
      await mutateAdminConfig((config) => {
        if (config.UserConfig.Users.some((u) => u.username === username)) {
          return;
        }
        const newUser: AdminConfig['UserConfig']['Users'][number] = {
          username: username,
          role: 'user' as const,
          createdAt: Date.now(), // 设置注册时间戳
        };

        if (DEFAULT_USER_GROUP) {
          if (!config.UserConfig.Tags) {
            config.UserConfig.Tags = [];
          }

          const defaultGroupExists = config.UserConfig.Tags.some(
            (tag) => tag.name === DEFAULT_USER_GROUP,
          );

          if (!defaultGroupExists) {
            config.UserConfig.Tags.push({
              name: DEFAULT_USER_GROUP,
              enabledApis: [],
            });
          }

          newUser.tags = [DEFAULT_USER_GROUP];
        }

        config.UserConfig.Users.push(newUser);
      });
      clearConfigCache();

      // 注册成功后自动登录（统一写入 user_auth）
      const response = NextResponse.json({
        ok: true,
        message: '注册成功，已自动登录',
      });

      const cookieValue = await generateAuthCookie(username, 'user');
      response.cookies.set(
        AUTH_COOKIE_NAME,
        cookieValue,
        getAuthCookieOptions(req),
      );

      return response;
    } catch (err) {
      console.error('注册用户失败', err);
      return NextResponse.json(
        { error: '注册失败，请稍后重试' },
        { status: 500 },
      );
    }
  } catch (error) {
    console.error('注册接口异常', error);
    return NextResponse.json({ error: '服务器错误' }, { status: 500 });
  }
}
