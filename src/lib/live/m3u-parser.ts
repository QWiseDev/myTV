import { liveFingerprint } from './live-cache';
import type { LiveChannels } from './types';

/**
 * 解析 M3U 文件内容，提取频道信息与 EPG 地址。
 * 支持跳过 #EXTINF 与真实流地址之间的扩展元数据行（如 #EXTVLCOPT / #KODIPROP）。
 */
export function parseM3U(sourceKey: string, m3uContent: string) {
  const channels: LiveChannels['channels'] = [];
  const identities = new Map<string, number>();

  const lines = m3uContent
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let tvgUrl = '';
  let channelIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 检查是否是 #EXTM3U 行，提取 tvg-url
    if (line.startsWith('#EXTM3U')) {
      const tvgUrlMatch = line.match(/(?:x-tvg-url|url-tvg)="([^"]*)"/);
      tvgUrl = tvgUrlMatch ? tvgUrlMatch[1].split(',')[0].trim() : '';
      continue;
    }

    // 检查是否是 #EXTINF 行
    if (line.startsWith('#EXTINF:')) {
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/);
      const tvgId = tvgIdMatch ? tvgIdMatch[1] : '';

      const tvgNameMatch = line.match(/tvg-name="([^"]*)"/);
      const tvgName = tvgNameMatch ? tvgNameMatch[1] : '';

      const tvgLogoMatch = line.match(/tvg-logo="([^"]*)"/);
      const logo = tvgLogoMatch ? tvgLogoMatch[1] : '';

      const groupTitleMatch = line.match(/group-title="([^"]*)"/);
      const group = groupTitleMatch ? groupTitleMatch[1] : '无分组';

      const titleMatch = line.match(/,([^,]*)$/);
      const title = titleMatch ? titleMatch[1].trim() : '';

      const name = title || tvgName || '';

      // 向下查找流地址，跳过 #EXTVLCOPT / #KODIPROP 等中间元数据行
      let j = i + 1;
      while (j < lines.length && lines[j].startsWith('#')) {
        if (lines[j].startsWith('#EXTINF:')) {
          break;
        }
        j++;
      }

      if (j < lines.length && !lines[j].startsWith('#')) {
        const url = lines[j];
        if (name && url) {
          const id = liveFingerprint(
            tvgId.trim() ? ['tvg', tvgId.trim()] : ['name', group, name],
          );
          identities.set(id, (identities.get(id) ?? 0) + 1);
          channels.push({
            id,
            legacyId: `${sourceKey}-${channelIndex}`,
            tvgId,
            name,
            logo,
            group,
            url,
          });
          channelIndex++;
        }
        i = j;
      } else {
        i = j - 1;
      }
    }
  }

  // 同一节目可能有多条线路，重排时用线路身份区分，旧序号仅用于兼容旧链接。
  const unique = new Map<string, LiveChannels['channels'][number]>();
  for (const channel of channels) {
    const suffix =
      identities.get(channel.id) === 1
        ? ''
        : `-${liveFingerprint([channel.group, channel.name, channel.url])}`;
    channel.id = `${sourceKey}-ch-${channel.id}${suffix}`;
    unique.set(channel.id, channel);
  }
  return { tvgUrl, channels: Array.from(unique.values()) };
}
