import { danmuItemKey, parseDanmuComment, readCommentList } from './comments';
import { MAX_DANMU_INPUT_ITEMS, sampleDanmuItems } from './sampling';
import type {
  DanmuItem,
  KlmDanmuComment,
  KlmDanmuLoadResult,
  KlmDanmuResponse,
  KlmDanmuSegment,
} from './types';

export type KlmCommentFetchOptions = {
  segmentMode?: boolean;
  segmentStart?: number;
  limit?: number;
  signal?: AbortSignal;
};

export type CommentTarget = { episodeId: string } | { videoUrl: string };

type SegmentManifest = {
  segments: KlmDanmuSegment[];
  videoDuration?: number;
  expiresAt: number;
};

export type FetchKlmJsonFn = <T>(
  apiUrl: string,
  options?: RequestInit,
  timeout?: number,
) => Promise<T | null>;

// 原始描述可能包含平台的临时签名。仅在服务端短暂复用，实例切换时可重新获取。
const manifests = new Map<string, SegmentManifest>();
const MANIFEST_TTL_MS = 5 * 60_000;
const MAX_MANIFESTS = 32;

export function normalizeKlmComments(
  comments: KlmDanmuComment[],
  limit?: number,
): DanmuItem[] {
  const seen = new Set<string>();
  const normalized: DanmuItem[] = [];
  for (const raw of sampleDanmuItems(comments, MAX_DANMU_INPUT_ITEMS)) {
    const item = parseDanmuComment(raw);
    if (
      !item ||
      item.text.includes('弹幕正在赶来') ||
      item.text.includes('官方弹幕库')
    )
      continue;
    const key = danmuItemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(item);
  }
  return sampleDanmuItems(
    normalized.sort((a, b) => a.time - b.time),
    limit,
  );
}

function readDuration(data: KlmDanmuResponse | null) {
  const info = !Array.isArray(data?.comments) ? data?.comments : undefined;
  return [data?.videoDuration, info?.duration].find(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
}

function readManifest(data: KlmDanmuResponse | null): SegmentManifest | null {
  if (
    !data ||
    data.success === false ||
    data.errorCode ||
    Array.isArray(data.comments)
  )
    return null;
  const list = data.comments?.segmentList;
  if (!Array.isArray(list) || list.length <= 2) return null;
  const starts = new Set<number>();
  for (const part of list) {
    if (
      !part ||
      !Number.isFinite(part.segment_start) ||
      !Number.isFinite(part.segment_end) ||
      part.segment_start < 0 ||
      part.segment_end <= part.segment_start ||
      starts.has(part.segment_start) ||
      typeof part.type !== 'string' ||
      !part.type ||
      typeof part.url !== 'string' ||
      !part.url.trim()
    )
      return null;
    starts.add(part.segment_start);
  }
  const segments = [...list].sort((a, b) => a.segment_start - b.segment_start);
  const videoDuration = readDuration(data);
  if (
    videoDuration &&
    segments[segments.length - 1].segment_start >= videoDuration
  )
    return null;
  if (
    data.videoDuration &&
    data.comments?.duration &&
    Math.abs(data.videoDuration - data.comments.duration) > 1
  ) {
    return null;
  }
  return {
    segments,
    videoDuration,
    expiresAt: Date.now() + MANIFEST_TTL_MS,
  };
}

export async function fetchKlmCommentsWithClient(
  fetchKlmJson: FetchKlmJsonFn,
  apiBaseUrl: string,
  target: CommentTarget,
  timeout: number,
  options: KlmCommentFetchOptions,
): Promise<KlmDanmuLoadResult> {
  const { segmentStart, signal, limit } = options;
  const endpoint =
    apiBaseUrl +
    '/api/v2/comment' +
    ('episodeId' in target
      ? '/' + encodeURIComponent(target.episodeId) + '?'
      : '?url=' + encodeURIComponent(target.videoUrl) + '&');
  const whole = (
    comments: KlmDanmuComment[],
    videoDuration?: number,
  ): KlmDanmuLoadResult => ({
    danmu: normalizeKlmComments(comments, limit),
    metadata: videoDuration ? { videoDuration } : undefined,
  });
  let videoDuration: number | undefined;
  const trySegments = options.segmentMode || segmentStart !== undefined;
  if (trySegments) {
    let manifest = manifests.get(endpoint);
    if (!manifest || manifest.expiresAt <= Date.now()) {
      const data = await fetchKlmJson<KlmDanmuResponse>(
        endpoint + 'format=json&duration=true&segmentflag=true',
        { signal },
        timeout,
      );
      videoDuration = readDuration(data);
      const comments = readCommentList(data);
      if (comments?.length) return whole(comments, videoDuration);
      manifest = readManifest(data) ?? undefined;
      if (manifest) {
        manifests.delete(endpoint);
        if (manifests.size >= MAX_MANIFESTS) {
          const oldest = manifests.keys().next().value;
          if (oldest) manifests.delete(oldest);
        }
        manifests.set(endpoint, manifest);
      }
    }
    if (manifest && !signal?.aborted) {
      videoDuration = manifest.videoDuration;
      const segments = manifest.segments;
      const selected =
        segmentStart === undefined
          ? segments.slice(0, 2)
          : segments.filter((s) => s.segment_start === segmentStart);
      const replies = await Promise.all(
        selected.map(async (part) => {
          const response = await fetchKlmJson<KlmDanmuResponse>(
            apiBaseUrl + '/api/v2/segmentcomment?format=json',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(part),
              signal,
            },
            timeout,
          );
          const comments = readCommentList(response);
          return comments ? { start: part.segment_start, comments } : null;
        }),
      );
      const loaded = replies.filter((reply) => reply !== null);
      if (loaded.length) {
        const result = whole(
          loaded.flatMap((reply) => reply.comments),
          videoDuration,
        );
        return {
          danmu: result.danmu,
          metadata: {
            ...target,
            videoDuration,
            partial: true,
            segments:
              segmentStart === undefined
                ? segments.map((s) => ({
                    start: s.segment_start,
                    end: s.segment_end,
                  }))
                : undefined,
            loadedSegments: loaded.map((reply) => reply.start),
          },
        };
      }
      if (!signal?.aborted && manifests.get(endpoint) === manifest) {
        manifests.delete(endpoint);
      }
      if (segmentStart !== undefined && selected.length) return { danmu: [] };
    }
    if (signal?.aborted) return { danmu: [] };
  }
  const formats =
    trySegments && !videoDuration
      ? ['json&duration=true', 'artplayer.json']
      : ['artplayer.json', 'json&duration=true'];
  for (const format of formats) {
    const data = await fetchKlmJson<KlmDanmuResponse>(
      endpoint + 'format=' + format,
      { signal },
      timeout,
    );
    const comments = readCommentList(data);
    if (comments) return whole(comments, readDuration(data) ?? videoDuration);
    if (signal?.aborted) break;
  }
  return { danmu: [] };
}
