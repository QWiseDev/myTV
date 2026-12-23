/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { UserAlreadyExistsError } from '@/lib/storage-shared';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const MIN_PASSWORD_LENGTH = 8;

// 强制动态渲染，避免在构建时预生成
// 支持的操作类型
const ACTIONS = [
  'add',
  'ban',
  'unban',
  'setAdmin',
  'cancelAdmin',
  'changePassword',
  'deleteUser',
  'updateUserApis',
  'userGroup',
  'updateUserGroups',
  'batchUpdateUserGroups',
] as const;

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;

    const username = admin.username;
    const operatorRole = admin.role;
    const adminConfig = admin.config;

    const body = await request.json();

    const {
      targetUsername, // 目标用户名
      targetPassword, // 目标用户密码（仅在添加用户时需要）
      action,
    } = body as {
      targetUsername?: string;
      targetPassword?: string;
      action?: (typeof ACTIONS)[number];
    };

    if (!action || !ACTIONS.includes(action)) {
      return NextResponse.json({ error: '参数格式错误' }, { status: 400 });
    }

    // 用户组操作和批量操作不需要targetUsername
    if (
      !targetUsername &&
      !['userGroup', 'batchUpdateUserGroups'].includes(action)
    ) {
      return NextResponse.json({ error: '缺少目标用户名' }, { status: 400 });
    }

    if (
      action !== 'changePassword' &&
      action !== 'deleteUser' &&
      action !== 'updateUserApis' &&
      action !== 'userGroup' &&
      action !== 'updateUserGroups' &&
      action !== 'batchUpdateUserGroups' &&
      username === targetUsername
    ) {
      return NextResponse.json(
        { error: '无法对自己进行此操作' },
        { status: 400 },
      );
    }

    // 查找目标用户条目（用户组操作和批量操作不需要）
    let targetEntry: any = null;
    let isTargetAdmin = false;

    if (
      !['userGroup', 'batchUpdateUserGroups'].includes(action) &&
      targetUsername
    ) {
      targetEntry = adminConfig.UserConfig.Users.find(
        (u) => u.username === targetUsername,
      );

      if (
        targetEntry &&
        targetEntry.role === 'owner' &&
        !['changePassword', 'updateUserApis', 'updateUserGroups'].includes(
          action,
        )
      ) {
        return NextResponse.json({ error: '无法操作站长' }, { status: 400 });
      }

      // 权限校验逻辑：站长与管理员均属于特权目标，非站长管理员不可操作站长或其他管理员
      isTargetAdmin =
        targetEntry?.role === 'admin' || targetEntry?.role === 'owner';
    }

    // 先执行外部用户库副作用（注册/改密/删号），再在 mutateAdminConfig 原子 CAS 回调内写入配置
    const nowTs = Date.now();
    let pendingUserMutation: ((config: typeof adminConfig) => void) | null =
      null;

    switch (action) {
      case 'add': {
        if (!targetUsername || !USERNAME_PATTERN.test(targetUsername)) {
          return NextResponse.json(
            { error: '用户名只能包含3-20位字母、数字或下划线' },
            { status: 400 },
          );
        }
        if (targetEntry || (await db.checkUserExist(targetUsername))) {
          return NextResponse.json({ error: '用户已存在' }, { status: 400 });
        }
        if (
          !targetPassword ||
          typeof targetPassword !== 'string' ||
          targetPassword.length < MIN_PASSWORD_LENGTH
        ) {
          return NextResponse.json(
            { error: `密码长度不能少于 ${MIN_PASSWORD_LENGTH} 位` },
            { status: 400 },
          );
        }
        try {
          await db.registerUser(targetUsername, targetPassword);
        } catch (registerErr) {
          if (registerErr instanceof UserAlreadyExistsError) {
            return NextResponse.json({ error: '用户已存在' }, { status: 400 });
          }
          throw registerErr;
        }

        const { userGroup } = body as { userGroup?: string };
        const newUser: any = {
          username: targetUsername,
          role: 'user',
          createdAt: nowTs,
        };
        if (userGroup && userGroup.trim()) {
          newUser.tags = [userGroup];
        }

        pendingUserMutation = (cfg) => {
          if (
            !cfg.UserConfig.Users.some((u) => u.username === targetUsername)
          ) {
            cfg.UserConfig.Users.push({ ...newUser });
          }
        };
        break;
      }
      case 'ban': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (isTargetAdmin && operatorRole !== 'owner') {
          return NextResponse.json(
            { error: '仅站长可封禁管理员' },
            { status: 403 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (entry) {
            entry.banned = true;
            entry.tokenInvalidBefore = nowTs;
          }
        };
        break;
      }
      case 'unban': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (isTargetAdmin && operatorRole !== 'owner') {
          return NextResponse.json(
            { error: '仅站长可操作管理员' },
            { status: 403 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (entry) {
            entry.banned = false;
          }
        };
        break;
      }
      case 'setAdmin': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (targetEntry.role === 'admin') {
          return NextResponse.json(
            { error: '该用户已是管理员' },
            { status: 400 },
          );
        }
        if (operatorRole !== 'owner') {
          return NextResponse.json(
            { error: '仅站长可设置管理员' },
            { status: 403 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (entry) entry.role = 'admin';
        };
        break;
      }
      case 'cancelAdmin': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (targetEntry.role !== 'admin') {
          return NextResponse.json(
            { error: '目标用户不是管理员' },
            { status: 400 },
          );
        }
        if (operatorRole !== 'owner') {
          return NextResponse.json(
            { error: '仅站长可取消管理员' },
            { status: 403 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (entry) entry.role = 'user';
        };
        break;
      }
      case 'changePassword': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (
          !targetPassword ||
          typeof targetPassword !== 'string' ||
          targetPassword.length < MIN_PASSWORD_LENGTH
        ) {
          return NextResponse.json(
            { error: `密码长度不能少于 ${MIN_PASSWORD_LENGTH} 位` },
            { status: 400 },
          );
        }
        if (targetEntry.role === 'owner') {
          return NextResponse.json(
            { error: '无法修改站长密码' },
            { status: 403 },
          );
        }
        if (
          isTargetAdmin &&
          operatorRole !== 'owner' &&
          username !== targetUsername
        ) {
          return NextResponse.json(
            { error: '仅站长可修改其他管理员密码' },
            { status: 403 },
          );
        }

        await db.changePassword(targetUsername!, targetPassword);
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (entry) entry.tokenInvalidBefore = nowTs;
        };
        break;
      }
      case 'deleteUser': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        if (username === targetUsername) {
          return NextResponse.json({ error: '不能删除自己' }, { status: 400 });
        }
        if (isTargetAdmin && operatorRole !== 'owner') {
          return NextResponse.json(
            { error: '仅站长可删除管理员' },
            { status: 403 },
          );
        }

        await db.deleteUser(targetUsername!);
        pendingUserMutation = (cfg) => {
          const userIndex = cfg.UserConfig.Users.findIndex(
            (u) => u.username === targetUsername,
          );
          if (userIndex > -1) {
            cfg.UserConfig.Users.splice(userIndex, 1);
          }
        };
        break;
      }
      case 'updateUserApis': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        const { enabledApis } = body as { enabledApis?: string[] };
        if (
          isTargetAdmin &&
          operatorRole !== 'owner' &&
          username !== targetUsername
        ) {
          return NextResponse.json(
            { error: '仅站长可配置其他管理员的采集源' },
            { status: 403 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (!entry) return;
          if (enabledApis && enabledApis.length > 0) {
            entry.enabledApis = enabledApis;
          } else {
            delete entry.enabledApis;
          }
        };
        break;
      }
      case 'userGroup': {
        const { groupAction, groupName, enabledApis } = body as {
          groupAction: 'add' | 'edit' | 'delete';
          groupName: string;
          enabledApis?: string[];
        };

        if (!['add', 'edit', 'delete'].includes(groupAction)) {
          return NextResponse.json(
            { error: '未知的用户组操作' },
            { status: 400 },
          );
        }

        let groupErr: { status: number; message: string } | null = null;
        await mutateAdminConfig((cfg) => {
          groupErr = null;
          if (!cfg.UserConfig.Tags) {
            cfg.UserConfig.Tags = [];
          }
          if (groupAction === 'add') {
            if (cfg.UserConfig.Tags.find((t) => t.name === groupName)) {
              groupErr = { status: 400, message: '用户组已存在' };
              return;
            }
            cfg.UserConfig.Tags.push({
              name: groupName,
              enabledApis: enabledApis || [],
            });
          } else if (groupAction === 'edit') {
            const groupIndex = cfg.UserConfig.Tags.findIndex(
              (t) => t.name === groupName,
            );
            if (groupIndex === -1) {
              groupErr = { status: 404, message: '用户组不存在' };
              return;
            }
            cfg.UserConfig.Tags[groupIndex].enabledApis = enabledApis || [];
          } else if (groupAction === 'delete') {
            const groupIndex = cfg.UserConfig.Tags.findIndex(
              (t) => t.name === groupName,
            );
            if (groupIndex === -1) {
              groupErr = { status: 404, message: '用户组不存在' };
              return;
            }
            cfg.UserConfig.Users.forEach((user) => {
              if (user.tags && user.tags.includes(groupName)) {
                user.tags = user.tags.filter((tag) => tag !== groupName);
                if (user.tags.length === 0) {
                  delete user.tags;
                }
              }
            });
            cfg.UserConfig.Tags.splice(groupIndex, 1);
          }
        });
        if (groupErr !== null) {
          const err = groupErr as { status: number; message: string };
          return NextResponse.json(
            { error: err.message },
            { status: err.status },
          );
        }
        break;
      }
      case 'updateUserGroups': {
        if (!targetEntry) {
          return NextResponse.json(
            { error: '目标用户不存在' },
            { status: 404 },
          );
        }
        const { userGroups } = body as { userGroups: string[] };
        if (
          isTargetAdmin &&
          operatorRole !== 'owner' &&
          username !== targetUsername
        ) {
          return NextResponse.json(
            { error: '仅站长可配置其他管理员的用户组' },
            { status: 400 },
          );
        }
        pendingUserMutation = (cfg) => {
          const entry = cfg.UserConfig.Users.find(
            (u) => u.username === targetUsername,
          );
          if (!entry) return;
          if (userGroups && userGroups.length > 0) {
            entry.tags = userGroups;
          } else {
            delete entry.tags;
          }
        };
        break;
      }
      case 'batchUpdateUserGroups': {
        const { usernames, userGroups } = body as {
          usernames: string[];
          userGroups: string[];
        };
        if (!usernames || !Array.isArray(usernames) || usernames.length === 0) {
          return NextResponse.json(
            { error: '缺少用户名列表' },
            { status: 400 },
          );
        }
        if (operatorRole !== 'owner') {
          for (const targetUsername of usernames) {
            const targetUser = adminConfig.UserConfig.Users.find(
              (u) => u.username === targetUsername,
            );
            if (
              targetUser &&
              (targetUser.role === 'admin' || targetUser.role === 'owner') &&
              targetUsername !== username
            ) {
              return NextResponse.json(
                { error: `管理员无法操作站长或其他管理员 ${targetUsername}` },
                { status: 400 },
              );
            }
          }
        }
        pendingUserMutation = (cfg) => {
          for (const targetUsername of usernames) {
            const targetUser = cfg.UserConfig.Users.find(
              (u) => u.username === targetUsername,
            );
            if (targetUser) {
              if (userGroups && userGroups.length > 0) {
                targetUser.tags = userGroups;
              } else {
                delete targetUser.tags;
              }
            }
          }
        };
        break;
      }
      default:
        return NextResponse.json({ error: '未知操作' }, { status: 400 });
    }

    if (pendingUserMutation) {
      await mutateAdminConfig(pendingUserMutation);
    }

    // 清除配置缓存，强制下次重新从数据库读取
    clearConfigCache();

    return NextResponse.json(
      { ok: true },
      {
        headers: {
          'Cache-Control': 'no-store', // 管理员配置不缓存
        },
      },
    );
  } catch (error) {
    console.error('用户管理操作失败:', error);
    return NextResponse.json(
      {
        error: '用户管理操作失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
