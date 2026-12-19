const MAX_DANMU_ITEMS = 20_000;
export const REDUCED_DANMU_LIMIT = 5_000;
export const MAX_DANMU_INPUT_ITEMS = 50_000;

export function getDanmuLimit(params: URLSearchParams) {
  return params.get('limit') === String(REDUCED_DANMU_LIMIT)
    ? REDUCED_DANMU_LIMIT
    : MAX_DANMU_ITEMS;
}

// 从整个序列等距取样并保留首尾。用于原始数据的解析预算，以及按时间排序后的展示预算。
export function sampleDanmuItems<T>(items: T[], limit = MAX_DANMU_ITEMS): T[] {
  if (items.length <= limit) return items;
  const last = items.length - 1;
  return Array.from(
    { length: limit },
    (_, i) => items[Math.round((i * last) / (limit - 1))],
  );
}
