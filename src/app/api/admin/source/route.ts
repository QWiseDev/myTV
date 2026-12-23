/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';
import { db } from '@/lib/db';
import { clearSearchCache } from '@/lib/search-cache';
import { resetSiteHealth } from '@/lib/site-health';

// 强制动态渲染，避免在构建时预生成
// 支持的操作类型
type Action =
  | 'add'
  | 'disable'
  | 'enable'
  | 'delete'
  | 'sort'
  | 'batch_disable'
  | 'batch_enable'
  | 'batch_delete';

interface BaseBody {
  action?: Action;
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    if ('response' in admin) return admin.response;

    const body = (await request.json()) as BaseBody & Record<string, any>;
    const { action } = body;

    // 基础校验
    const ACTIONS: Action[] = [
      'add',
      'disable',
      'enable',
      'delete',
      'sort',
      'batch_disable',
      'batch_enable',
      'batch_delete',
    ];
    if (!action || !ACTIONS.includes(action)) {
      return NextResponse.json({ error: '参数格式错误' }, { status: 400 });
    }

    let validationError: { status: number; message: string } | null = null;
    let keysToResetHealth: string[] = [];
    let keysToClearSearch: string[] = [];

    await mutateAdminConfig((adminConfig) => {
      validationError = null;
      keysToResetHealth = [];
      keysToClearSearch = [];

      switch (action) {
        case 'add': {
          const { key, name, api, detail, adult, disabled } = body as {
            key?: string;
            name?: string;
            api?: string;
            detail?: string;
            adult?: boolean;
            disabled?: boolean;
          };
          if (!key || !name || !api) {
            validationError = { status: 400, message: '缺少必要参数' };
            return;
          }
          try {
            const parsedApi = new URL(api);
            if (
              parsedApi.protocol !== 'http:' &&
              parsedApi.protocol !== 'https:'
            ) {
              validationError = {
                status: 400,
                message: '接口地址仅支持 HTTP/HTTPS 协议',
              };
              return;
            }
          } catch {
            validationError = { status: 400, message: '接口地址格式不正确' };
            return;
          }
          if (adminConfig.SourceConfig.some((s) => s.key === key)) {
            validationError = { status: 400, message: '该源已存在' };
            return;
          }
          adminConfig.SourceConfig.push({
            key,
            name,
            api,
            detail,
            from: 'custom',
            disabled: Boolean(disabled),
            adult: Boolean(adult),
          });
          keysToResetHealth.push(key);
          keysToClearSearch.push(key);
          break;
        }
        case 'disable': {
          const { key } = body as { key?: string };
          if (!key) {
            validationError = { status: 400, message: '缺少 key 参数' };
            return;
          }
          const entry = adminConfig.SourceConfig.find((s) => s.key === key);
          if (!entry) {
            validationError = { status: 404, message: '源不存在' };
            return;
          }
          entry.disabled = true;
          keysToClearSearch.push(key);
          break;
        }
        case 'enable': {
          const { key } = body as { key?: string };
          if (!key) {
            validationError = { status: 400, message: '缺少 key 参数' };
            return;
          }
          const entry = adminConfig.SourceConfig.find((s) => s.key === key);
          if (!entry) {
            validationError = { status: 404, message: '源不存在' };
            return;
          }
          entry.disabled = false;
          keysToResetHealth.push(key);
          keysToClearSearch.push(key);
          break;
        }
        case 'delete': {
          const { key } = body as { key?: string };
          if (!key) {
            validationError = { status: 400, message: '缺少 key 参数' };
            return;
          }
          const idx = adminConfig.SourceConfig.findIndex((s) => s.key === key);
          if (idx === -1) {
            validationError = { status: 404, message: '源不存在' };
            return;
          }
          const entry = adminConfig.SourceConfig[idx];
          if (entry.from === 'config') {
            validationError = { status: 400, message: '该源不可删除' };
            return;
          }
          adminConfig.SourceConfig.splice(idx, 1);

          if (adminConfig.UserConfig.Tags) {
            adminConfig.UserConfig.Tags.forEach((tag) => {
              if (tag.enabledApis) {
                tag.enabledApis = tag.enabledApis.filter((api) => api !== key);
              }
            });
          }

          adminConfig.UserConfig.Users.forEach((user) => {
            if (user.enabledApis) {
              user.enabledApis = user.enabledApis.filter((api) => api !== key);
            }
          });
          keysToResetHealth.push(key);
          keysToClearSearch.push(key);
          break;
        }
        case 'batch_disable': {
          const { keys } = body as { keys?: string[] };
          if (!Array.isArray(keys) || keys.length === 0) {
            validationError = { status: 400, message: '缺少 keys 参数或为空' };
            return;
          }
          keys.forEach((key) => {
            const entry = adminConfig.SourceConfig.find((s) => s.key === key);
            if (entry) {
              entry.disabled = true;
              keysToClearSearch.push(key);
            }
          });
          break;
        }
        case 'batch_enable': {
          const { keys } = body as { keys?: string[] };
          if (!Array.isArray(keys) || keys.length === 0) {
            validationError = { status: 400, message: '缺少 keys 参数或为空' };
            return;
          }
          keys.forEach((key) => {
            const entry = adminConfig.SourceConfig.find((s) => s.key === key);
            if (entry) {
              entry.disabled = false;
              keysToResetHealth.push(key);
              keysToClearSearch.push(key);
            }
          });
          break;
        }
        case 'batch_delete': {
          const { keys } = body as { keys?: string[] };
          if (!Array.isArray(keys) || keys.length === 0) {
            validationError = { status: 400, message: '缺少 keys 参数或为空' };
            return;
          }
          const keysToDelete = keys.filter((key) => {
            const entry = adminConfig.SourceConfig.find((s) => s.key === key);
            return entry && entry.from !== 'config';
          });

          keysToDelete.forEach((key) => {
            const idx = adminConfig.SourceConfig.findIndex(
              (s) => s.key === key,
            );
            if (idx !== -1) {
              adminConfig.SourceConfig.splice(idx, 1);
              keysToResetHealth.push(key);
              keysToClearSearch.push(key);
            }
          });

          if (keysToDelete.length > 0) {
            if (adminConfig.UserConfig.Tags) {
              adminConfig.UserConfig.Tags.forEach((tag) => {
                if (tag.enabledApis) {
                  tag.enabledApis = tag.enabledApis.filter(
                    (api) => !keysToDelete.includes(api),
                  );
                }
              });
            }

            adminConfig.UserConfig.Users.forEach((user) => {
              if (user.enabledApis) {
                user.enabledApis = user.enabledApis.filter(
                  (api) => !keysToDelete.includes(api),
                );
              }
            });
          }
          break;
        }
        case 'sort': {
          const { order } = body as { order?: string[] };
          if (!Array.isArray(order)) {
            validationError = { status: 400, message: '排序列表格式错误' };
            return;
          }
          const map = new Map(adminConfig.SourceConfig.map((s) => [s.key, s]));
          const newList: typeof adminConfig.SourceConfig = [];
          order.forEach((k) => {
            const item = map.get(k);
            if (item) {
              newList.push(item);
              map.delete(k);
            }
          });
          adminConfig.SourceConfig.forEach((item) => {
            if (map.has(item.key)) newList.push(item);
          });
          adminConfig.SourceConfig = newList;
          break;
        }
        default:
          validationError = { status: 400, message: '未知操作' };
      }
    });

    if (validationError !== null) {
      const err = validationError as { status: number; message: string };
      return NextResponse.json({ error: err.message }, { status: err.status });
    }

    keysToResetHealth.forEach((key) => resetSiteHealth(key));
    keysToClearSearch.forEach((key) => clearSearchCache(key));

    // 清除配置缓存，强制下次重新从数据库读取
    clearConfigCache();

    // 源启用/禁用/删除变动可能影响访客源，清理访客首页聚合缓存让变更立即生效
    if (action !== 'sort') {
      await db.deleteCache?.('guest-home-rows').catch(() => undefined);
    }

    return NextResponse.json(
      { ok: true, configChanged: true },
      {
        headers: {
          'Cache-Control': 'no-store',
          'X-Config-Changed': 'true', // 通知前端配置已变更
        },
      },
    );
  } catch (error) {
    console.error('视频源管理操作失败:', error);
    return NextResponse.json(
      {
        error: '视频源管理操作失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
