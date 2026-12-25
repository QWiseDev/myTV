import { API_CONFIG, type ApiSite } from '@/lib/config';
import { cleanHtmlTags } from '@/lib/html-clean.server';
import type { SearchResult } from '@/lib/types';

import {
  type ApiSearchItem,
  mapApiItemToSearchResult,
  parseVodPlayUrl,
} from './play-url-parser';

const M3U8_PATTERN = /(https?:\/\/[^"'\s]+?\.m3u8)/g;

export async function getDetailFromApi(
  apiSite: ApiSite,
  id: string,
): Promise<SearchResult> {
  try {
    const result = await fetchStandardSourceDetail(apiSite, id);
    if (result.episodes.length > 0 || !apiSite.detail) {
      return result;
    }
  } catch (error) {
    if (!apiSite.detail) {
      throw error;
    }
    console.warn(
      `标准详情接口失败，尝试详情页解析 (${apiSite.key}+${id}):`,
      error,
    );
  }

  return handleSpecialSourceDetail(id, apiSite);
}

async function fetchStandardSourceDetail(
  apiSite: ApiSite,
  id: string,
): Promise<SearchResult> {
  const detailUrl = `${apiSite.api}${API_CONFIG.detail.path}${id}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  let data: { list?: ApiSearchItem[] } | null;
  try {
    const response = await fetch(detailUrl, {
      headers: API_CONFIG.detail.headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`详情请求失败: ${response.status}`);
    }

    data = (await response.json()) as { list?: ApiSearchItem[] } | null;
  } finally {
    clearTimeout(timeoutId);
  }

  if (
    !data ||
    !data.list ||
    !Array.isArray(data.list) ||
    data.list.length === 0
  ) {
    throw new Error('获取到的详情内容无效');
  }

  const videoDetail = data.list[0];
  const parsedPlayUrl = parseVodPlayUrl(videoDetail.vod_play_url);
  let { episodes } = parsedPlayUrl;
  const { titles } = parsedPlayUrl;

  if (episodes.length === 0 && videoDetail.vod_content) {
    const matches = videoDetail.vod_content.match(M3U8_PATTERN) || [];
    episodes = matches.map((link: string) => link.replace(/^\$/, ''));
  }

  return mapApiItemToSearchResult(videoDetail, apiSite, {
    id: id.toString(),
    episodes,
    titles,
  });
}

export function parseSpecialSourceDetailHtml(
  html: string,
  id: string,
  apiSite: ApiSite,
): SearchResult {
  let matches: string[] = [];

  if (apiSite.key === 'ffzy') {
    const ffzyPattern =
      /\$(https?:\/\/[^"'\s]+?\/\d{8}\/\d+_[a-f0-9]+\/index\.m3u8)/g;
    matches = html.match(ffzyPattern) || [];
  }

  if (matches.length === 0) {
    const generalPattern = /\$(https?:\/\/[^"'\s]+?\.m3u8)/g;
    matches = html.match(generalPattern) || [];
  }

  matches = Array.from(new Set(matches)).map((link: string) => {
    link = link.substring(1);
    const parenIndex = link.indexOf('(');
    return parenIndex > 0 ? link.substring(0, parenIndex) : link;
  });

  const episodes_titles = Array.from({ length: matches.length }, (_, i) =>
    (i + 1).toString(),
  );

  const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
  const titleText = titleMatch ? titleMatch[1].trim() : '';

  const descMatch = html.match(
    /<div[^>]*class=["']sketch["'][^>]*>([\s\S]*?)<\/div>/,
  );
  const descText = descMatch ? cleanHtmlTags(descMatch[1]) : '';

  const coverMatch = html.match(/(https?:\/\/[^"'\s]+?\.jpg)/g);
  const coverUrl = coverMatch ? coverMatch[0].trim() : '';

  const yearMatch = html.match(/>(\d{4})</);
  const yearText = yearMatch ? yearMatch[1] : 'unknown';

  return {
    id,
    title: titleText,
    poster: coverUrl,
    episodes: matches,
    episodes_titles,
    source: apiSite.key,
    source_name: apiSite.name,
    class: '',
    year: yearText,
    desc: descText,
    type_name: '',
    douban_id: 0,
    remarks: undefined,
  };
}

async function handleSpecialSourceDetail(
  id: string,
  apiSite: ApiSite,
): Promise<SearchResult> {
  const detailUrl = `${apiSite.detail}/index.php/vod/detail/id/${id}.html`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  let html: string;
  try {
    const response = await fetch(detailUrl, {
      headers: API_CONFIG.detail.headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`详情页请求失败: ${response.status}`);
    }

    html = await response.text();
  } finally {
    clearTimeout(timeoutId);
  }

  return parseSpecialSourceDetailHtml(html, id, apiSite);
}
