import { act, render, screen } from '@testing-library/react';

import LoadingScreen from './LoadingScreen';

jest.mock('@/components/PageLayout', () => {
  return function MockPageLayout({ children }: { children: React.ReactNode }) {
    return <div data-testid='mock-page-layout'>{children}</div>;
  };
});

describe('LoadingScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('renders stage messaging, title context, and speed test progress', () => {
    render(
      <LoadingScreen
        withLayout={false}
        loadingStage='preferring'
        loadingMessage='⚡ 正在优选流畅线路'
        videoTitle='庆余年'
        videoYear='2024'
        speedTestProgress={{
          current: 2,
          total: 5,
          currentSource: '电影天堂',
          result: '1080P | 3.2MB/s | 120ms',
        }}
      />,
    );

    expect(screen.queryByTestId('mock-page-layout')).not.toBeInTheDocument();
    expect(screen.getByText('正在优选流畅线路')).toBeInTheDocument();
    expect(screen.getByText('智能优选')).toBeInTheDocument();
    expect(screen.getAllByText('庆余年').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('2024')).toBeInTheDocument();
    expect(screen.getByText('电影天堂')).toBeInTheDocument();
    expect(screen.getByText('2/5')).toBeInTheDocument();
    expect(screen.getByText('1080P | 3.2MB/s | 120ms')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
  });

  test('shows reassuring slow-wait subtitle after threshold', () => {
    render(
      <LoadingScreen
        withLayout={false}
        loadingStage='searching'
        loadingMessage='正在匹配高清播放线路'
      />,
    );

    expect(
      screen.getByText('正在多站点检索可用片源，请稍候片刻'),
    ).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(4600);
    });

    expect(
      screen.getByText('当前片源响应稍慢，仍在持续连接中，请耐心稍候…'),
    ).toBeInTheDocument();
  });

  test('wraps content with PageLayout by default', () => {
    render(<LoadingScreen loadingStage='entering' />);

    expect(screen.getByTestId('mock-page-layout')).toBeInTheDocument();
    expect(screen.getByText('正在进入影院')).toBeInTheDocument();
  });
});
