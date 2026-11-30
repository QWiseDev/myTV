import type { OpenAIToolCall } from '@/lib/ai-agent/types';

// 匹配 DeepSeek 原生 DSML 工具调用标记（兼容全角 ｜ 与半角 |、可选空格、calls / function_calls）
const DSML_MARKER_RE = /<[｜|]\s*DSML\s*[｜|]/i;
const DSML_BLOCK_RE =
  /<[｜|]\s*DSML\s*[｜|]\s*(?:function_)?calls\b[^>]*>[\s\S]*?(?:<\/[｜|]\s*DSML\s*[｜|]\s*(?:function_)?calls\s*>|$)/gi;
const DSML_INVOKE_RE =
  /<[｜|]\s*DSML\s*[｜|]\s*invoke\s+[^>]*name\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/[｜|]\s*DSML\s*[｜|]\s*invoke\s*>/gi;
const DSML_PARAM_RE =
  /<[｜|]\s*DSML\s*[｜|]\s*parameter\s+([^>]*)>([\s\S]*?)<\/[｜|]\s*DSML\s*[｜|]\s*parameter\s*>/gi;

const MAX_PARTIAL_MARKER_LEN = 12;

function parseParamAttributes(rawAttrs: string): {
  name: string;
  isString: boolean;
} {
  const nameMatch = rawAttrs.match(/\bname\s*=\s*["']([^"']+)["']/i);
  const stringMatch = rawAttrs.match(/\bstring\s*=\s*["'](true|false)["']/i);
  return {
    name: nameMatch?.[1]?.trim() || '',
    isString: stringMatch ? stringMatch[1].toLowerCase() !== 'false' : true,
  };
}

function coerceParamValue(rawValue: string, isString: boolean): unknown {
  if (isString) return rawValue;
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed);
  } catch {
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber)) return asNumber;
    return rawValue;
  }
}

export interface ParsedDsmlResult {
  cleanedContent: string | null;
  toolCalls: OpenAIToolCall[];
}

/**
 * 从模型纯文本回复中识别并提取 DeepSeek DSML 工具调用（当上游中转未将其转换为标准 tool_calls 时兜底），
 * 同时清除文本中残留的 DSML 标记，避免原始标签泄漏到前端对话框。
 */
export function extractDsmlToolCalls(
  rawContent: string | null | undefined,
): ParsedDsmlResult {
  if (!rawContent || !DSML_MARKER_RE.test(rawContent)) {
    return {
      cleanedContent: rawContent ?? null,
      toolCalls: [],
    };
  }

  const toolCalls: OpenAIToolCall[] = [];
  let invokeIndex = 0;

  DSML_INVOKE_RE.lastIndex = 0;
  let invokeMatch: RegExpExecArray | null;
  while ((invokeMatch = DSML_INVOKE_RE.exec(rawContent)) !== null) {
    const toolName = invokeMatch[1]?.trim();
    const invokeBody = invokeMatch[2] || '';
    if (!toolName) continue;

    const args: Record<string, unknown> = {};
    DSML_PARAM_RE.lastIndex = 0;
    let paramMatch: RegExpExecArray | null;
    while ((paramMatch = DSML_PARAM_RE.exec(invokeBody)) !== null) {
      const { name, isString } = parseParamAttributes(paramMatch[1] || '');
      if (!name) continue;
      args[name] = coerceParamValue(paramMatch[2] ?? '', isString);
    }

    toolCalls.push({
      id: `call_dsml_${Date.now()}_${invokeIndex++}`,
      type: 'function',
      function: {
        name: toolName,
        arguments: JSON.stringify(args),
      },
    });
  }

  // 移除完整与未闭合的 DSML 块以及可能残留的单条 DSML 标签
  const stripped = rawContent
    .replace(DSML_BLOCK_RE, '')
    .replace(/<\/?[｜|]\s*DSML\s*[｜|][^>]*>/gi, '')
    .trim();

  return {
    cleanedContent: stripped || null,
    toolCalls,
  };
}

/**
 * 流式内容过滤器：一旦检测到 `<｜DSML｜` / `<|DSML|` 起始标记，立刻截断后续标签输出，
 * 并在块边界保留极短缓冲防止跨 chunk 切开的 `<｜DS` 提前泄漏到界面。
 */
export function createDsmlStreamFilter() {
  let pending = '';
  let suppressed = false;

  const findPotentialMarkerStart = (text: string): number => {
    const idxFull = text.lastIndexOf('<｜');
    const idxHalf = text.lastIndexOf('<|');
    const idxLt = text.endsWith('<') ? text.length - 1 : -1;
    const candidates = [idxFull, idxHalf, idxLt].filter(
      (i) => i >= 0 && text.length - i <= MAX_PARTIAL_MARKER_LEN,
    );
    return candidates.length > 0 ? Math.min(...candidates) : -1;
  };

  return {
    push(chunk: string): string {
      if (suppressed || !chunk) return '';
      pending += chunk;

      const markerMatch = DSML_MARKER_RE.exec(pending);
      if (markerMatch) {
        const safePrefix = pending.slice(0, markerMatch.index);
        pending = '';
        suppressed = true;
        return safePrefix;
      }

      const holdIndex = findPotentialMarkerStart(pending);
      if (holdIndex >= 0) {
        const safePrefix = pending.slice(0, holdIndex);
        pending = pending.slice(holdIndex);
        return safePrefix;
      }

      const out = pending;
      pending = '';
      return out;
    },
    flush(): string {
      if (suppressed || !pending) {
        pending = '';
        return '';
      }
      if (DSML_MARKER_RE.test(pending)) {
        pending = '';
        suppressed = true;
        return '';
      }
      const out = pending;
      pending = '';
      return out;
    },
  };
}
