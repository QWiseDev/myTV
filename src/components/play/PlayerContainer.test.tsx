import { render, screen, within } from '@testing-library/react';
import React from 'react';

import type { ArtPlayerLike } from '@/app/play/utils/danmakuRuntime';

import PlayerContainer from './PlayerContainer';

jest.mock('next/dynamic', () => () => () => null);
jest.mock('@/components/AIRecommendButton', () => () => null);

describe('PlayerContainer 顶部标题与小标题', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.head
      .querySelectorAll('#art-fullscreen-top-title-style')
      .forEach((node) => node.remove());
  });

  test('展示影片名、集数和每集小标题，并同步到 Artplayer 全屏顶部栏', () => {
    const playerRoot = document.createElement('div');
    playerRoot.className = 'art-video-player';
    document.body.appendChild(playerRoot);

    const artPlayerRef = {
      current: {
        template: { $player: playerRoot },
      } as ArtPlayerLike,
    };

    const { container, rerender, unmount } = render(
      <PlayerContainer
        detailTitle='庆余年'
        episodeName='范闲初入京都'
        episodeIndex={0}
        totalEpisodes={46}
        artPlayerRef={artPlayerRef}
        duration={2700}
        isSkipSettingOpen={false}
        onSkipSettingChange={jest.fn()}
        isEpisodeSelectorCollapsed={false}
      />,
    );

    const outer = within(container);
    expect(outer.getByText('庆余年')).toBeInTheDocument();
    expect(outer.getByText('第1集')).toBeInTheDocument();
    expect(outer.getByTestId('player-episode-subtitle')).toHaveTextContent(
      '范闲初入京都',
    );
    expect(artPlayerRef.current.title).toBe('庆余年 - 第1集 范闲初入京都');

    const fullscreenBar = playerRoot.querySelector('.art-top-title-bar');
    expect(fullscreenBar).not.toBeNull();
    expect(fullscreenBar?.textContent).toBe('庆余年第1集·范闲初入京都');

    // 切到下一集且只拿到纯集数时，不重复显示「第2集 第02集」
    rerender(
      <PlayerContainer
        detailTitle='庆余年'
        episodeName='第02集'
        episodeIndex={1}
        totalEpisodes={46}
        artPlayerRef={artPlayerRef}
        duration={2700}
        isSkipSettingOpen={false}
        onSkipSettingChange={jest.fn()}
        isEpisodeSelectorCollapsed={false}
      />,
    );

    expect(outer.getByText('第2集')).toBeInTheDocument();
    expect(outer.queryByTestId('player-episode-subtitle')).toBeNull();
    expect(artPlayerRef.current.title).toBe('庆余年 - 第2集');
    expect(playerRoot.querySelector('.art-top-title-bar')?.textContent).toBe(
      '庆余年第2集',
    );

    unmount();
    expect(playerRoot.querySelector('.art-top-title-bar')).toBeNull();
  });

  test('单集电影不展示多余的第1集标签', () => {
    const artPlayerRef = { current: null };

    render(
      <PlayerContainer
        detailTitle='流浪地球'
        episodeName=''
        episodeIndex={0}
        totalEpisodes={1}
        artPlayerRef={artPlayerRef}
        duration={7200}
        isSkipSettingOpen={false}
        onSkipSettingChange={jest.fn()}
        isEpisodeSelectorCollapsed={false}
      />,
    );

    expect(screen.getByText('流浪地球')).toBeInTheDocument();
    expect(screen.queryByText('第1集')).toBeNull();
  });
});
