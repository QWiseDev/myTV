/**
 * 前端 AI Agent SDK 与后端工具调用共享类型定义
 */

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: Array<string | number>;
  items?: JsonSchemaProperty;
  default?: unknown;
}

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface OpenAIToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: JsonSchemaObject;
  };
}

export interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export type AgentProtocolMessage =
  | {
      role: 'system' | 'user';
      content: string;
    }
  | {
      role: 'assistant';
      content: string | null;
      reasoning_content?: string;
      tool_calls?: OpenAIToolCall[];
    }
  | {
      role: 'tool';
      tool_call_id: string;
      name?: string;
      content: string;
    };

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface WebSearchResponse {
  query: string;
  engine: string;
  results: WebSearchResultItem[];
  cached?: boolean;
  error?: string;
}

export interface ToolExecutionTrace {
  id: string;
  name: string;
  label: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
  summary?: string;
  result?: unknown;
  error?: string;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  toolTraces?: ToolExecutionTrace[];
  citations?: WebSearchResultItem[];
  error?: boolean;
}

export interface AgentChatApiRequest {
  messages: AgentProtocolMessage[];
  tools?: OpenAIToolDefinition[];
  contextHint?: {
    page?: string;
    siteName?: string;
    videoTitle?: string;
  };
}

export interface AgentChatApiResponse {
  message: {
    role: 'assistant';
    content: string | null;
    reasoning_content?: string;
    tool_calls?: OpenAIToolCall[];
  };
  finishReason: string;
  model: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export type AgentStreamEvent =
  | { type: 'thinking' }
  | { type: 'delta'; content: string }
  | { type: 'done'; payload: AgentChatApiResponse }
  | { type: 'error'; error: string; details?: string };
