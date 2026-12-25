import {
  cleanSnippet,
  type DoubanMediaSummary,
  fetchJsonWithTimeout,
  type MediaSearchParams,
} from './types';

const DOUBAN_SUGGEST_URL = 'https://movie.douban.com/j/subject_suggest';
const DOUBAN_REXAR_BASE = 'https://m.douban.com/rexxar/api/v2';

const REXAR_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://movie.douban.com/explore',
  Origin: 'https://movie.douban.com',
};

interface DoubanSuggestItem {
  id?: string;
  title?: string;
  year?: string;
  type?: string;
  url?: string;
}

interface DoubanRexarSubject {
  id?: string;
  title?: string;
  original_title?: string;
  year?: string;
  type?: string;
  intro?: string;
  genres?: string[];
  countries?: string[];
  languages?: string[];
  pubdate?: string[];
  episodes_count?: number;
  durations?: string[];
  rating?: { value?: number; count?: number };
  directors?: Array<{ name?: string }>;
  actors?: Array<{ name?: string; roles?: string[] }>;
}

interface DoubanRexarInterestsResponse {
  interests?: Array<{
    comment?: string;
    vote_count?: number;
    create_time?: string;
    rating?: { value?: number };
  }>;
}

export async function searchDoubanMedia(
  variants: string[],
  options: {
    doubanId?: number;
    year?: string;
    mediaType?: MediaSearchParams['mediaType'];
    includeComments: boolean;
  },
): Promise<DoubanMediaSummary | null> {
  let targetId =
    options.doubanId && options.doubanId > 0 ? options.doubanId : null;
  let preferredType: 'movie' | 'tv' | null =
    options.mediaType === 'movie' || options.mediaType === 'tv'
      ? options.mediaType
      : null;
  let candidates: DoubanMediaSummary['candidates'] = [];

  if (!targetId) {
    for (const variant of variants) {
      const list = await fetchJsonWithTimeout<DoubanSuggestItem[]>(
        `${DOUBAN_SUGGEST_URL}?q=${encodeURIComponent(variant)}`,
        {
          headers: {
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://movie.douban.com/',
          },
        },
        true,
      );
      if (!Array.isArray(list) || list.length === 0) continue;

      const mediaOnly = list.filter(
        (item) =>
          item?.id &&
          /^\d+$/.test(item.id) &&
          (item.type === 'movie' || item.type === 'tv' || !item.type),
      );
      if (mediaOnly.length === 0) continue;

      candidates = mediaOnly.slice(0, 5).map((item) => ({
        id: Number(item.id),
        title: item.title || '',
        year: item.year || undefined,
        type: item.type || undefined,
        url: `https://movie.douban.com/subject/${item.id}/`,
      }));

      const matched =
        mediaOnly.find(
          (item) =>
            item.title?.trim() === variant &&
            (!options.year || item.year?.trim() === options.year) &&
            (!preferredType || item.type === preferredType),
        ) ??
        mediaOnly.find(
          (item) =>
            item.title?.trim() === variant &&
            (!options.year || item.year?.trim() === options.year),
        ) ??
        mediaOnly.find((item) => item.title?.trim() === variant) ??
        (options.year
          ? mediaOnly.find((item) => item.year?.trim() === options.year)
          : undefined) ??
        mediaOnly[0];

      if (matched?.id) {
        targetId = Number(matched.id);
        if (matched.type === 'movie' || matched.type === 'tv') {
          preferredType = matched.type;
        }
        break;
      }
    }
  }

  if (!targetId) return null;

  const kinds: Array<'movie' | 'tv'> =
    preferredType === 'tv' ? ['tv', 'movie'] : ['movie', 'tv'];

  let subject: DoubanRexarSubject | null = null;
  let resolvedKind: 'movie' | 'tv' = kinds[0];

  for (const kind of kinds) {
    const data = await fetchJsonWithTimeout<DoubanRexarSubject>(
      `${DOUBAN_REXAR_BASE}/${kind}/${targetId}`,
      { headers: REXAR_HEADERS },
      true,
    );
    if (data && data.title) {
      subject = data;
      resolvedKind = kind;
      break;
    }
  }

  const subjectUrl = `https://movie.douban.com/subject/${targetId}/`;

  if (!subject) {
    const fallbackCandidate = candidates.find((c) => c.id === targetId);
    if (!fallbackCandidate) return null;
    return {
      id: targetId,
      title: fallbackCandidate.title,
      year: fallbackCandidate.year,
      type: resolvedKind,
      url: subjectUrl,
      candidates,
    };
  }

  let hotComments: DoubanMediaSummary['hotComments'];
  if (options.includeComments) {
    const commentsResp =
      await fetchJsonWithTimeout<DoubanRexarInterestsResponse>(
        `${DOUBAN_REXAR_BASE}/${resolvedKind}/${targetId}/interests?count=6&order_by=hot&following=0`,
        { headers: REXAR_HEADERS },
        true,
      );
    if (Array.isArray(commentsResp?.interests)) {
      hotComments = commentsResp.interests
        .filter((item) => Boolean(item?.comment?.trim()))
        .slice(0, 6)
        .map((item) => ({
          rating:
            typeof item.rating?.value === 'number' ? item.rating.value : null,
          comment: cleanSnippet(item.comment, 220),
          voteCount: item.vote_count || 0,
          createdAt: item.create_time || '',
        }));
    }
  }

  return {
    id: targetId,
    title: subject.title || '',
    originalTitle: subject.original_title || undefined,
    year: subject.year || undefined,
    type: resolvedKind,
    url: subjectUrl,
    rating:
      typeof subject.rating?.value === 'number' && subject.rating.value > 0
        ? subject.rating.value
        : null,
    ratingCount: subject.rating?.count || undefined,
    intro: cleanSnippet(subject.intro, 600),
    genres: subject.genres?.slice(0, 8),
    countries: subject.countries?.slice(0, 6),
    languages: subject.languages?.slice(0, 6),
    pubdate: subject.pubdate?.slice(0, 4),
    episodesCount: subject.episodes_count || undefined,
    durations: subject.durations?.slice(0, 3),
    directors: subject.directors
      ?.map((d) => d.name?.trim())
      .filter((n): n is string => Boolean(n))
      .slice(0, 6),
    actors: subject.actors
      ?.filter((a) => Boolean(a.name?.trim()))
      .slice(0, 12)
      .map((a) => ({
        name: a.name?.trim() || '',
        roles: a.roles?.filter(Boolean).slice(0, 2),
      })),
    ...(hotComments && hotComments.length > 0 ? { hotComments } : {}),
    ...(candidates.length > 1 ? { candidates } : {}),
  };
}
