import type {
  AgentChatApiRequest,
  AgentChatApiResponse,
  AgentProtocolMessage,
  AgentStreamEvent,
  JsonSchemaObject,
  OpenAIToolDefinition,
  ToolExecutionTrace,
  WebSearchResultItem,
} from '@/lib/ai-agent/types';

export interface FrontendAgentTool<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
> {
  /** 工具唯一标识（需符合 OpenAI function name 规范） */
  name: string;
  /** 界面展示名，如「读取播放信息」「联网搜索」 */
  label: string;
  /** 提供给大模型的工具用途描述 */
  description: string;
  /** JSON Schema 参数定义 */
  parameters: JsonSchemaObject;
  /** 可选：将工具入参格式化为短摘要供 UI 展示 */
  summarizeArgs?: (args: TArgs) => string;
  /** 在浏览器端实际执行的工具逻辑 */
  execute: (args: TArgs, signal?: AbortSignal) => Promise<unknown>;
}

export function createFrontendTool<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
>(tool: FrontendAgentTool<TArgs>): FrontendAgentTool<Record<string, unknown>> {
  return tool as FrontendAgentTool<Record<string, unknown>>;
}

export function toOpenAIToolDefinitions(
  tools: FrontendAgentTool[],
): OpenAIToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export function formatPlaybackTime(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) return '00:00';
  const totalSeconds = Math.floor(rawSeconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

const MAX_TOOL_OUTPUT_CHARS = 12000;
const DEFAULT_MAX_STEPS = 6;

function safeParseToolArgs(rawArgs: string): Record<string, unknown> {
  if (!rawArgs || !rawArgs.trim()) return {};
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function serializeToolOutput(value: unknown): string {
  let serialized: string;
  try {
    serialized =
      typeof value === 'string' ? value : JSON.stringify(value ?? null);
  } catch {
    serialized = String(value);
  }

  if (serialized.length <= MAX_TOOL_OUTPUT_CHARS) {
    return serialized;
  }

  return `${serialized.slice(0, MAX_TOOL_OUTPUT_CHARS)}...(已截断)`;
}

function extractCitationsFromToolResult(
  result: unknown,
): WebSearchResultItem[] {
  if (!result || typeof result !== 'object') return [];
  const candidate = (result as { results?: unknown }).results;
  if (!Array.isArray(candidate)) return [];

  const citations: WebSearchResultItem[] = [];
  for (const item of candidate) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.title === 'string' &&
      typeof record.url === 'string' &&
      (record.url.startsWith('http://') || record.url.startsWith('https://'))
    ) {
      citations.push({
        title: record.title,
        url: record.url,
        snippet: typeof record.snippet === 'string' ? record.snippet : '',
        source: typeof record.source === 'string' ? record.source : 'web',
      });
    }
  }
  return citations;
}

export interface RunFrontendAgentOptions {
  messages: AgentProtocolMessage[];
  tools: FrontendAgentTool[];
  contextHint?: AgentChatApiRequest['contextHint'];
  endpoint?: string;
  maxSteps?: number;
  signal?: AbortSignal;
  onToolTracesUpdate?: (traces: ToolExecutionTrace[]) => void;
  onTextDelta?: (accumulatedText: string) => void;
  onThinking?: () => void;
}

export interface RunFrontendAgentResult {
  content: string;
  toolTraces: ToolExecutionTrace[];
  citations: WebSearchResultItem[];
  model?: string;
}

export async function requestAgentTurn(
  endpoint: string,
  payload: AgentChatApiRequest,
  options: {
    signal?: AbortSignal;
    onTextDelta?: (accumulatedText: string) => void;
    onThinking?: () => void;
  },
): Promise<AgentChatApiResponse> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options.signal,
  });

  if (!response.ok) {
    const errorData = (await response.json().catch(() => null)) as {
      error?: string;
      details?: string;
    } | null;
    const message =
      errorData?.error || `AI 请求失败（状态码 ${response.status}）`;
    throw new Error(
      errorData?.details ? `${message}：${errorData.details}` : message,
    );
  }

  const contentType = (
    response.headers?.get?.('content-type') || ''
  ).toLowerCase();

  if (contentType.includes('application/x-ndjson') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulatedText = '';
    let finalPayload: AgentChatApiResponse | null = null;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const event = JSON.parse(trimmed) as AgentStreamEvent;
      if (event.type === 'thinking') {
        options.onThinking?.();
      } else if (event.type === 'delta') {
        accumulatedText += event.content;
        options.onTextDelta?.(accumulatedText);
      } else if (event.type === 'done') {
        finalPayload = event.payload;
      } else if (event.type === 'error') {
        throw new Error(
          event.details ? `${event.error}：${event.details}` : event.error,
        );
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }

    if (!finalPayload) {
      throw new Error('AI 流式响应提前结束，请稍后重试');
    }
    return finalPayload;
  }

  return (await response.json()) as AgentChatApiResponse;
}

/**
 * 前端 AI Agent 核心调度器：
 * 1. 向服务端转发当前对话与工具声明（API Key 仅保留在服务端）；
 * 2. 若模型返回 tool_calls，则在浏览器端并行执行对应工具并实时回传执行轨迹；
 * 3. 将工具结果以 role="tool" 追加进对话继续下一轮推理，直到产出最终回复或达到最大步数。
 */
export async function runFrontendAgent({
  messages,
  tools,
  contextHint,
  endpoint = '/api/ai-agent/chat',
  maxSteps = DEFAULT_MAX_STEPS,
  signal,
  onToolTracesUpdate,
  onTextDelta,
  onThinking,
}: RunFrontendAgentOptions): Promise<RunFrontendAgentResult> {
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]));
  const toolDefinitions = toOpenAIToolDefinitions(tools);

  const conversation: AgentProtocolMessage[] = [...messages];
  const traces: ToolExecutionTrace[] = [];
  const citationsMap = new Map<string, WebSearchResultItem>();
  let lastModel: string | undefined;

  const notifyTraces = () => {
    onToolTracesUpdate?.([...traces]);
  };

  for (let step = 0; step < maxSteps; step += 1) {
    if (signal?.aborted) {
      throw new DOMException('已取消本次对话', 'AbortError');
    }

    onTextDelta?.('');
    const turn = await requestAgentTurn(
      endpoint,
      {
        messages: conversation,
        tools: toolDefinitions,
        contextHint,
      },
      { signal, onTextDelta, onThinking },
    );
    lastModel = turn.model;

    const assistantMsg = turn.message;
    const toolCalls = assistantMsg.tool_calls;

    if (!toolCalls || toolCalls.length === 0) {
      return {
        content:
          assistantMsg.content?.trim() ||
          '抱歉，未能生成有效回复，请换一种方式提问。',
        toolTraces: traces,
        citations: Array.from(citationsMap.values()),
        model: lastModel,
      };
    }

    onTextDelta?.('');
    conversation.push({
      role: 'assistant',
      content: assistantMsg.content,
      ...(assistantMsg.reasoning_content
        ? { reasoning_content: assistantMsg.reasoning_content }
        : {}),
      tool_calls: toolCalls,
    });

    const stepTraceStartIndex = traces.length;
    const parsedCalls = toolCalls.map((call) => {
      const registered = toolMap.get(call.function.name);
      const args = safeParseToolArgs(call.function.arguments);
      const trace: ToolExecutionTrace = {
        id: call.id,
        name: call.function.name,
        label: registered?.label || call.function.name,
        args,
        summary: registered?.summarizeArgs?.(args),
        status: 'running',
      };
      traces.push(trace);
      return { call, registered, args };
    });
    notifyTraces();

    const toolOutputs = await Promise.all(
      parsedCalls.map(async ({ call, registered, args }, idx) => {
        const traceIndex = stepTraceStartIndex + idx;
        if (!registered) {
          const errorMsg = `未找到前端工具：${call.function.name}`;
          traces[traceIndex] = {
            ...traces[traceIndex],
            status: 'error',
            error: errorMsg,
          };
          notifyTraces();
          return {
            toolCallId: call.id,
            name: call.function.name,
            content: JSON.stringify({ error: errorMsg }),
          };
        }

        try {
          const result = await registered.execute(args, signal);
          const extracted = extractCitationsFromToolResult(result);
          for (const item of extracted) {
            if (!citationsMap.has(item.url)) {
              citationsMap.set(item.url, item);
            }
          }

          traces[traceIndex] = {
            ...traces[traceIndex],
            status: 'success',
            result,
          };
          notifyTraces();

          return {
            toolCallId: call.id,
            name: call.function.name,
            content: serializeToolOutput(result),
          };
        } catch (error) {
          if (signal?.aborted) {
            throw error;
          }
          const errorMsg =
            error instanceof Error ? error.message : '工具执行失败';
          traces[traceIndex] = {
            ...traces[traceIndex],
            status: 'error',
            error: errorMsg,
          };
          notifyTraces();

          return {
            toolCallId: call.id,
            name: call.function.name,
            content: JSON.stringify({ error: errorMsg }),
          };
        }
      }),
    );

    for (const output of toolOutputs) {
      conversation.push({
        role: 'tool',
        tool_call_id: output.toolCallId,
        name: output.name,
        content: output.content,
      });
    }
  }

  // 达到最大工具调用步数后，不传 tools 强制让模型汇总已有工具结果并输出最终答案
  onTextDelta?.('');
  const finalTurn = await requestAgentTurn(
    endpoint,
    {
      messages: conversation,
      tools: [],
      contextHint,
    },
    { signal, onTextDelta, onThinking },
  );

  return {
    content:
      finalTurn.message.content?.trim() ||
      '已收集相关信息，但未能整理出完整回复，请重试。',
    toolTraces: traces,
    citations: Array.from(citationsMap.values()),
    model: finalTurn.model || lastModel,
  };
}
