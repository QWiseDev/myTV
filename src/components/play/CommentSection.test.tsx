import { fireEvent, render, screen } from '@testing-library/react';

import CommentSection from './CommentSection';

jest.mock('@/hooks/useDoubanComments', () => ({
  useDoubanComments: () => ({
    comments: [
      { id: 'c1', username: '甲', content: '节奏很快', avatar: '', rating: 0 },
    ],
    loading: false,
  }),
}));

test('点击才生成口碑，原评链接定位到已显示的评论，关闭 AI 后收起摘要', async () => {
  const mock = jest.spyOn(global, 'fetch').mockResolvedValue(
    Response.json({
      message: {
        content: JSON.stringify([{ point: '节奏明快', sources: [1] }]),
      },
    }),
  );
  try {
    const page = render(<CommentSection videoDoubanId={123} aiEnabled />);
    const button = screen.getByRole('button', { name: /AI 看口碑.*1 条/ });
    expect(mock).not.toHaveBeenCalled();
    fireEvent.click(button);
    const link = await screen.findByRole('link', { name: '原评 1' });
    expect(
      document.getElementById(link.getAttribute('href')!.slice(1)),
    ).toHaveTextContent('节奏很快');
    page.rerender(<CommentSection videoDoubanId={123} aiEnabled={false} />);
    expect(screen.queryByText('节奏明快')).toBeNull();
  } finally {
    mock.mockRestore();
  }
});
