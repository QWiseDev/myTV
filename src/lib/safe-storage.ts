/**
 * 解析 JSON 字符串，任何失败（raw 为空、解析报错、解析结果为 null）都返回 fallback。
 * 需要 null 作为合法值的调用方请使用 `safeJsonParse<T | null>` 的泛型形式自行处理。
 */
export function safeJsonParse<T>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}
