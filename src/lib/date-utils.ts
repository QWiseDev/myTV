/**
 * 日期工具函数
 */

/** 将时间戳或 Date 转换为 YYYY-MM-DD 字符串 */
export function toDateKey(timestamp: number | Date = Date.now()): string {
  return new Date(timestamp).toISOString().split('T')[0];
}

// 播放统计使用北京时间自然日，滚动活跃窗口仍按经过的小时数计算。
const DAY_MS = 86_400_000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export function statsDateKey(timestamp: number): string {
  return toDateKey(timestamp + BEIJING_OFFSET_MS);
}

export function calculateRegistrationDays(
  startDate: number,
  now = Date.now(),
): number {
  if (!startDate || startDate <= 0) return 0;
  const today = Math.floor((now + BEIJING_OFFSET_MS) / DAY_MS);
  const firstDay = Math.floor((startDate + BEIJING_OFFSET_MS) / DAY_MS);
  return Math.max(1, today - firstDay + 1);
}
