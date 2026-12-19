import type { KlmDanmuComment, KlmDanmuResponse } from './types';

function parseColor(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const raw = String(value).trim();
  // 六位纯数字也可能是十进制 RGB，只有带 # 或十六进制字母才按十六进制读。
  if (/^#?[0-9a-f]{6}$/i.test(raw) && /[#a-f]/i.test(raw)) {
    return '#' + raw.replace(/^#/, '').toUpperCase();
  }
  if (!/^[0-9]{1,8}$/.test(raw) || Number(raw) > 0xffffff) return undefined;
  return '#' + Number(raw).toString(16).padStart(6, '0').toUpperCase();
}

export function parseDanmuComment(raw: KlmDanmuComment) {
  if (!raw || typeof raw !== 'object') return null;
  const message =
    (typeof raw.m === 'string' && raw.m.trim()) ||
    (typeof raw.text === 'string' && raw.text.trim());
  if (!message) return null;
  const fields = typeof raw.p === 'string' ? raw.p.split(',') : [];
  const directTime = raw.time ?? raw.t;
  const time = fields[0]?.trim()
    ? Number(fields[0])
    : typeof directTime === 'number'
      ? directTime
      : NaN;
  if (!Number.isFinite(time) || time < 0 || time > 86400) {
    return null;
  }

  // 新版是 time,mode,color,[source]，旧版八字段及截短的 XML 是 time,mode,size,color,...。
  const legacy =
    fields.length > 4 ||
    (fields.length === 4 && /^(?:-?\d+|#[a-f\d]{6})$/i.test(fields[3].trim()));
  const color =
    parseColor(raw.color) ?? parseColor(fields[legacy ? 3 : 2]) ?? '#FFFFFF';
  const mode = Number(fields[1] ?? raw.mode);
  const directMode = !raw.p && (mode === 1 || mode === 2);
  return {
    text: message.slice(0, 1000),
    time,
    color,
    mode: directMode ? mode : mode === 5 ? 1 : mode === 4 ? 2 : 0,
  };
}

export function readCommentList(data: KlmDanmuResponse | null) {
  if (
    !data ||
    data.success === false ||
    (typeof data.errorCode === 'number' && data.errorCode !== 0)
  )
    return null;
  if (Array.isArray(data.danmuku)) return data.danmuku;
  return Array.isArray(data.comments) ? data.comments : null;
}

export function danmuItemKey(item: {
  time?: number;
  text?: string;
  mode?: unknown;
  color?: unknown;
}) {
  const time = Math.round((item.time ?? 0) * 100) / 100;
  return [
    time,
    item.text?.trim().toLowerCase(),
    item.mode ?? 0,
    String(item.color ?? '').toUpperCase(),
  ].join('_');
}
