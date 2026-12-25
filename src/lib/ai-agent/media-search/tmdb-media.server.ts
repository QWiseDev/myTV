import { getConfig } from '@/lib/config';

import {
  cleanSnippet,
  fetchJsonWithTimeout,
  type MediaSearchParams,
  type TmdbMediaSummary,
} from './types';

const TMDB_API_BASE = 'https://api.themoviedb.org/3';

interface TmdbMultiItem {
  id: number;
  media_type?: 'movie' | 'tv' | 'person';
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  popularity?: number;
}

interface TmdbMediaDetails {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  vote_average?: number;
  vote_count?: number;
  release_date?: string;
  first_air_date?: string;
  runtime?: number;
  episode_run_time?: number[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  status?: string;
  genres?: Array<{ name?: string }>;
  production_countries?: Array<{ name?: string; iso_3166_1?: string }>;
  credits?: {
    cast?: Array<{ name?: string; character?: string }>;
    crew?: Array<{ name?: string; job?: string }>;
  };
}

interface TmdbSeasonResponse {
  season_number?: number;
  episodes?: Array<{
    episode_number?: number;
    name?: string;
    air_date?: string;
    overview?: string;
    runtime?: number;
  }>;
}

interface TmdbPersonDetails {
  id: number;
  name?: string;
  biography?: string;
  birthday?: string;
  place_of_birth?: string;
  known_for_department?: string;
  combined_credits?: {
    cast?: Array<{
      title?: string;
      name?: string;
      media_type?: string;
      character?: string;
      release_date?: string;
      first_air_date?: string;
      vote_average?: number;
      popularity?: number;
    }>;
  };
}

async function fetchTmdbJson<T>(
  path: string,
  apiKey: string,
  params: Record<string, string> = {},
  language = 'zh-CN',
): Promise<T | null> {
  // v4 Read Access Token（JWT，eyJ 开头）走 Authorization: Bearer 头；v3 key 走 api_key 参数
  const useBearer = apiKey.startsWith('eyJ');
  const url = new URL(`${TMDB_API_BASE}${path}`);
  if (!useBearer) {
    url.searchParams.set('api_key', apiKey);
  }
  url.searchParams.set('language', language);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return fetchJsonWithTimeout<T>(url.toString(), {
    headers: {
      Accept: 'application/json',
      ...(useBearer ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
  });
}

function normalizePositiveInt(value?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    return undefined;
  }
  return Math.floor(value);
}

export async function searchTmdbMedia(
  variants: string[],
  options: {
    year?: string;
    mediaType?: MediaSearchParams['mediaType'];
    seasonNumber?: number;
    episodeNumber?: number;
  },
): Promise<TmdbMediaSummary> {
  const config = await getConfig();
  const apiKey = config.SiteConfig?.TMDBApiKey?.trim();
  const tmdbLanguage = config.SiteConfig?.TMDBLanguage?.trim() || 'zh-CN';
  if (!apiKey) {
    return { configured: false };
  }

  let matched: TmdbMultiItem | undefined;
  for (const variant of variants) {
    const searchResp = await fetchTmdbJson<{ results?: TmdbMultiItem[] }>(
      '/search/multi',
      apiKey,
      { query: variant, include_adult: 'false', page: '1' },
      tmdbLanguage,
    );
    const list = (searchResp?.results || []).filter((item) => {
      if (!item?.id || !item.media_type) return false;
      if (options.mediaType && options.mediaType !== 'auto') {
        return item.media_type === options.mediaType;
      }
      return true;
    });
    if (list.length === 0) continue;

    const getName = (item: TmdbMultiItem) =>
      (item.title || item.name || '').trim();
    const getYear = (item: TmdbMultiItem) =>
      (item.release_date || item.first_air_date || '').slice(0, 4);

    matched =
      list.find(
        (item) =>
          getName(item) === variant &&
          (!options.year || getYear(item) === options.year),
      ) ??
      list.find((item) => getName(item) === variant) ??
      (options.year
        ? list.find((item) => getYear(item) === options.year)
        : undefined) ??
      [...list].sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0];

    if (matched) break;
  }

  if (!matched || !matched.media_type) {
    return { configured: true };
  }

  if (matched.media_type === 'person') {
    const person = await fetchTmdbJson<TmdbPersonDetails>(
      `/person/${matched.id}`,
      apiKey,
      { append_to_response: 'combined_credits' },
      tmdbLanguage,
    );
    if (!person) return { configured: true };

    const topWorks = (person.combined_credits?.cast || [])
      .filter((w) => Boolean(w.title || w.name))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .slice(0, 10)
      .map((w) => ({
        title: w.title || w.name || '',
        year:
          (w.release_date || w.first_air_date || '').slice(0, 4) || undefined,
        mediaType: w.media_type || 'movie',
        character: w.character || undefined,
        rating:
          typeof w.vote_average === 'number' && w.vote_average > 0
            ? Number(w.vote_average.toFixed(1))
            : undefined,
      }));

    return {
      configured: true,
      id: person.id,
      mediaType: 'person',
      title: person.name || '',
      url: `https://www.themoviedb.org/person/${person.id}`,
      person: {
        name: person.name || '',
        biography: cleanSnippet(person.biography, 500) || undefined,
        birthday: person.birthday || undefined,
        placeOfBirth: person.place_of_birth || undefined,
        knownForDepartment: person.known_for_department || undefined,
        topWorks,
      },
    };
  }

  const mediaType = matched.media_type;
  const targetEpisode = normalizePositiveInt(options.episodeNumber);
  const rawSeason = normalizePositiveInt(options.seasonNumber);
  const targetSeason =
    mediaType === 'tv' && (targetEpisode || rawSeason)
      ? rawSeason || 1
      : undefined;

  const [details, seasonData] = await Promise.all([
    fetchTmdbJson<TmdbMediaDetails>(
      `/${mediaType}/${matched.id}`,
      apiKey,
      { append_to_response: 'credits' },
      tmdbLanguage,
    ),
    targetSeason
      ? fetchTmdbJson<TmdbSeasonResponse>(
          `/tv/${matched.id}/season/${targetSeason}`,
          apiKey,
          {},
          tmdbLanguage,
        )
      : null,
  ]);
  if (!details) return { configured: true };

  let episodeDetail: TmdbMediaSummary['episodeDetail'];
  let nearbyEpisodes: TmdbMediaSummary['nearbyEpisodes'];

  if (targetSeason && seasonData) {
    const episodes = seasonData.episodes || [];
    if (episodes.length > 0) {
      if (targetEpisode) {
        const ep = episodes.find((e) => e.episode_number === targetEpisode);
        if (ep) {
          episodeDetail = {
            seasonNumber: targetSeason,
            episodeNumber: ep.episode_number || targetEpisode,
            name: ep.name || `第${targetEpisode}集`,
            airDate: ep.air_date || undefined,
            overview: cleanSnippet(ep.overview, 400) || undefined,
            runtimeMinutes: ep.runtime || undefined,
          };
        }
        const idx = episodes.findIndex(
          (e) => e.episode_number === targetEpisode,
        );
        const start = Math.max(0, (idx >= 0 ? idx : 0) - 2);
        nearbyEpisodes = episodes.slice(start, start + 6).map((e) => ({
          episodeNumber: e.episode_number || 0,
          name: e.name || '',
          airDate: e.air_date || undefined,
        }));
      } else {
        nearbyEpisodes = episodes.slice(0, 8).map((e) => ({
          episodeNumber: e.episode_number || 0,
          name: e.name || '',
          airDate: e.air_date || undefined,
        }));
      }
    }
  }

  const directors = (details.credits?.crew || [])
    .filter((c) => c.job === 'Director' && c.name)
    .map((c) => c.name as string)
    .slice(0, 5);

  const cast = (details.credits?.cast || [])
    .filter((c) => Boolean(c.name))
    .slice(0, 12)
    .map((c) => ({
      name: c.name as string,
      character: c.character || undefined,
    }));

  const releaseDate = details.release_date || details.first_air_date || '';

  return {
    configured: true,
    id: details.id,
    mediaType,
    title: details.title || details.name || '',
    originalTitle: details.original_title || details.original_name || undefined,
    year: releaseDate.slice(0, 4) || undefined,
    url: `https://www.themoviedb.org/${mediaType}/${details.id}`,
    rating:
      typeof details.vote_average === 'number' && details.vote_average > 0
        ? Number(details.vote_average.toFixed(1))
        : null,
    voteCount: details.vote_count || undefined,
    overview: cleanSnippet(details.overview, 600) || undefined,
    genres: details.genres
      ?.map((g) => g.name)
      .filter((n): n is string => Boolean(n)),
    countries: details.production_countries
      ?.map((c) => c.name || c.iso_3166_1)
      .filter((n): n is string => Boolean(n)),
    runtimeMinutes:
      details.runtime || details.episode_run_time?.[0] || undefined,
    numberOfSeasons: details.number_of_seasons || undefined,
    numberOfEpisodes: details.number_of_episodes || undefined,
    status: details.status || undefined,
    directors,
    cast,
    ...(episodeDetail ? { episodeDetail } : {}),
    ...(nearbyEpisodes && nearbyEpisodes.length > 0 ? { nearbyEpisodes } : {}),
  };
}
