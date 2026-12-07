import type { PlayRecord, PlayRecordsPage } from '@/lib/types';

export type PlayRecordsLoadError = 'initial' | 'refresh' | 'append' | null;

export type ErrorCause =
  | 'initial'
  | 'sync'
  | 'delete-verify'
  | 'clear-verify'
  | 'append'
  | null;

export const LOAD_ERROR_BY_CAUSE: Record<
  Exclude<ErrorCause, null>,
  Exclude<PlayRecordsLoadError, null>
> = {
  initial: 'initial',
  sync: 'refresh',
  'delete-verify': 'refresh',
  'clear-verify': 'refresh',
  append: 'append',
};

export const REFRESH_ERROR_CAUSES: Array<Exclude<ErrorCause, null>> = [
  'sync',
  'delete-verify',
  'clear-verify',
];

export const SYNC_DEBOUNCE_MS = 300;
export const VISIBILITY_REFRESH_MIN_HIDDEN_MS = 60_000;

export interface PageState {
  records: Record<string, PlayRecord>;
  cursor: string | null;
  /** append 请求携带的固定 includeKeys 基线，由首屏建立 */
  baseIncludeKeys: string[];
  hasMore: boolean;
}

export type ActiveRead = {
  kind: 'initial' | 'sync' | 'append' | 'revalidate';
  seq: number;
  promise: Promise<void>;
};

export type DeleteAction = {
  token: number;
  promise: Promise<void>;
};

export type ClearStatus = 'idle' | 'pending' | 'unknown';

export interface UseContinueWatchingDataOptions {
  /** 立即发起首拉，跳过 200ms idle 调度（用于播放页快速续播） */
  eager?: boolean;
  /** SSR 首屏直出的第一页记录，存在时首帧直接完成渲染且跳过初始网络拉取 */
  initialPage?: PlayRecordsPage | null;
}

/**
 * 继续观看单会话运行时状态容器：
 * 将原分散在 20+ 个独立 useRef 中的读写竞态、乐观删除屏蔽与重试队列收口为单一强类型对象。
 */
export interface ContinueWatchingRuntimeState {
  page: PageState | null;
  generation: number;
  readSeq: number;
  activeRead: ActiveRead | null;
  errorCause: ErrorCause;
  desiredKeys: string[];
  shield: Set<string>;
  deleteActions: Map<string, DeleteAction>;
  pendingVerify: Set<string>;
  confirmedMissing: Set<string>;
  failedSyncKeys: Set<string>;
  clearStatus: ClearStatus;
  clearPromise: Promise<void> | null;
  syncDebounce: ReturnType<typeof setTimeout> | null;
  cancelInitialLoad: (() => void) | null;
  appendPromise: Promise<void> | null;
  appendWanted: boolean;
  retryPromise: Promise<void> | null;
  actionToken: number;
  hiddenSince: number | null;
  dbClientPromise: Promise<typeof import('@/lib/db.client')> | null;
}

export function createContinueWatchingRuntimeState(
  initialState: PageState | null,
  desiredKeys: string[],
): ContinueWatchingRuntimeState {
  return {
    page: initialState,
    generation: 0,
    readSeq: 0,
    activeRead: null,
    errorCause: null,
    desiredKeys: normalizeKeys(desiredKeys),
    shield: new Set(),
    deleteActions: new Map(),
    pendingVerify: new Set(),
    confirmedMissing: new Set(),
    failedSyncKeys: new Set(),
    clearStatus: 'idle',
    clearPromise: null,
    syncDebounce: null,
    cancelInitialLoad: null,
    appendPromise: null,
    appendWanted: false,
    retryPromise: null,
    actionToken: 0,
    hiddenSince: null,
    dbClientPromise: null,
  };
}

export interface ContinueWatchingControllerContext {
  state: ContinueWatchingRuntimeState;
  getDbClient: () => Promise<typeof import('@/lib/db.client')>;
  setPage: (updater: (current: PageState | null) => PageState | null) => void;
  setLoadingPlayRecords: (loading: boolean) => void;
  setLoadingMorePlayRecords: (loading: boolean) => void;
  applyLoadError: (cause: ErrorCause) => void;
  filterShieldedRecords: (
    records: Record<string, PlayRecord>,
  ) => Record<string, PlayRecord>;
  cancelSyncDebounce: () => void;
}

export function debugError(...args: unknown[]): void {
  if (process.env.NODE_ENV !== 'production') {
    console.error(...args);
  }
}

export function reportActionError(message: string, error: unknown): void {
  if (process.env.NODE_ENV !== 'production') {
    console.error(message, error);
  }
}

export function normalizeKeys(keys: string[]): string[] {
  return Array.from(new Set(keys)).sort();
}

export function createInitialPageState(
  initialPage: PlayRecordsPage | null | undefined,
  desiredKeys: string[],
): PageState | null {
  if (!initialPage) {
    return null;
  }
  return {
    records: { ...initialPage.records },
    cursor: initialPage.nextCursor,
    baseIncludeKeys: normalizeKeys(desiredKeys),
    hasMore: initialPage.hasMore,
  };
}
