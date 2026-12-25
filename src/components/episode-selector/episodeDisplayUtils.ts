/** 估算文本显示宽度：全角字符按 1，半角字符按 0.6 */
export const estimateTextWidth = (text: string): number =>
  Array.from(text).reduce(
    (width, char) => width + (char.charCodeAt(0) > 255 ? 1 : 0.6),
    0,
  );

/** 生成全部集数的显示文本（优先提取「第N集/话」中的数字，否则展示完整标题） */
export function formatEpisodeDisplayTexts(
  episodesTitles: string[] | undefined,
  totalEpisodes: number,
): string[] {
  return Array.from({ length: totalEpisodes }, (_, i) => {
    const title = episodesTitles?.[i];
    if (!title) {
      return String(i + 1);
    }
    const match = title.match(/(?:第)?(\d+)(?:集|话)/);
    if (match) {
      return match[1];
    }
    return title;
  });
}

/** 标题过长时减少每行列数：稍长 4 列；超长标题一行一集，避免文字被截断看不全 */
export function computeEpisodeGridLayout(displayTexts: string[]): {
  gridColumns: 1 | 4 | 5;
  isLongTitle: boolean;
  rowHeight: 56 | 72;
} {
  const maxWidth = displayTexts.reduce(
    (max, text) => Math.max(max, estimateTextWidth(text)),
    0,
  );
  const gridColumns = maxWidth <= 3.5 ? 5 : maxWidth <= 6 ? 4 : 1;
  return {
    gridColumns,
    isLongTitle: gridColumns < 5,
    rowHeight: gridColumns === 1 ? 56 : 72,
  };
}

/** 根据正序/倒序生成分页标签文本 */
export function buildEpisodePageLabels(
  pageCount: number,
  episodesPerPage: number,
  totalEpisodes: number,
  descending: boolean,
): string[] {
  const categoriesAsc = Array.from({ length: pageCount }, (_, i) => {
    const start = i * episodesPerPage + 1;
    const end = Math.min(start + episodesPerPage - 1, totalEpisodes);
    return { start, end };
  });

  if (descending) {
    return [...categoriesAsc]
      .reverse()
      .map(({ start, end }) => `${end}-${start}`);
  }
  return categoriesAsc.map(({ start, end }) => `${start}-${end}`);
}

/** 计算当前分页内要渲染的集数编号列表（1-based） */
export function buildPageEpisodes(
  currentPage: number,
  episodesPerPage: number,
  totalEpisodes: number,
  descending: boolean,
): number[] {
  const currentStart = currentPage * episodesPerPage + 1;
  const currentEnd = Math.min(
    currentStart + episodesPerPage - 1,
    totalEpisodes,
  );
  if (currentEnd < currentStart) return [];
  return Array.from({ length: currentEnd - currentStart + 1 }, (_, i) =>
    descending ? currentEnd - i : currentStart + i,
  );
}
