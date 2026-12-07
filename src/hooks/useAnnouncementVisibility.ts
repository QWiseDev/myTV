import { useCallback, useSyncExternalStore } from 'react';

const ANNOUNCEMENT_SEEN_KEY = 'hasSeenAnnouncement';
const announcementListeners = new Set<() => void>();

function subscribeAnnouncementSeen(listener: () => void) {
  announcementListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => {
      announcementListeners.delete(listener);
    };
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === ANNOUNCEMENT_SEEN_KEY) {
      listener();
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => {
    announcementListeners.delete(listener);
    window.removeEventListener('storage', handleStorage);
  };
}

function getAnnouncementSeenSnapshot(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(ANNOUNCEMENT_SEEN_KEY);
  } catch {
    return null;
  }
}

function getAnnouncementSeenServerSnapshot(): undefined {
  return undefined;
}

export function useAnnouncementVisibility(announcement?: string | null) {
  const seenAnnouncement = useSyncExternalStore<string | null | undefined>(
    subscribeAnnouncementSeen,
    getAnnouncementSeenSnapshot,
    getAnnouncementSeenServerSnapshot,
  );

  const showAnnouncement =
    seenAnnouncement !== undefined &&
    Boolean(announcement) &&
    seenAnnouncement !== announcement;

  const closeAnnouncement = useCallback((announcementText: string) => {
    try {
      localStorage.setItem(ANNOUNCEMENT_SEEN_KEY, announcementText);
    } catch {
      // 忽略无痕/受限环境下的本地存储写入异常
    }
    announcementListeners.forEach((listener) => listener());
  }, []);

  return {
    showAnnouncement,
    closeAnnouncement,
  };
}
