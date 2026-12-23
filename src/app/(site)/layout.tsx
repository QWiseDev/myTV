import { io } from 'next/cache';
import { headers } from 'next/headers';
import { Suspense } from 'react';

import { canAccessAdultModule } from '@/lib/config';
import { resolveAuthenticatedUserFromCookieHeader } from '@/lib/guest-access.server';

import PageLayout from '@/components/PageLayout';

async function SiteAuthLayout({ children }: { children: React.ReactNode }) {
  await io();
  const user = await resolveAuthenticatedUserFromCookieHeader(
    (await headers()).get('cookie'),
  );
  const canAccessAdult = user
    ? await canAccessAdultModule(user.username)
    : false;
  return (
    <PageLayout initialLoggedIn={Boolean(user)} canAccessAdult={canAccessAdult}>
      {children}
    </PageLayout>
  );
}

function SiteShellFallback() {
  return (
    <div className='w-full min-h-screen' aria-busy='true'>
      <header className='fixed top-0 left-0 right-0 z-40 h-16 border-b border-gray-200/70 bg-white/80 backdrop-blur-md dark:border-white/5 dark:bg-[#111214]/80' />
      <main className='flex-1 pt-[calc(4rem+env(safe-area-inset-top))]'>
        <div className='w-full px-2 pb-4 pt-4 lg:px-3 lg:pb-6'>
          <div className='h-56 w-full animate-pulse rounded-xl bg-gray-100 dark:bg-white/5' />
        </div>
      </main>
    </div>
  );
}

export default function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<SiteShellFallback />}>
      <SiteAuthLayout>{children}</SiteAuthLayout>
    </Suspense>
  );
}
