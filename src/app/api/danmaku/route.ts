import { NextResponse } from 'next/server';

import { getConfig } from '@/lib/config';
import { normalizeDanmakuComments } from '@/lib/danmaku';
import { readCommentList } from '@/lib/danmu/comments';
import { searchKlmEpisodesCached } from '@/lib/danmu/klm';
import { getDanmuLimit } from '@/lib/danmu/sampling';
import { resolveActiveRequestUser } from '@/lib/guest-access.server';
import { requireGuestAccessOrResponse } from '@/lib/guest-source';
import { getClientIp } from '@/lib/rate-limit';
import { checkSharedRateLimit } from '@/lib/rate-limit.server';
import { markRequestScoped } from '@/lib/request-scope';
import {
  readResponseTextWithLimit,
  resolveAndValidateRemoteUrl,
} from '@/lib/url-safety';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function identifier(value: unknown) {
  return (typeof value === 'number' || typeof value === 'string') &&
    /^[\w-]{1,200}$/.test(String(value))
    ? String(value)
    : '';
}

// 只代理固定的 danmu_api 查询，不接受客户端传入目标地址或任意路径。
export async function GET(request: Request) {
  await markRequestScoped();
  const user = await resolveActiveRequestUser(request);
  if (!user) {
    const guestDenied = await requireGuestAccessOrResponse(null);
    if (guestDenied) return guestDenied;
    const rate = await checkSharedRateLimit(
      `guest:danmaku:${getClientIp(request)}`,
      60,
      60_000,
    );
    if (!rate.allowed) {
      return NextResponse.json(
        { error: '请求过于频繁，请稍后再试' },
        {
          status: 429,
          headers: { 'Retry-After': String(rate.retryAfterSeconds) },
        },
      );
    }
  }

  const params = new URL(request.url).searchParams;
  const action = params.get('action');
  const keyword = params.get('keyword')?.trim();
  const anime = (params.get('anime') ?? params.get('keyword'))?.trim();
  const episode = params.get('episode')?.trim();
  const id = identifier(params.get('id'));
  let path: string;
  if (action === 'search' && keyword && keyword.length <= 1000) {
    path = `/api/v2/search/anime?${new URLSearchParams({ keyword })}`;
  } else if (
    action === 'search_episodes' &&
    anime &&
    anime.length <= 100 &&
    (!episode || /^\d{1,6}$/.test(episode))
  ) {
    const query = new URLSearchParams({ anime });
    if (episode) query.set('episode', episode);
    path = `/api/v2/search/episodes?${query}`;
  } else if (action === 'episodes' && id) {
    path = `/api/v2/bangumi/${encodeURIComponent(id)}`;
  } else if (action === 'comment' && id) {
    // 上游仅在标准 JSON 中附带片长，颜色仍可从 p 字段读取。
    path = `/api/v2/comment/${encodeURIComponent(id)}?format=json&duration=true`;
  } else if (action === 'export_ass' && id) {
    path = `/api/v2/comment/${encodeURIComponent(id)}?format=ass`;
  } else {
    return NextResponse.json({ error: '弹幕查询参数无效' }, { status: 400 });
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  request.signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 20000);
  try {
    const config = await getConfig();
    const base = config.DanmuConfig?.apiBaseUrl?.trim().replace(/\/+$/, '');
    if (!base)
      return NextResponse.json(
        { error: '请先在管理面板配置弹幕 API 地址' },
        { status: 503 },
      );
    const url = new URL(base + path);
    try {
      // 地址来自管理端配置（用户不可控），允许指向 docker 内网的弹幕服务。
      await resolveAndValidateRemoteUrl(url.toString(), {
        allowHttp: true,
        allowPrivateNetwork: true,
      });
    } catch {
      return NextResponse.json({ error: '弹幕 API 配置无效' }, { status: 503 });
    }
    if (request.signal?.aborted) controller.abort();

    if (action === 'export_ass') {
      const response = await fetch(url, {
        headers: { Accept: 'text/x-ssa, text/plain, */*' },
        signal: controller.signal,
        redirect: 'error',
        cache: 'no-store',
      });
      if (response.status === 429) {
        return NextResponse.json(
          {
            error:
              '弹幕服务触发频率限制，请稍后重试或调高 RATE_LIMIT_MAX_REQUESTS',
          },
          { status: 429 },
        );
      }
      if (!response.ok) throw new Error('upstream');
      const assText = await readResponseTextWithLimit(
        response,
        10 * 1024 * 1024,
      );
      if (!assText.includes('[Script Info]')) throw new Error('format');
      return new NextResponse(assText, {
        status: 200,
        headers: {
          'Content-Type': 'text/x-ssa; charset=utf-8',
          'Content-Disposition': `attachment; filename="danmaku-${id}.ass"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    let rateLimited = false;
    const fetchData = async (target: URL) => {
      const response = await fetch(target, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
        redirect: 'error',
        cache: 'no-store',
      });
      if (response.status === 429) {
        rateLimited = true;
        return {};
      }
      return response.ok ? record(await response.json().catch(() => null)) : {};
    };
    let data =
      action === 'search_episodes' && anime
        ? record(
            await searchKlmEpisodesCached(
              base,
              anime,
              episode,
              20000,
              controller.signal,
            ),
          )
        : await fetchData(url);
    if (rateLimited) {
      return NextResponse.json(
        {
          error:
            '弹幕服务触发频率限制，请稍后重试或调高 RATE_LIMIT_MAX_REQUESTS',
        },
        { status: 429 },
      );
    }
    if (action === 'comment' && !readCommentList(data)) {
      const fallback = new URL(url);
      fallback.searchParams.set('format', 'artplayer.json');
      fallback.searchParams.delete('duration');
      data = await fetchData(fallback);
    }
    if (
      data.success === false ||
      (typeof data.errorCode === 'number' && data.errorCode !== 0)
    )
      throw new Error('upstream');
    let result: object;
    if (action === 'search') {
      if (!Array.isArray(data.animes)) throw new Error('format');
      result = {
        animes: data.animes
          .slice(0, 100)
          .map((entry) => {
            const anime = record(entry);
            const typeDescription = String(anime.typeDescription || '').trim();
            return {
              id: identifier(anime.animeId),
              title: String(anime.animeTitle || ''),
              episodeCount: Number(anime.episodeCount) || 0,
              ...(typeDescription ? { typeDescription } : {}),
            };
          })
          .filter((anime) => anime.id && anime.title),
      };
    } else if (action === 'search_episodes') {
      if (!Array.isArray(data.animes)) throw new Error('format');
      result = {
        animes: data.animes
          .slice(0, 50)
          .map((entry) => {
            const item = record(entry);
            const rawEpisodes = Array.isArray(item.episodes)
              ? item.episodes
              : [];
            const episodes = rawEpisodes
              .slice(0, 2000)
              .map((ep) => {
                const epRecord = record(ep);
                return {
                  episodeId: identifier(epRecord.episodeId),
                  episodeTitle: String(
                    epRecord.episodeTitle || epRecord.title || '',
                  ).trim(),
                };
              })
              .filter((ep) => ep.episodeTitle);
            const animeId = identifier(item.animeId);
            return {
              ...(animeId ? { animeId } : {}),
              animeTitle: String(item.animeTitle || '').trim(),
              episodes,
            };
          })
          .filter((item) => item.animeTitle && item.episodes.length > 0),
      };
    } else if (action === 'episodes') {
      const bangumi = record(data.bangumi);
      if (!Array.isArray(bangumi.episodes)) throw new Error('format');
      result = {
        episodes: bangumi.episodes
          .slice(0, 5000)
          .map((entry) => {
            const episode = record(entry);
            return {
              id: identifier(episode.episodeId),
              title: String(episode.episodeTitle || episode.title || ''),
            };
          })
          .filter((episode) => episode.id),
      };
    } else {
      const comments = readCommentList(data);
      if (!comments) throw new Error('format');
      const duration = Number(data.videoDuration);
      result = {
        danmu: normalizeDanmakuComments(comments, getDanmuLimit(params)),
        metadata:
          Number.isFinite(duration) && duration > 0
            ? { videoDuration: duration }
            : undefined,
      };
    }
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return NextResponse.json(
      {
        error: controller.signal.aborted
          ? '弹幕请求超时或已取消，请重试'
          : '弹幕服务暂不可用，请稍后重试',
      },
      { status: controller.signal.aborted ? 504 : 502 },
    );
  } finally {
    clearTimeout(timeout);
    request.signal?.removeEventListener('abort', abort);
  }
}
