// AI 推荐客户端工具：仅保留 AI 回复的展示格式化（AIRecommendModal 已删除，其专用的请求/预设/点击监听等导出一并移除）

/**
 * 影视作品名称的正则匹配模式
 */
const MOVIE_TITLE_PATTERNS = [
  // 《片名》格式
  /《([^》]+)》/g,
  // "片名"格式
  /"([^"]+)"/g,
  // 【片名】格式
  /【([^】]+)】/g,
  // 1. 片名 格式
  /^\d+[.、]\s*(.+?)(?:\s*[（(]|$)/gm,
  // - 片名 格式
  /^[-•]\s*(.+?)(?:\s*[（(]|$)/gm,
];

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从AI回复中提取影视作品名称
 */
function extractMovieTitles(content: string): string[] {
  const titles = new Set<string>();

  MOVIE_TITLE_PATTERNS.forEach((pattern) => {
    let match;
    const globalPattern = new RegExp(pattern.source, pattern.flags);
    while ((match = globalPattern.exec(content)) !== null) {
      const title = match[1]?.trim();
      if (title && title.length > 1 && title.length < 50) {
        // 过滤掉一些非影视作品的内容
        if (
          !title.match(
            /^(推荐|电影|电视剧|综艺|动漫|年|导演|主演|类型|简介|评分)$/,
          )
        ) {
          titles.add(title);
        }
      }
      // 防止无限循环
      if (!pattern.global) break;
    }
  });

  return Array.from(titles);
}

/**
 * 将AI回复中的影视作品名称转换为可点击链接
 */
export function formatAIResponseWithLinks(
  content: string,
  _onTitleClick?: (title: string) => void,
): string {
  let formatted = escapeHtmlText(content);

  // 提取所有影视作品名称
  const titles = extractMovieTitles(content);

  // 只添加视觉样式，不添加点击功能（点击功能由右侧卡片提供）
  titles.forEach((title) => {
    const escapedTitle = escapeHtmlText(title);
    // 替换《片名》格式 - 只添加样式，不添加点击
    formatted = formatted.replace(
      new RegExp(`《${escapeRegExp(escapedTitle)}》`, 'g'),
      () =>
        `<span class="text-blue-600 dark:text-blue-400 font-medium">《${escapedTitle}》</span>`,
    );

    // 替换"片名"格式
    formatted = formatted.replace(
      new RegExp(`"${escapeRegExp(escapedTitle)}"`, 'g'),
      () =>
        `<span class="text-blue-600 dark:text-blue-400 font-medium">"${escapedTitle}"</span>`,
    );

    // 替换【片名】格式
    formatted = formatted.replace(
      new RegExp(`【${escapeRegExp(escapedTitle)}】`, 'g'),
      () =>
        `<span class="text-blue-600 dark:text-blue-400 font-medium">【${escapedTitle}】</span>`,
    );
  });

  // 处理其他markdown格式
  // 处理标题
  formatted = formatted.replace(
    /^### (.*$)/gim,
    '<h3 class="text-lg font-semibold mt-4 mb-2 text-gray-900 dark:text-gray-100">$1</h3>',
  );
  formatted = formatted.replace(
    /^## (.*$)/gim,
    '<h2 class="text-xl font-semibold mt-4 mb-2 text-gray-900 dark:text-gray-100">$1</h2>',
  );
  formatted = formatted.replace(
    /^# (.*$)/gim,
    '<h1 class="text-2xl font-bold mt-4 mb-2 text-gray-900 dark:text-gray-100">$1</h1>',
  );

  // 处理粗体
  formatted = formatted.replace(
    /\*\*(.*?)\*\*/g,
    '<strong class="font-semibold text-gray-900 dark:text-gray-100">$1</strong>',
  );

  // 处理数字列表 - 先匹配整行包括换行符
  formatted = formatted.replace(
    /^\d+[.、]\s*(.*?)(?=\n|$)/gim,
    '<div class="ml-4 text-gray-800 dark:text-gray-200">• $1</div>',
  );

  // 处理普通列表 - 先匹配整行包括换行符
  formatted = formatted.replace(
    /^[-•]\s*(.*?)(?=\n|$)/gim,
    '<div class="ml-4 text-gray-800 dark:text-gray-200">• $1</div>',
  );

  // 清理列表项之间多余的换行符
  formatted = formatted.replace(/(<\/div>)\n+(?=<div class="ml-4)/g, '$1');

  // 处理段落分隔
  formatted = formatted.replace(/\n\n+/g, '<br><br>');

  // 处理剩余的单换行
  formatted = formatted.replace(/\n/g, '<br>');

  return formatted;
}
