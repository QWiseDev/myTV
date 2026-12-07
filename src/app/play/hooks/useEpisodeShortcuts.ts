import { useEffect, useEffectEvent } from 'react';

/**
 * 统一注册剧集播放的快捷键，并借助 React 19.2 useEffectEvent 始终读取最新处理函数。
 */
export const useEpisodeKeyboardShortcuts = (
  handler: (event: KeyboardEvent) => void,
) => {
  const onKeyDown = useEffectEvent(handler);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onKeyDown(event);
    };
    document.addEventListener('keydown', listener);
    return () => {
      document.removeEventListener('keydown', listener);
    };
  }, []);
};
