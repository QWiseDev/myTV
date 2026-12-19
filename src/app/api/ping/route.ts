import { deployment, nodeId } from '@/lib/deployment.server';
import { markRequestScoped } from '@/lib/request-scope';
import { getRequestOrigin } from '@/lib/url-safety';

export async function GET(request: Request) {
  await markRequestScoped();
  const headers = new Headers({
    'Cache-Control': 'private, no-store, max-age=0',
    'CDN-Cache-Control': 'no-store',
    Vary: 'Origin',
  });
  const origin = request.headers.get('origin');
  if (origin && origin !== getRequestOrigin(request)) {
    const { lines } = await deployment();
    if (
      !lines.some(
        (line) => line.url === origin && (line.enabled || !line.verified),
      )
    )
      return Response.json({ ok: false }, { status: 403, headers });
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return Response.json({ ok: true, nodeId: nodeId() }, { headers });
}
