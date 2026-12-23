/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';

// 强制动态渲染，避免在构建时预生成
// 支持的操作类型
type Action = 'add' | 'disable' | 'enable' | 'delete' | 'sort';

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
    const ACTIONS: Action[] = ['add', 'disable', 'enable', 'delete', 'sort'];
    if (!action || !ACTIONS.includes(action)) {
      return NextResponse.json({ error: '参数格式错误' }, { status: 400 });
    }

    let validationError: { status: number; message: string } | null = null;

    await mutateAdminConfig((adminConfig) => {
      validationError = null;
      switch (action) {
        case 'add': {
          const { name, type, query } = body as {
            name?: string;
            type?: 'movie' | 'tv';
            query?: string;
          };
          if (!name || !type || !query) {
            validationError = { status: 400, message: '缺少必要参数' };
            return;
          }
          if (
            adminConfig.CustomCategories.some(
              (c) => c.query === query && c.type === type,
            )
          ) {
            validationError = { status: 400, message: '该分类已存在' };
            return;
          }
          adminConfig.CustomCategories.push({
            name,
            type,
            query,
            from: 'custom',
            disabled: false,
          });
          break;
        }
        case 'disable': {
          const { query, type } = body as {
            query?: string;
            type?: 'movie' | 'tv';
          };
          if (!query || !type) {
            validationError = {
              status: 400,
              message: '缺少 query 或 type 参数',
            };
            return;
          }
          const entry = adminConfig.CustomCategories.find(
            (c) => c.query === query && c.type === type,
          );
          if (!entry) {
            validationError = { status: 404, message: '分类不存在' };
            return;
          }
          entry.disabled = true;
          break;
        }
        case 'enable': {
          const { query, type } = body as {
            query?: string;
            type?: 'movie' | 'tv';
          };
          if (!query || !type) {
            validationError = {
              status: 400,
              message: '缺少 query 或 type 参数',
            };
            return;
          }
          const entry = adminConfig.CustomCategories.find(
            (c) => c.query === query && c.type === type,
          );
          if (!entry) {
            validationError = { status: 404, message: '分类不存在' };
            return;
          }
          entry.disabled = false;
          break;
        }
        case 'delete': {
          const { query, type } = body as {
            query?: string;
            type?: 'movie' | 'tv';
          };
          if (!query || !type) {
            validationError = {
              status: 400,
              message: '缺少 query 或 type 参数',
            };
            return;
          }
          const idx = adminConfig.CustomCategories.findIndex(
            (c) => c.query === query && c.type === type,
          );
          if (idx === -1) {
            validationError = { status: 404, message: '分类不存在' };
            return;
          }
          const entry = adminConfig.CustomCategories[idx];
          if (entry.from === 'config') {
            validationError = { status: 400, message: '该分类不可删除' };
            return;
          }
          adminConfig.CustomCategories.splice(idx, 1);
          break;
        }
        case 'sort': {
          const { order } = body as { order?: string[] };
          if (!Array.isArray(order)) {
            validationError = { status: 400, message: '排序列表格式错误' };
            return;
          }
          const map = new Map(
            adminConfig.CustomCategories.map((c) => [
              `${c.query}:${c.type}`,
              c,
            ]),
          );
          const newList: typeof adminConfig.CustomCategories = [];
          order.forEach((key) => {
            const item = map.get(key);
            if (item) {
              newList.push(item);
              map.delete(key);
            }
          });
          adminConfig.CustomCategories.forEach((item) => {
            if (map.has(`${item.query}:${item.type}`)) newList.push(item);
          });
          adminConfig.CustomCategories = newList;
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

    // 清除配置缓存，强制下次重新从数据库读取
    clearConfigCache();

    return NextResponse.json(
      { ok: true },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (error) {
    console.error('分类管理操作失败:', error);
    return NextResponse.json(
      {
        error: '分类管理操作失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
