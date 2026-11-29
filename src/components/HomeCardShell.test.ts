/** @jest-environment node */

import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

import tailwindConfig from '../../tailwind.config';

describe('首页卡片 Tailwind 样式', () => {
  it('生成固定卡片宽度和收藏网格规则', async () => {
    const result = await postcss([tailwindcss(tailwindConfig)]).process(
      '@tailwind utilities;',
      { from: undefined },
    );

    expect(result.css).toContain('.w-\\[7\\.5rem\\]');
    expect(result.css).toContain('.min-w-\\[7\\.5rem\\]');
    expect(result.css).toContain('.sm\\:w-\\[11rem\\]');
    expect(result.css).toContain('.sm\\:min-w-\\[11rem\\]');
    expect(result.css).toContain('.md\\:w-\\[12\\.5rem\\]');
    expect(result.css).toContain('.md\\:min-w-\\[12\\.5rem\\]');
    // lg 起 iqiyi 式随视口缩放：按列均分行宽（lg 5 列 / xl 7 列）
    expect(result.css).toContain(
      '.lg\\:w-\\[calc\\(\\(100\\%-96px\\)\\/5\\)\\]',
    );
    expect(result.css).toContain(
      '.xl\\:w-\\[calc\\(\\(100\\%-144px\\)\\/7\\)\\]',
    );
    expect(result.css).toContain('.lg\\:min-w-\\[9\\.5rem\\]');
    expect(result.css).toContain('.xl\\:min-w-\\[8\\.75rem\\]');
    expect(result.css).toContain(
      'grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr))',
    );
  });
});
