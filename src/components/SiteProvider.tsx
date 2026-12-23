'use client';

import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

interface SiteInfo {
  siteName: string;
  announcement?: string;
}

const DEFAULT_SITE_INFO: SiteInfo = {
  siteName: '卡拉米影视',
  announcement:
    '本网站仅提供影视信息搜索服务，所有内容均来自第三方网站。本站不存储任何视频资源，不对任何内容的准确性、合法性、完整性负责。',
};

const SiteContext = createContext<SiteInfo>(DEFAULT_SITE_INFO);
const SiteSetterContext = createContext<((info: SiteInfo) => void) | null>(
  null,
);

export const useSite = () => useContext(SiteContext);

export function SiteProvider({
  children,
  siteName,
  announcement,
}: {
  children: ReactNode;
  siteName: string;
  announcement?: string;
}) {
  const [override, setOverride] = useState<SiteInfo | null>(null);
  const value = useMemo<SiteInfo>(
    () => override ?? { siteName, announcement },
    [override, siteName, announcement],
  );

  return (
    <SiteSetterContext.Provider value={setOverride}>
      <SiteContext.Provider value={value}>{children}</SiteContext.Provider>
    </SiteSetterContext.Provider>
  );
}

/**
 * 非包裹型叶子同步节点：在 PPR 模式下将运行时环境变量流式同步到 SiteProvider，
 * 避免用动态 Suspense 边界包裹整个 {children}。
 */
export function SiteRuntimeSync({
  siteName,
  announcement,
}: {
  siteName: string;
  announcement?: string;
}) {
  const setSiteInfo = useContext(SiteSetterContext);
  useEffect(() => {
    setSiteInfo?.({ siteName, announcement });
  }, [setSiteInfo, siteName, announcement]);
  return null;
}
