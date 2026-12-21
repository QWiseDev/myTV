import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import type { HeroBannerItem } from '@/lib/admin.types';
import { requireAdmin } from '@/lib/admin-auth';
import { clearConfigCache, mutateAdminConfig } from '@/lib/config';
import {
  type HeroBannerInput,
  MAX_HERO_BANNERS,
  normalizeHeroBannerInput,
} from '@/lib/hero-banner';

type Action = 'add' | 'update' | 'enable' | 'disable' | 'delete' | 'sort';

const VALID_ACTIONS: readonly Action[] = [
  'add',
  'update',
  'enable',
  'disable',
  'delete',
  'sort',
];

function createBannerId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return `banner_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `banner_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function safeRevalidateHome(): void {
  try {
    revalidatePath('/');
  } catch {
    // 单元测试或非请求作用域中忽略
  }
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin.response) return admin.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: '参数格式错误' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
  }

  const action = body.action as Action | undefined;
  if (!action || !VALID_ACTIONS.includes(action)) {
    return NextResponse.json({ error: '未知操作类型' }, { status: 400 });
  }

  try {
    let validationError: { status: number; message: string } | null = null;
    let createdOrUpdated: HeroBannerItem | undefined;
    let latestBanners: HeroBannerItem[] = [];

    const updatedConfig = await mutateAdminConfig((config) => {
      validationError = null;
      createdOrUpdated = undefined;
      if (!Array.isArray(config.HeroBannerConfig)) {
        config.HeroBannerConfig = [];
      }
      const list = config.HeroBannerConfig;

      switch (action) {
        case 'add': {
          if (list.length >= MAX_HERO_BANNERS) {
            validationError = {
              status: 400,
              message: `最多支持配置 ${MAX_HERO_BANNERS} 个自定义 Banner`,
            };
            return;
          }
          const normalized = normalizeHeroBannerInput(body as HeroBannerInput);
          if (!normalized.ok) {
            validationError = { status: 400, message: normalized.error };
            return;
          }
          const newItem: HeroBannerItem = {
            id: createBannerId(),
            ...normalized.value,
          };
          list.push(newItem);
          createdOrUpdated = newItem;
          break;
        }
        case 'update': {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) {
            validationError = { status: 400, message: '缺少 Banner ID' };
            return;
          }
          const idx = list.findIndex((item) => item.id === id);
          if (idx === -1) {
            validationError = { status: 404, message: 'Banner 不存在' };
            return;
          }
          const normalized = normalizeHeroBannerInput({
            ...(body as HeroBannerInput),
            disabled:
              body.disabled === undefined ? list[idx].disabled : body.disabled,
          });
          if (!normalized.ok) {
            validationError = { status: 400, message: normalized.error };
            return;
          }
          const updatedItem: HeroBannerItem = {
            id,
            ...normalized.value,
          };
          list[idx] = updatedItem;
          createdOrUpdated = updatedItem;
          break;
        }
        case 'enable':
        case 'disable': {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) {
            validationError = { status: 400, message: '缺少 Banner ID' };
            return;
          }
          const target = list.find((item) => item.id === id);
          if (!target) {
            validationError = { status: 404, message: 'Banner 不存在' };
            return;
          }
          target.disabled = action === 'disable';
          createdOrUpdated = target;
          break;
        }
        case 'delete': {
          const id = typeof body.id === 'string' ? body.id.trim() : '';
          if (!id) {
            validationError = { status: 400, message: '缺少 Banner ID' };
            return;
          }
          const idx = list.findIndex((item) => item.id === id);
          if (idx === -1) {
            validationError = { status: 404, message: 'Banner 不存在' };
            return;
          }
          list.splice(idx, 1);
          break;
        }
        case 'sort': {
          const order = body.order;
          if (!Array.isArray(order)) {
            validationError = { status: 400, message: '排序列表格式错误' };
            return;
          }
          const byId = new Map(list.map((item) => [item.id, item]));
          const reordered: HeroBannerItem[] = [];
          for (const rawId of order) {
            if (typeof rawId !== 'string') continue;
            const found = byId.get(rawId);
            if (found) {
              reordered.push(found);
              byId.delete(rawId);
            }
          }
          for (const item of list) {
            if (byId.has(item.id)) {
              reordered.push(item);
            }
          }
          config.HeroBannerConfig = reordered;
          break;
        }
      }
    });

    if (validationError !== null) {
      const err = validationError as { status: number; message: string };
      return NextResponse.json({ error: err.message }, { status: err.status });
    }

    latestBanners = updatedConfig.HeroBannerConfig ?? [];
    clearConfigCache();
    safeRevalidateHome();

    return NextResponse.json(
      {
        ok: true,
        item: createdOrUpdated,
        banners: latestBanners,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (error) {
    console.error('首页 Banner 配置操作失败:', error);
    return NextResponse.json(
      {
        error: '首页 Banner 配置操作失败',
        details: (error as Error).message,
      },
      { status: 500 },
    );
  }
}
