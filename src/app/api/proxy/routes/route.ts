import type { NextRequest } from 'next/server';

import { readDetail } from '@/lib/detail-cache.server';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import {
  checkGuestRateLimit,
  resolveAllowedSourceForRequest,
} from '@/lib/guest-source';
import { mediaSource, playbackRoutes } from '@/lib/media-routes.server';
import { assertPublicHttpUrl } from '@/lib/url-safety';

export async function POST(request: NextRequest) {
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const denied = await checkGuestRateLimit(request, 'media');
    if (denied) return denied;
  }
  try {
    const { source, url, vod, hls, id, episode } = await request.json();
    if (
      typeof url !== 'string' ||
      typeof source !== 'string' ||
      typeof vod !== 'boolean' ||
      typeof hls !== 'boolean'
    )
      throw new Error();
    assertPublicHttpUrl(url);
    if (vod) {
      if (
        typeof id !== 'string' ||
        !/^[\w-]+$/.test(id) ||
        !Number.isInteger(episode) ||
        episode < 0
      )
        return Response.json({ routes: [] }, { status: 400 });
      const allowed = await resolveAllowedSourceForRequest(
        user?.username ?? null,
        source,
      );
      if (
        !allowed ||
        (await readDetail(allowed.site, id)).data.episodes[episode] !== url
      )
        return Response.json({ routes: [] }, { status: 403 });
    }
    const target = vod
      ? { ua: 'Mozilla/5.0' }
      : await mediaSource(source, false, user?.username ?? null);
    if (!target)
      return Response.json({ error: '禁止访问片源' }, { status: 403 });
    const routes = await playbackRoutes(source, url, target.ua, vod, hls);
    return Response.json(
      { routes },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return Response.json({ routes: [] }, { status: 400 });
  }
}
