import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { SiteVideoMiniCard } from '@/components/ai-assistant/SiteVideoMiniCard';
import AiAssistantChat from '@/components/AiAssistantChat';

const mockStop = jest.fn();
const mockSendMessage = jest.fn();
const mockClearMessages = jest.fn();
const mockUseFrontendAgent = jest.fn();

jest.mock('@/hooks/useFrontendAgent', () => ({
  useFrontendAgent: () => mockUseFrontendAgent(),
}));

describe('AiAssistantChat & SiteVideoMiniCard', () => {
  beforeEach(() => {
    mockStop.mockReset();
    mockSendMessage.mockReset();
    mockClearMessages.mockReset();
    mockUseFrontendAgent.mockReset();
  });

  test('SiteVideoMiniCard resets failed poster state when poster URL changes', () => {
    const { rerender } = render(
      <SiteVideoMiniCard
        video={{
          title: '测试影片',
          poster: 'https://img.example/broken.jpg',
          playPath: '/play?id=1',
        }}
      />,
    );

    const firstImg = screen.getByAltText('测试影片');
    fireEvent.error(firstImg);
    expect(screen.queryByAltText('测试影片')).not.toBeInTheDocument();

    rerender(
      <SiteVideoMiniCard
        video={{
          title: '测试影片',
          poster: 'https://img.example/fixed.jpg',
          playPath: '/play?id=1',
        }}
      />,
    );
    expect(screen.getByAltText('测试影片')).toBeInTheDocument();
  });

  test('renders safe citations only and triggers stop while running', () => {
    mockUseFrontendAgent.mockReturnValue({
      messages: [
        {
          id: 'a1',
          role: 'assistant',
          content: '推荐你看看这部剧',
          citations: [
            {
              title: '安全来源',
              url: 'https://movie.douban.com/subject/123/',
              snippet: '',
              source: 'douban',
            },
            {
              title: '危险来源',
              url: 'javascript:alert(1)',
              snippet: '',
              source: 'evil',
            },
          ],
        },
      ],
      isRunning: true,
      isThinking: true,
      streamingContent: '',
      liveTraces: [],
      error: null,
      sendMessage: mockSendMessage,
      stop: mockStop,
      clearMessages: mockClearMessages,
    });

    render(
      <AiAssistantChat
        tools={[]}
        subtitle='副标题'
        welcomeContent={<div>欢迎</div>}
        quickPrompts={[]}
        placeholder='输入...'
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByRole('link', { name: '安全来源' })).toHaveAttribute(
      'href',
      'https://movie.douban.com/subject/123/',
    );
    expect(
      screen.queryByRole('link', { name: '危险来源' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('危险来源')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }));
    expect(mockStop).toHaveBeenCalledTimes(1);
  });
});
