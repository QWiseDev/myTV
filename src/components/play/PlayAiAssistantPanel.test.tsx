import { fireEvent, render, screen } from '@testing-library/react';

import { SiteProvider } from '@/components/SiteProvider';

import PlayAiAssistantPanel from './PlayAiAssistantPanel';

it('answers the progress shortcut from the live player and keeps it in follow-up history', async () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ message: { role: 'assistant', content: '收到' } }),
  });
  global.fetch = fetchMock;
  try {
    const player = { currentTime: 12, duration: 3600 };
    render(
      <SiteProvider siteName='测试站'>
        <PlayAiAssistantPanel
          contextSource={{
            videoTitle: '三体',
            videoDoubanId: 1,
            currentSource: 'src',
            currentId: '1',
            currentEpisodeIndex: 2,
            totalEpisodes: 30,
            videoDuration: 0,
            detail: null,
            movieDetails: null,
            bangumiDetails: null,
            availableSources: [],
            favorited: false,
            artPlayerRef: { current: player },
          }}
          onClose={jest.fn()}
        />
      </SiteProvider>,
    );
    player.currentTime = 150;
    const prompt = '我现在看到哪一集、什么进度了？';
    fireEvent.click(screen.getByRole('button', { name: prompt }));
    expect(screen.getByText(/第\s*3\s*集.*02:30/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: prompt },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByText('收到')).toBeInTheDocument();
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ai-agent/chat');
    expect(JSON.parse(request.body).messages).toEqual([
      { role: 'user', content: prompt },
      { role: 'assistant', content: expect.stringContaining('02:30') },
      { role: 'user', content: prompt },
    ]);
  } finally {
    global.fetch = originalFetch;
  }
});
