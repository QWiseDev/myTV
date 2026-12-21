import { io } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';

import { resolveAuthenticatedUserFromCookieHeader } from '@/lib/guest-access.server';
import { getServerInitialGuestHomeData } from '@/lib/guest-home.server';
import { isGuestModeEnabled } from '@/lib/guest-source';
import { getEnabledHeroBanners } from '@/lib/hero-banner.server';
import { getServerInitialPlaybackData } from '@/lib/home-data.server';
import { getCachedServerInitialHomeData } from '@/lib/home-data-cached.server';
import {
  EMPTY_HOME_DATA,
  EMPTY_INITIAL_PLAYBACK_DATA,
} from '@/lib/home-data-types';

import GuestHome from '@/components/GuestHome';
import HomeClient from '@/components/HomeClient';

async function loadInitialHomeData(cookieHeader: string | null) {
  try {
    if (!cookieHeader) {
      return EMPTY_HOME_DATA;
    }

    return await getCachedServerInitialHomeData();
  } catch (error) {
    console.error('首页首屏数据预取失败:', error);
    return EMPTY_HOME_DATA;
  }
}

async function loadInitialPlaybackData(username: string) {
  try {
    return await getServerInitialPlaybackData(username);
  } catch (error) {
    console.error('首页播放记录首屏数据预取失败:', error);
    return EMPTY_INITIAL_PLAYBACK_DATA;
  }
}

async function loadInitialGuestData() {
  try {
    return await getServerInitialGuestHomeData();
  } catch (error) {
    console.error('访客首页首屏数据预取失败:', error);
    return undefined;
  }
}

async function HomeContent() {
  await io();
  const headerList = await headers();
  const cookieHeader = headerList.get('cookie');

  const authenticatedUser =
    await resolveAuthenticatedUserFromCookieHeader(cookieHeader);

  // 未登录（或登录态失效/被封禁/已吊销）且管理页关闭「访客访问」时，重定向到登录页
  if (!authenticatedUser && !(await isGuestModeEnabled())) {
    redirect('/login');
  }

  if (!authenticatedUser) {
    const [initialGuestData, customBanners] = await Promise.all([
      loadInitialGuestData(),
      getEnabledHeroBanners(),
    ]);
    return (
      <GuestHome initialData={initialGuestData} customBanners={customBanners} />
    );
  }

  const [initialHomeData, initialPlaybackData, customBanners] =
    await Promise.all([
      loadInitialHomeData(cookieHeader),
      loadInitialPlaybackData(authenticatedUser.username),
      getEnabledHeroBanners(),
    ]);

  return (
    <HomeClient
      initialHomeData={initialHomeData}
      initialPlaybackData={initialPlaybackData}
      initialCustomBanners={customBanners}
    />
  );
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <HomeContent />
    </Suspense>
  );
}
