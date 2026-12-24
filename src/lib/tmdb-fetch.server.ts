import { getConfig } from '@/lib/config';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_FETCH_TIMEOUT_MS = 6000;

/**
 * 检查 TMDB 演员搜索是否已配置并启用
 */
export async function isTMDBEnabled(): Promise<boolean> {
  const config = await getConfig();
  return !!(
    config.SiteConfig.EnableTMDBActorSearch && config.SiteConfig.TMDBApiKey
  );
}

/**
 * 调用 TMDB API 的通用服务端函数（自动识别 v4 Bearer Token 与 v3 api_key）
 */
export async function fetchTMDB<T>(
  endpoint: string,
  params: Record<string, string> = {},
): Promise<T> {
  const config = await getConfig();

  if (!config.SiteConfig.TMDBApiKey) {
    throw new Error('TMDB API Key 未配置');
  }

  const apiKey = config.SiteConfig.TMDBApiKey;
  const useBearer = apiKey.startsWith('eyJ');

  const url = new URL(`${TMDB_BASE_URL}${endpoint}`);
  if (!useBearer) {
    url.searchParams.append('api_key', apiKey);
  }
  url.searchParams.append(
    'language',
    config.SiteConfig.TMDBLanguage || 'zh-CN',
  );

  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.append(key, value);
  });

  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(useBearer ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    signal: AbortSignal.timeout(TMDB_FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`TMDB API错误: ${response.status} ${response.statusText}`);
  }

  return await response.json();
}
