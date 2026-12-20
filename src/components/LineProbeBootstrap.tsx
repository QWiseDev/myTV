import { connection } from 'next/server';

import type { PublicRoutes } from '@/lib/deployment';
import { managed, publicRoutes } from '@/lib/deployment.server';
import { buildLineProbeScript } from '@/lib/line-probe-bootstrap';

/**
 * 服务端首包测速引导：在多节点模式下优先于页面主体和客户端水合下发线路清单并立即开始高优先级测速。
 */
export default async function LineProbeBootstrap() {
  await connection();
  if (!managed()) return null;

  let routes: PublicRoutes | null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    routes = await Promise.race([
      publicRoutes(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 1500);
      }),
    ]);
  } catch {
    routes = null;
  } finally {
    if (timer) clearTimeout(timer);
  }

  return (
    <script
      id='mytv-line-probe'
      dangerouslySetInnerHTML={{
        __html: buildLineProbeScript(routes, process.env.AUTH_COOKIE_DOMAIN),
      }}
    />
  );
}
