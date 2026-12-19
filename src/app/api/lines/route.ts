import { db } from '@/lib/db';
import type { NodeInfo, PublicRoutes } from '@/lib/deployment';
import { deployment, managed } from '@/lib/deployment.server';
import { markRequestScoped } from '@/lib/request-scope';

export async function GET(request: Request) {
  await markRequestScoped();
  const { lines, routing, version } = await deployment(
    new URL(request.url).searchParams.has('fresh'),
  );
  const nodes =
    managed() && lines.length
      ? await db.coreStorage().readDeploymentHash<NodeInfo>('nodes')
      : {};
  const result: PublicRoutes = {
    version,
    routing,
    lines: lines
      .filter((line) => line.enabled && line.verified && nodes[line.node])
      .map((line) => ({ ...line, mode: nodes[line.node].mode }))
      .sort((a, b) => a.priority - b.priority),
  };
  return Response.json(result, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
