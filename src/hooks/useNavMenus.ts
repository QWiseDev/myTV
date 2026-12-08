/* eslint-disable @typescript-eslint/no-explicit-any */

import { Citrus, Clapperboard, Search, Star } from 'lucide-react';
import { useSyncExternalStore } from 'react';

import {
  IqiyiAnimeIcon,
  IqiyiCloudIcon,
  IqiyiHomeIcon,
  IqiyiLiveIcon,
  IqiyiMovieIcon,
  IqiyiTvIcon,
  IqiyiVarietyIcon,
  IqiyiVideoIcon,
} from '@/components/icons/IqiyiNavIcons';

export interface NavMenuItem {
  icon: any;
  label: string;
  href: string;
  /** primary：全局入口（首页/收藏夹/搜索）；channel：内容频道 */
  group: 'primary' | 'channel';
  /** 爱奇艺官方图标：激活态自动切换为官方绿渐变样式 */
  iqiyi?: boolean;
}

const CONTENT_MENU_ITEMS: Array<{
  icon: any;
  label: string;
  href: string;
  iqiyi?: boolean;
}> = [
  {
    icon: IqiyiCloudIcon,
    label: '片源库',
    href: '/source-browser',
    iqiyi: true,
  },
  {
    icon: IqiyiMovieIcon,
    label: '电影',
    href: '/douban?type=movie',
    iqiyi: true,
  },
  {
    icon: IqiyiTvIcon,
    label: '剧集',
    href: '/douban?type=tv',
    iqiyi: true,
  },
  {
    icon: Clapperboard,
    label: '短剧',
    href: '/douban?type=short-drama',
  },
  {
    icon: IqiyiVideoIcon,
    label: '短视频',
    href: '/shortvideo',
    iqiyi: true,
  },
  {
    icon: IqiyiAnimeIcon,
    label: '动漫',
    href: '/douban?type=anime',
    iqiyi: true,
  },
  {
    icon: IqiyiVarietyIcon,
    label: '综艺',
    href: '/douban?type=show',
    iqiyi: true,
  },
  {
    icon: IqiyiLiveIcon,
    label: '直播',
    href: '/live',
    iqiyi: true,
  },
];

const subscribeNoop = () => () => undefined;

function getHasCustomCategories(): boolean {
  const customCategories = window.RUNTIME_CONFIG?.CUSTOM_CATEGORIES;
  return Boolean(customCategories && customCategories.length > 0);
}

function getServerHasCustomCategories(): boolean {
  return false;
}

/**
 * 全站共享的导航菜单数据：侧边栏、顶栏移动端下拉、底部导航共用，
 * 运行时配置的自定义分类挂载后追加到频道组末尾。
 */
export function useNavMenuItems(
  isLoggedIn: boolean,
  canAccessAdult = false,
): NavMenuItem[] {
  const hasCustomCategories = useSyncExternalStore(
    subscribeNoop,
    getHasCustomCategories,
    getServerHasCustomCategories,
  );

  const items: NavMenuItem[] = [
    {
      icon: IqiyiHomeIcon,
      label: '首页',
      href: '/',
      group: 'primary',
      iqiyi: true,
    },
    {
      icon: Search,
      label: '搜索',
      href: '/search',
      group: 'primary',
    },
    ...CONTENT_MENU_ITEMS.map((item) => ({
      ...item,
      group: 'channel' as const,
    })),
  ];

  if (hasCustomCategories) {
    items.push({
      icon: Star,
      label: '自定义',
      href: '/douban?type=custom',
      group: 'channel',
    });
  }

  // 黄果模块（成人源）：用户组已授权成人源时才展示（访客/未授权用户隐藏）
  if (isLoggedIn && canAccessAdult) {
    items.push({
      icon: Citrus,
      label: '黄果',
      href: '/source-browser?group=adult',
      group: 'channel',
    });
  }

  return items;
}
