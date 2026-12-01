import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { SiteProvider } from '@/components/SiteProvider';

import HeaderAiAssistantModal from './HeaderAiAssistantModal';

const mockSendMessage = jest.fn();
const mockStop = jest.fn();
const mockClearMessages = jest.fn();

jest.mock('@/hooks/useFrontendAgent', () => ({
  useFrontendAgent: () => ({
    messages: [],
    isRunning: false,
    isThinking: false,
    streamingContent: '',
    liveTraces: [],
    error: null,
    sendMessage: mockSendMessage,
    stop: mockStop,
    clearMessages: mockClearMessages,
  }),
}));

describe('HeaderAiAssistantModal', () => {
  beforeEach(() => {
    mockSendMessage.mockReset();
    mockStop.mockReset();
    mockClearMessages.mockReset();
  });

  it('does not render when closed', () => {
    render(
      <SiteProvider siteName='测试站'>
        <HeaderAiAssistantModal isOpen={false} onClose={jest.fn()} />
      </SiteProvider>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders dialog, sends quick prompt, and closes on Escape or close button', () => {
    const onClose = jest.fn();
    render(
      <SiteProvider siteName='测试站'>
        <HeaderAiAssistantModal isOpen onClose={onClose} currentPath='/' />
      </SiteProvider>,
    );

    expect(
      screen.getByRole('dialog', { name: '爆米花 · 追剧搭子' }),
    ).toBeInTheDocument();

    const quickPrompt = screen.getByRole('button', {
      name: /翻翻我的追剧历史/,
    });
    fireEvent.click(quickPrompt);
    expect(mockSendMessage).toHaveBeenCalledWith(
      '翻翻我的追剧历史，分析下我的口味再安利几部！',
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '关闭爆米花' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
