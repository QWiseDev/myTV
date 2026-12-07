import {
  type MutableRefObject,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';

import { debounce } from '@/lib/channel-search';

import type { LiveChannel } from './useLiveSources';

/**
 * 频道列表与分组条的 DOM 引用及滚动定位方法（供数据层与页面交互共享）。
 */
export function useChannelListDom() {
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const groupContainerRef = useRef<HTMLDivElement>(null);
  const groupButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const channelListRef = useRef<HTMLDivElement>(null);

  // 滚动到指定频道位置，使其在列表中居中显示
  const scrollToChannel = (channel: LiveChannel) => {
    if (!channelListRef.current) return;

    const targetElement = channelListRef.current.querySelector(
      `[data-channel-id="${channel.id}"]`,
    ) as HTMLButtonElement | null;

    if (targetElement) {
      const container = channelListRef.current;
      const containerRect = container.getBoundingClientRect();
      const elementRect = targetElement.getBoundingClientRect();
      const scrollTop =
        container.scrollTop +
        (elementRect.top - containerRect.top) -
        containerRect.height / 2 +
        elementRect.height / 2;

      container.scrollTo({
        top: Math.max(0, scrollTop),
        behavior: 'smooth',
      });
    }
  };

  // 模拟点击分组按钮（用于初始加载与切源后同步激活分组）
  const simulateGroupClick = (group: string, retryCount = 0) => {
    if (!groupContainerRef.current) {
      if (retryCount < 10) {
        setTimeout(() => {
          simulateGroupClick(group, retryCount + 1);
        }, 200);
      }
      return;
    }

    const targetButton = groupContainerRef.current.querySelector(
      `[data-group="${group}"]`,
    ) as HTMLButtonElement | null;

    if (targetButton) {
      setSelectedGroup(group);
      targetButton.click();
    }
  };

  return {
    selectedGroup,
    setSelectedGroup,
    groupContainerRef,
    groupButtonRefs,
    channelListRef,
    scrollToChannel,
    simulateGroupClick,
  };
}

/**
 * 当激活分组变化时，将对应分组标签平滑滚动到分组条视口中间。
 */
export function useCenterActiveGroup(
  selectedGroup: string,
  groupedChannels: { [key: string]: LiveChannel[] },
  groupContainerRef: RefObject<HTMLDivElement | null>,
  groupButtonRefs: MutableRefObject<(HTMLButtonElement | null)[]>,
) {
  useEffect(() => {
    if (!selectedGroup || !groupContainerRef.current) return;

    const groupKeys = Object.keys(groupedChannels);
    const groupIndex = groupKeys.indexOf(selectedGroup);
    if (groupIndex === -1) return;

    const btn = groupButtonRefs.current[groupIndex];
    const container = groupContainerRef.current;
    if (btn && container) {
      const containerRect = container.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const btnLeft = btnRect.left - containerRect.left + container.scrollLeft;
      const targetScrollLeft =
        btnLeft - (containerRect.width - btnRect.width) / 2;

      container.scrollTo({
        left: targetScrollLeft,
        behavior: 'smooth',
      });
    }
  }, [selectedGroup, groupedChannels, groupContainerRef, groupButtonRefs]);
}

/**
 * 当前直播源内频道防抖搜索（debounced 实例仅创建一次，转发至最新频道列表）。
 */
export function useChannelSearch(currentChannels: LiveChannel[]) {
  const [searchQuery, setSearchQuery] = useState('');
  const [currentSourceSearchResults, setCurrentSourceSearchResults] = useState<
    LiveChannel[]
  >([]);

  const searchCurrentSourceChannels = (query: string) => {
    if (!query.trim()) {
      setCurrentSourceSearchResults([]);
      return;
    }

    const normalizedQuery = query.toLowerCase();
    const results = currentChannels.filter(
      (channel) =>
        channel.name.toLowerCase().includes(normalizedQuery) ||
        channel.group.toLowerCase().includes(normalizedQuery),
    );
    setCurrentSourceSearchResults(results);
  };

  const searchLatestRef = useRef(searchCurrentSourceChannels);
  useEffect(() => {
    searchLatestRef.current = searchCurrentSourceChannels;
  });

  const debouncedSearchRef = useRef<((query: string) => void) | null>(null);

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    if (debouncedSearchRef.current === null) {
      debouncedSearchRef.current = debounce(
        (nextQuery: string) => searchLatestRef.current(nextQuery),
        300,
      );
    }
    debouncedSearchRef.current(query);
  };

  return {
    searchQuery,
    currentSourceSearchResults,
    handleSearchChange,
  };
}
