import { render, screen } from '@testing-library/react';

import SimpleMarkdown from './SimpleMarkdown';

describe('SimpleMarkdown', () => {
  it('renders headings, bold text, inline code, lists, and safe links', () => {
    const content = [
      '### 观看进度',
      '',
      '- **当前集数**：第 06 集，共 26 集',
      '- 播放状态：`playing`',
      '',
      '1. 查看 [站内播放](/play?source=s1&id=1)',
      '2. 查看 [豆瓣页面](https://movie.douban.com/subject/123/)',
      '3. 拦截 [危险链接](javascript:alert(1))',
    ].join('\n');

    render(<SimpleMarkdown content={content} />);

    expect(screen.getByText('观看进度')).toBeInTheDocument();
    expect(screen.getByText('当前集数').tagName).toBe('STRONG');
    expect(screen.getByText('playing').tagName).toBe('CODE');

    const internalLink = screen.getByRole('link', { name: '站内播放' });
    expect(internalLink).toHaveAttribute('href', '/play?source=s1&id=1');

    const externalLink = screen.getByRole('link', { name: '豆瓣页面' });
    expect(externalLink).toHaveAttribute(
      'href',
      'https://movie.douban.com/subject/123/',
    );
    expect(externalLink).toHaveAttribute('target', '_blank');

    expect(
      screen.queryByRole('link', { name: '危险链接' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/危险链接/)).toBeInTheDocument();
  });

  it('renders GFM markdown tables with alignment and inline formatting', () => {
    const tableContent = [
      '| 剧名 | 豆瓣评分 | 推荐理由 |',
      '| :--- | :---: | ---: |',
      '| **长安十二时辰** | 8.1 | 紧凑刺激 |',
      '| 风起陇西 | 8.1 | 古装谍战 |',
    ].join('\n');

    render(<SimpleMarkdown content={tableContent} />);

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: '剧名' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '豆瓣评分' })).toHaveClass(
      'text-center',
    );
    expect(screen.getByRole('columnheader', { name: '推荐理由' })).toHaveClass(
      'text-right',
    );
    expect(screen.getByText('长安十二时辰').tagName).toBe('STRONG');
    expect(screen.getByText('古装谍战')).toBeInTheDocument();
  });
});
