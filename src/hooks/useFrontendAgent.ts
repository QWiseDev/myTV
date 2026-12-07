'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  type FrontendAgentTool,
  runFrontendAgent,
} from '@/lib/ai-agent/client';
import type {
  AgentChatApiRequest,
  AgentChatMessage,
  AgentProtocolMessage,
  ToolExecutionTrace,
} from '@/lib/ai-agent/types';
import { useSyncedRef } from '@/hooks/useSyncedRef';

export interface UseFrontendAgentOptions {
  tools: FrontendAgentTool[];
  contextHint?: AgentChatApiRequest['contextHint'];
  endpoint?: string;
  maxSteps?: number;
  /** 切换会话键（例如播放页切换影片）时自动清空旧上下文 */
  sessionKey?: string;
}

export function useFrontendAgent({
  tools,
  contextHint,
  endpoint = '/api/ai-agent/chat',
  maxSteps = 6,
  sessionKey,
}: UseFrontendAgentOptions) {
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [liveTraces, setLiveTraces] = useState<ToolExecutionTrace[]>([]);
  const [error, setError] = useState<string | null>(null);

  const toolsRef = useSyncedRef(tools);
  const contextHintRef = useSyncedRef(contextHint);
  const messagesRef = useSyncedRef(messages);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevSessionKeyRef = useRef(sessionKey);

  // 切换影片时重置对话并中止未完成请求
  useEffect(() => {
    if (prevSessionKeyRef.current !== sessionKey) {
      prevSessionKeyRef.current = sessionKey;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setMessages([]);
      setLiveTraces([]);
      setStreamingContent('');
      setIsThinking(false);
      setError(null);
      setIsRunning(false);
    }
  }, [sessionKey]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsRunning(false);
    setIsThinking(false);
    setStreamingContent('');
    setLiveTraces([]);
  }, []);

  const clearMessages = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setMessages([]);
    setLiveTraces([]);
    setStreamingContent('');
    setIsThinking(false);
    setError(null);
    setIsRunning(false);
  }, []);

  const sendMessage = useCallback(
    async (rawInput: string, localReply?: string) => {
      const content = rawInput.trim();
      if (!content || abortControllerRef.current) return;

      const userMessage: AgentChatMessage = {
        id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'user',
        content,
        createdAt: Date.now(),
      };

      if (localReply) {
        setMessages((prev) => [
          ...prev,
          userMessage,
          {
            id: `reply-${userMessage.id}`,
            role: 'assistant',
            content: localReply,
            createdAt: userMessage.createdAt,
          },
        ]);
        setError(null);
        return;
      }

      const historyMessages: AgentProtocolMessage[] = [
        ...messagesRef.current
          .filter((item) => !item.error)
          .slice(-12)
          .map<AgentProtocolMessage>((item) => ({
            role: item.role,
            content: item.content,
          })),
        { role: 'user', content },
      ];

      setMessages((prev) => [...prev, userMessage]);
      setIsRunning(true);
      setIsThinking(false);
      setStreamingContent('');
      setLiveTraces([]);
      setError(null);

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const isCurrent = () =>
        abortControllerRef.current === controller && !controller.signal.aborted;

      try {
        const result = await runFrontendAgent({
          messages: historyMessages,
          tools: toolsRef.current,
          contextHint: contextHintRef.current,
          endpoint,
          maxSteps,
          signal: controller.signal,
          onToolTracesUpdate: (traces) => {
            if (!isCurrent()) return;
            setIsThinking(false);
            setLiveTraces(traces);
          },
          onThinking: () => {
            if (!isCurrent()) return;
            setIsThinking(true);
          },
          onTextDelta: (text) => {
            if (!isCurrent()) return;
            if (text) setIsThinking(false);
            setStreamingContent(text);
          },
        });

        if (!isCurrent()) return;
        const assistantMessage: AgentChatMessage = {
          id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: result.content,
          createdAt: Date.now(),
          toolTraces:
            result.toolTraces.length > 0 ? result.toolTraces : undefined,
          citations: result.citations.length > 0 ? result.citations : undefined,
        };

        setMessages((prev) => [...prev, assistantMessage]);
      } catch (err) {
        if (
          !isCurrent() ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'AI 回复失败，请稍后重试';
        setError(message);
        setMessages((prev) => [
          ...prev,
          {
            id: `error-${Date.now()}`,
            role: 'assistant',
            content: message,
            createdAt: Date.now(),
            error: true,
          },
        ]);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsRunning(false);
          setIsThinking(false);
          setStreamingContent('');
          setLiveTraces([]);
        }
      }
    },
    [contextHintRef, endpoint, maxSteps, messagesRef, toolsRef],
  );

  return {
    messages,
    isRunning,
    isThinking,
    streamingContent,
    liveTraces,
    error,
    sendMessage,
    stop,
    clearMessages,
  };
}
