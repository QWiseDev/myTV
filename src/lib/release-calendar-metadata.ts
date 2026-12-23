import { cleanHtmlTags } from './html-clean.server';
import type { ReleaseCalendarItem } from './types';

const METADATA_CONCURRENCY = 3;
const METADATA_BUDGET_MS = 6000;
const METADATA_CACHE_SECONDS = 24 * 60 * 60;

type Candidate = {
  id: number;
  nm?: string;
  movieAlias?: string;
  rt?: string;
  dir?: string;
  star?: string;
  movieTypeDesc?: string;
  img?: string;
};

function names(value?: string) {
  if (typeof value !== 'string') return [];
  return value
    .split(/[,，、/]/)
    .map((name) => name.trim())
    .filter((name) => name && name !== '未知');
}

function titleKey(title: string) {
  return title.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function matches(item: ReleaseCalendarItem, candidate: Candidate) {
  const types = item.type === 'movie' ? ['电影'] : ['电视剧', '网络剧', '短剧'];
  if (
    !Number.isSafeInteger(candidate.id) ||
    candidate.id <= 0 ||
    !types.includes(candidate.movieTypeDesc ?? '')
  )
    return false;

  const sameTitle = [candidate.nm, ...names(candidate.movieAlias)].some(
    (title) =>
      typeof title === 'string' && titleKey(title) === titleKey(item.title),
  );
  const sameDate = candidate.rt === item.releaseDate;
  const directors = names(candidate.dir);
  const sameDirector = names(item.director).some((name) =>
    directors.includes(name),
  );
  if (sameTitle) return sameDate || sameDirector;
  // 不同译名仅在档期、导演和至少一位主演同时吻合时采用。
  const actors = names(candidate.star);
  return (
    sameDate &&
    sameDirector &&
    names(item.actors).some((name) => actors.includes(name))
  );
}

async function readJson<T>(
  url: URL,
  signal: AbortSignal,
): Promise<T | undefined> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      next: { revalidate: METADATA_CACHE_SECONDS },
      signal,
    });
    if (response.ok) return await response.json();
  } catch {
    // 资料源不可用时，日程仍使用原有字段。
  }
}

async function enrichItem(item: ReleaseCalendarItem, signal: AbortSignal) {
  const search = new URL('https://m.maoyan.com/ajax/search');
  search.search = new URLSearchParams({
    kw: item.title,
    cityId: '1',
    stype: '0',
  }).toString();
  const data = await readJson<{ movies?: { list?: Candidate[] } }>(
    search,
    signal,
  );
  if (!Array.isArray(data?.movies?.list)) return item;
  const candidates = data.movies.list.filter(
    (candidate) => candidate && matches(item, candidate),
  );
  if (candidates.length !== 1) return item;

  const [candidate] = candidates;
  const image =
    typeof candidate.img === 'string' ? URL.parse(candidate.img) : null;
  if (
    image &&
    /^p\d+\.pipi\.cn$/.test(image.hostname) &&
    image.search.startsWith('?imageMogr2/')
  ) {
    image.search = '?imageMogr2/thumbnail/320x480%3E/quality/80';
  }
  const cover =
    image?.protocol === 'https:'
      ? image.href.replace('/w.h/', '/320.450/')
      : item.cover;
  const detail = new URL('https://m.maoyan.com/ajax/detailmovie');
  detail.searchParams.set('movieId', String(candidate.id));
  const dataDetail = await readJson<{
    detailMovie?: { id: number; dra?: string };
  }>(detail, signal);
  const movie = dataDetail?.detailMovie;
  const synopsis =
    movie?.id === candidate.id && typeof movie.dra === 'string'
      ? cleanHtmlTags(movie.dra)
      : '';
  return { ...item, cover, description: synopsis || item.description };
}

export async function enrichReleaseMetadata(
  items: ReleaseCalendarItem[],
  requestSignal: AbortSignal,
) {
  const result = items.slice();
  const entries = items.entries();
  const signal = AbortSignal.any([
    requestSignal,
    AbortSignal.timeout(METADATA_BUDGET_MS),
  ]);
  // 所有条目共用截止时间，避免元数据来源故障拖住整张日程。
  async function worker() {
    for (const [index, item] of entries) {
      if (signal.aborted) break;
      result[index] = await enrichItem(item, signal);
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(items.length, METADATA_CONCURRENCY) },
      worker,
    ),
  );
  return result;
}
