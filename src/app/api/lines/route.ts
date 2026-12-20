import { publicRoutes } from '@/lib/deployment.server';
import { markRequestScoped } from '@/lib/request-scope';

export async function GET(request: Request) {
  await markRequestScoped();
  const result = await publicRoutes(
    new URL(request.url).searchParams.has('fresh'),
  );
  return Response.json(result, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
