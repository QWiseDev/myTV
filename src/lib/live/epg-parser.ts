import { safeFetch } from '@/lib/url-safety';

const MAX_EPG_BYTES = 32 * 1024 * 1024; // 32MB 上限，防止恶意/超大 EPG XML 触发 OOM
const MAX_EPG_LINE_CHARS = 64 * 1024;

export function normalizeTvgId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-_\s财经高清卫视电视台]/g, '')
    .replace(/cctv(\d+)/g, 'cctv$1');
}

export function createTvgIdMatcher(tvgIds: string[]) {
  const exactMatch = new Set(tvgIds);
  const normalizedMap = new Map<string, string>();

  tvgIds.forEach((tvgId) => {
    const normalized = normalizeTvgId(tvgId);
    if (normalized) {
      normalizedMap.set(normalized, tvgId);
    }
  });

  return {
    hasExact: (channelId: string) => exactMatch.has(channelId),
    findMatch: (channelId: string): string | null => {
      if (exactMatch.has(channelId)) {
        return channelId;
      }

      const normalizedChannel = normalizeTvgId(channelId);
      if (!normalizedChannel) {
        return null;
      }

      const direct = normalizedMap.get(normalizedChannel);
      if (direct) {
        return direct;
      }

      // 部分匹配：处理常见的频道名称变体（如 北京卫视 <-> 北京）
      if (normalizedChannel.length >= 2) {
        for (const [normalizedTvg, originalTvg] of normalizedMap.entries()) {
          if (
            normalizedTvg.length >= 2 &&
            (normalizedTvg.includes(normalizedChannel) ||
              normalizedChannel.includes(normalizedTvg))
          ) {
            return originalTvg;
          }
        }
      }

      return null;
    },
  };
}

export async function parseEpg(
  epgUrl: string,
  ua: string,
  tvgIds: string[],
): Promise<{
  [key: string]: {
    start: string;
    end: string;
    title: string;
  }[];
}> {
  if (!epgUrl) {
    return {};
  }

  const matcher = createTvgIdMatcher(tvgIds);
  const result: {
    [key: string]: { start: string; end: string; title: string }[];
  } = {};
  const channelMapping = new Map<string, string>();

  try {
    const response = await safeFetch(epgUrl, {
      allowHttp: true,
      headers: {
        'User-Agent': ua,
      },
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return {};
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_EPG_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return {};
    }

    const reader = response.body?.getReader();
    if (!reader) {
      return {};
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let totalBytes = 0;
    let currentEpgChannelId = '';
    let currentMappedTvgId = '';
    let currentProgram: { start: string; end: string; title: string } | null =
      null;
    let shouldSkipCurrentProgram = false;

    const resetCurrentProgram = () => {
      currentProgram = null;
      currentEpgChannelId = '';
      currentMappedTvgId = '';
      shouldSkipCurrentProgram = false;
    };

    const processLine = (line: string) => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return;

      if (trimmedLine.startsWith('<channel id="')) {
        const channelIdMatch = trimmedLine.match(/id="([^"]*)"/);
        if (channelIdMatch) {
          const epgChannelId = channelIdMatch[1];
          const matchedTvgId = matcher.findMatch(epgChannelId);
          if (matchedTvgId) {
            channelMapping.set(epgChannelId, matchedTvgId);
          }
        }
      }

      if (trimmedLine.startsWith('<programme')) {
        const channelMatch = trimmedLine.match(/channel="([^"]*)"/);
        currentEpgChannelId = channelMatch ? channelMatch[1] : '';
        currentMappedTvgId = channelMapping.get(currentEpgChannelId) || '';

        const startMatch = trimmedLine.match(/start="([^"]*)"/);
        const start = startMatch ? startMatch[1] : '';

        const endMatch = trimmedLine.match(/stop="([^"]*)"/);
        const end = endMatch ? endMatch[1] : '';

        if (currentMappedTvgId && start && end) {
          currentProgram = { start, end, title: '' };
          shouldSkipCurrentProgram = false;
        } else {
          shouldSkipCurrentProgram = true;
        }
      }

      // 兼容单行压缩与多行 EPG XML 中的 <title> 标签
      if (
        currentProgram &&
        !shouldSkipCurrentProgram &&
        currentMappedTvgId &&
        trimmedLine.includes('<title')
      ) {
        const titleMatch = trimmedLine.match(
          /<title(?:\s+[^>]*)?>(.*?)<\/title>/,
        );
        if (titleMatch) {
          currentProgram.title = titleMatch[1];
          if (!result[currentMappedTvgId]) {
            result[currentMappedTvgId] = [];
          }
          result[currentMappedTvgId].push({ ...currentProgram });
          currentProgram = null;
        }
      }

      if (trimmedLine.includes('</programme>')) {
        resetCurrentProgram();
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.length > 0 && buffer.length <= MAX_EPG_LINE_CHARS) {
            processLine(buffer);
          }
          break;
        }

        totalBytes += value.byteLength;
        if (totalBytes > MAX_EPG_BYTES) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > MAX_EPG_LINE_CHARS && !buffer.includes('\n')) {
          break;
        }

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          processLine(line);
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch {
    return {};
  }

  return result;
}
