import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

interface VirtualGridProps<T> {
  items: T[];
  ariaLabel?: string;
  /** 需要居中的项在当前显示顺序中的索引，-1 表示当前页无选中项 */
  centerIndex?: number;
  itemHeight: number;
  gap: number;
  /** 固定列数（如爱奇艺的 5 列）；不传则按 minItemWidth 随容器宽度自适应 */
  columns?: number;
  /** 单个 item 的最小宽度（px），仅在未指定 columns 时用于自适应 */
  minItemWidth?: number;
  renderItem: (item: T, index: number) => React.ReactNode;
  overscan?: number;
}

/**
 * 虚拟滚动网格：只渲染可视区内的行。
 * 高度由父容器（flex-1 min-h-0）决定，不依赖固定数值。
 */
export function VirtualGrid<T>({
  items,
  ariaLabel,
  centerIndex,
  itemHeight,
  gap,
  columns: columnsProp,
  minItemWidth,
  renderItem,
  overscan = 3,
}: VirtualGridProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  // 监听容器宽高变化，动态计算列数与可视高度（无 ResizeObserver 的环境跳过）
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const update = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      setContainerSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // 容器宽度未测量到时（jsdom/首帧）用合理兜底值，真实浏览器由 ResizeObserver 校正
  const effectiveWidth = containerSize.width || 400;
  const columns =
    columnsProp ??
    Math.max(
      1,
      Math.floor((effectiveWidth + gap) / ((minItemWidth ?? 64) + gap)),
    );

  const rowHeight = itemHeight + gap;
  const totalRows = Math.ceil(items.length / columns);
  const totalHeight = totalRows * rowHeight;

  // 目标行可能还未渲染，按行高直接定位，并同步虚拟网格的可见范围。
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (
      !container ||
      !containerSize.height ||
      centerIndex === undefined ||
      centerIndex < 0 ||
      centerIndex >= items.length
    )
      return;

    const row = Math.floor(centerIndex / columns);
    const top = row * rowHeight + (itemHeight - containerSize.height) / 2;
    const maxTop = container.scrollHeight - containerSize.height;
    container.scrollTop = Math.max(0, Math.min(top, maxTop));
    setScrollTop(container.scrollTop);
  }, [
    centerIndex,
    columns,
    containerSize.height,
    itemHeight,
    items.length,
    rowHeight,
  ]);

  const visibleHeight = containerSize.height || 600;
  const startRow = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const endRow = Math.min(
    totalRows,
    Math.ceil((scrollTop + visibleHeight) / rowHeight) + overscan,
  );

  const visibleItems = items.slice(startRow * columns, endRow * columns);

  const handleScroll = useCallback((e: Event) => {
    const target = e.target as HTMLDivElement;
    setScrollTop(target.scrollTop);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, [handleScroll]);

  return (
    <div
      ref={containerRef}
      role={ariaLabel ? 'region' : undefined}
      aria-label={ariaLabel}
      className='overflow-y-auto max-md:max-h-[50svh] md:flex-1 md:min-h-0 content-start pb-4'
      style={{ containerType: 'inline-size' }}
    >
      <div style={{ height: totalHeight, position: 'relative' }}>
        <div
          style={{
            position: 'absolute',
            top: startRow * rowHeight,
            left: 0,
            right: 0,
            display: 'grid',
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: `${gap}px`,
          }}
        >
          {visibleItems.map((item, index) =>
            renderItem(item, startRow * columns + index),
          )}
        </div>
      </div>
    </div>
  );
}
