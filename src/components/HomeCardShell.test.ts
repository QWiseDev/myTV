/** @jest-environment node */

import { execFileSync } from 'child_process';
import path from 'path';

describe('首页卡片 Tailwind 样式', () => {
  it('生成固定卡片宽度和收藏网格规则', () => {
    const globalsCssPath = path.resolve(__dirname, '../app/globals.css');
    // 在原生 Node 24 子进程中运行 @tailwindcss/postcss，绕过 Jest CJS 沙箱对纯 ESM 依赖 magic-string 的限制
    const css = execFileSync(
      process.execPath,
      [
        '-e',
        `
        const postcss = require('postcss');
        const tailwindcss = require('@tailwindcss/postcss');
        postcss([tailwindcss()])
          .process("@import 'tailwindcss';", { from: process.argv[1] })
          .then((res) => process.stdout.write(res.css))
          .catch((err) => { console.error(err); process.exit(1); });
        `,
        globalsCssPath,
      ],
      {
        cwd: path.resolve(__dirname, '../..'),
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      },
    );

    expect(css).toContain('.w-\\[7\\.5rem\\]');
    expect(css).toContain('.min-w-\\[7\\.5rem\\]');
    expect(css).toContain('.sm\\:w-\\[11rem\\]');
    expect(css).toContain('.sm\\:min-w-\\[11rem\\]');
    expect(css).toContain('.md\\:w-\\[12\\.5rem\\]');
    expect(css).toContain('.md\\:min-w-\\[12\\.5rem\\]');
    // lg 起 iqiyi 式随视口缩放：按列均分行宽（lg 5 列 / xl 7 列）
    expect(css).toContain('.lg\\:w-\\[calc\\(\\(100\\%-96px\\)\\/5\\)\\]');
    expect(css).toContain('.xl\\:w-\\[calc\\(\\(100\\%-144px\\)\\/7\\)\\]');
    expect(css).toContain('.lg\\:min-w-\\[9\\.5rem\\]');
    expect(css).toContain('.xl\\:min-w-\\[8\\.75rem\\]');
    expect(css).toMatch(
      /grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(12\.5rem,\s*1fr\)\)/,
    );
  });
});
