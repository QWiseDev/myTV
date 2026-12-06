export type Disposer = () => void;

export interface DisposableBag {
  /** 注册清理函数；若容器已释放则立即执行，避免泄漏 */
  add: (disposer: Disposer | null | undefined) => void;
  /** 按 LIFO（后进先出）顺序幂等执行全部清理函数 */
  dispose: () => void;
  readonly isDisposed: boolean;
  readonly size: number;
}

export function createDisposableBag(): DisposableBag {
  const disposers: Disposer[] = [];
  let disposed = false;

  return {
    add(disposer) {
      if (typeof disposer !== 'function') return;
      if (disposed) {
        try {
          disposer();
        } catch (error) {
          console.warn('释放已销毁容器的新增资源失败:', error);
        }
        return;
      }
      disposers.push(disposer);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      while (disposers.length > 0) {
        const fn = disposers.pop();
        if (!fn) continue;
        try {
          fn();
        } catch (error) {
          console.warn('释放播放器资源失败:', error);
        }
      }
    },
    get isDisposed() {
      return disposed;
    },
    get size() {
      return disposers.length;
    },
  };
}

type DestroyablePlayer = {
  destroy?: (removeHtml?: boolean) => unknown;
};

const playerBags = new WeakMap<object, DisposableBag>();

/**
 * 为播放器实例绑定唯一的 DisposableBag，并仅对 `destroy` 做一次幂等包装，
 * 取代在 runtimeSetup / eventBindings / UI 增强中多层覆写 `destroy` 与挂载私有属性的做法。
 */
export function attachPlayerDisposableBag(
  player: DestroyablePlayer,
): DisposableBag {
  const existing = playerBags.get(player);
  if (existing) return existing;

  const bag = createDisposableBag();
  playerBags.set(player, bag);

  if (typeof player.destroy === 'function') {
    const rawDestroy = player.destroy;
    player.destroy = function (this: unknown, removeHtml?: boolean) {
      bag.dispose();
      return rawDestroy.call(this, removeHtml);
    };
  }

  return bag;
}

/** 手动触发播放器关联的全部已注册清理函数（幂等） */
export function disposePlayerResources(
  player: DestroyablePlayer | null | undefined,
): void {
  if (!player) return;
  playerBags.get(player)?.dispose();
}
