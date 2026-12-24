'use client';

import { matchesDanmakuFilters, readDanmakuFilters } from '@/lib/danmaku';

import {
  getDanmakuVisibilityHint,
  resetDanmakuConfigInStorage,
} from './danmakuConfig';
import {
  type ArtPlayerLike,
  type DanmakuItemLike,
  type DanmakuPluginLike,
  getDanmakuPlugin,
} from './danmakuRequest';

type DanmakuQueueUpdate = { items: DanmakuItemLike[]; append: boolean };

// v5 的无参 load() 会清空屏幕，分片续载使用 load(list) 追加。
// 插件逐条异步写入，同一实例串行处理，新的整集替换可以覆盖尚未执行的更新。
const danmakuQueueUpdates = new WeakMap<
  DanmakuPluginLike,
  { next?: DanmakuQueueUpdate }
>();

function updateDanmakuQueue(
  art: ArtPlayerLike | null | undefined,
  plugin: DanmakuPluginLike,
  list: DanmakuItemLike[],
  append = false,
) {
  const active = danmakuQueueUpdates.get(plugin);
  if (active) {
    if (append && active.next) {
      active.next.items = [...active.next.items, ...list];
    } else {
      active.next = { items: list, append };
    }
    return;
  }
  const job: { next?: DanmakuQueueUpdate } = { next: { items: list, append } };
  danmakuQueueUpdates.set(plugin, job);
  void (async () => {
    while (job.next) {
      const update = job.next;
      job.next = undefined;
      try {
        if (update.append) {
          await plugin.load?.(update.items);
        } else {
          plugin.config?.({ danmuku: update.items });
          await plugin.load?.();
        }
      } catch (error) {
        if (!job.next) showDanmakuErrorNotice(art, error);
      }
    }
    danmakuQueueUpdates.delete(plugin);
  })();
}

export function clearDanmakuDisplay(
  art: ArtPlayerLike | null | undefined,
  options: { hide?: boolean } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  updateDanmakuQueue(art, plugin, []);

  if (options.hide) {
    plugin.hide?.();
  }

  return true;
}

export function renderDanmakuList(
  art: ArtPlayerLike | null | undefined,
  danmaku: DanmakuItemLike[],
  options: {
    preserveHidden?: boolean;
    showNotice?: boolean;
    append?: boolean;
  } = {},
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return false;

  const wasHidden = Boolean(plugin.isHide);
  const filters = readDanmakuFilters();
  // 插件会给传入对象写入默认时间和样式，保留会话中的原始时间和去重键。
  const visibleDanmaku = danmaku
    .filter((item) => matchesDanmakuFilters(item, filters))
    .map((item) => ({ ...item }));
  if (!options.append || visibleDanmaku.length) {
    updateDanmakuQueue(art, plugin, visibleDanmaku, options.append);
  }

  if (!options.append && (!options.preserveHidden || !wasHidden)) {
    plugin.show?.();
  }

  if (options.showNotice) {
    showDanmakuLoadNotice(art, visibleDanmaku.length);
  }

  return true;
}

export function showDanmakuLoadNotice(
  art: ArtPlayerLike | null | undefined,
  count: number,
) {
  if (!art?.notice) return;
  if (count <= 0) {
    art.notice.show = '暂无弹幕数据';
    return;
  }
  const pluginOption = getDanmakuPlugin(art)?.option as
    | { modes?: unknown; opacity?: unknown }
    | undefined;
  const visibilityHint = getDanmakuVisibilityHint(pluginOption);
  art.notice.show = visibilityHint
    ? `已加载 ${count} 条弹幕（${visibilityHint}）`
    : `已加载 ${count} 条弹幕`;
}

export function resetDanmakuDisplaySettings(
  art: ArtPlayerLike | null | undefined,
  options: { preserveHidden?: boolean } = {},
) {
  const defaults = resetDanmakuConfigInStorage();
  const plugin = getDanmakuPlugin(art);
  if (!plugin) return defaults;

  const visible = options.preserveHidden ? false : defaults.visible;
  plugin.config?.({
    ...defaults,
    visible,
  });

  // artplayer-plugin-danmuku 的 Setting 不监听 config 事件，调用 mount 触发 Setting.reset()
  // 同步刷新控制栏滑块与 $player.dataset.danmukuMode0/1/2
  const mountTarget = (plugin.option as { mount?: unknown } | undefined)?.mount;
  if (mountTarget && typeof plugin.mount === 'function') {
    try {
      plugin.mount(mountTarget);
    } catch {
      /* 挂载点未就绪时由下方 dataset 兜底 */
    }
  }

  const playerEl = art?.template?.$player;
  if (playerEl?.dataset) {
    playerEl.dataset.danmukuVisible = String(visible);
    playerEl.dataset.danmukuMode0 = 'true';
    playerEl.dataset.danmukuMode1 = 'true';
    playerEl.dataset.danmukuMode2 = 'true';
    playerEl.dataset.danmukuAntiOverlap = String(defaults.antiOverlap);
    playerEl.dataset.danmukuSyncVideo = String(defaults.synchronousPlayback);
  }

  if (visible && art?.playing && plugin.isStop !== false) {
    art.emit?.('video:playing');
  }

  return defaults;
}

export function showDanmakuErrorNotice(
  art: ArtPlayerLike | null | undefined,
  error: unknown,
) {
  if (!art?.notice) return;
  const message = error instanceof Error ? error.message : String(error);
  art.notice.show = `弹幕加载失败: ${message}`;
}

export function resetDanmakuTimeline(art: ArtPlayerLike | null | undefined) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin || plugin.isHide) return;

  plugin.reset?.();

  // 仅当插件处于停止状态（或状态未知）时重新拉起，避免重复 emit('video:playing') 叠加 rAF 循环
  if (art?.playing && plugin.isStop !== false) {
    art.emit?.('video:playing');
  }
}

export function recoverStoppedDanmaku(
  art: ArtPlayerLike | null | undefined,
  now = Date.now(),
  lastRecoverAt = 0,
  minInterval = 1000,
) {
  const plugin = getDanmakuPlugin(art);
  if (!plugin || plugin.isHide || !plugin.isStop || !art?.playing) {
    return lastRecoverAt;
  }

  if (now - lastRecoverAt < minInterval) {
    return lastRecoverAt;
  }

  art.emit?.('video:playing');
  return now;
}
