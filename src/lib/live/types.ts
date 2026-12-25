import type { AdminConfig } from '@/lib/admin.types';

export const LIVE_DEFAULT_UA = 'AptvPlayer/1.4.10';

export type LiveSource = NonNullable<AdminConfig['LiveConfig']>[number];

export interface LiveChannels {
  channelNumber: number;
  channels: {
    id: string;
    legacyId?: string;
    tvgId: string;
    name: string;
    logo: string;
    group: string;
    url: string;
    /** 最近一次测速的下载速度 KB/s（0 = 死链） */
    speed?: number;
  }[];
  epgUrl: string;
  epgs: {
    [key: string]: {
      start: string;
      end: string;
      title: string;
    }[];
  };
}

export type LiveSnapshot = {
  fingerprint: string;
  data: LiveChannels;
  cooldowns: [string, number][];
  refreshedAt: number;
  epgRefreshedAt?: number;
};
