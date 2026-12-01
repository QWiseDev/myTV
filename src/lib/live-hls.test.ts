import Hls from 'hls.js';

import * as hlsRuntime from '@/app/play/utils/hlsConfig';

import { m3u8Loader } from './live-hls';

describe('直播播放方式', () => {
  afterEach(() => jest.restoreAllMocks());

  test.each([
    ['hls.js 优先', true, 'probably', 'hls.js'],
    ['原生 HLS 回退', false, 'maybe', 'native'],
    ['浏览器不支持 HLS', false, '', 'unsupported'],
  ] as const)('%s', (_title, supportsJs, nativeSupport, expected) => {
    const sourceUrl = 'https://iptv.test/channel?id=2';
    const url = `/api/proxy/m3u8?url=${encodeURIComponent(sourceUrl)}&klmtv-source=live`;
    const video = document.createElement('video');
    const oldHls = { destroy: jest.fn() };
    video.hls = oldHls;
    jest.spyOn(Hls, 'isSupported').mockReturnValue(supportsJs);
    jest.spyOn(video, 'canPlayType').mockReturnValue(nativeSupport);
    const load = jest.spyOn(Hls.prototype, 'loadSource').mockImplementation();
    const attach = jest
      .spyOn(Hls.prototype, 'attachMedia')
      .mockImplementation();
    const callbacks = {
      onUnsupportedType: jest.fn(),
      onVideoLoadingChange: jest.fn(),
    };

    const supported = m3u8Loader(video, url, Hls, hlsRuntime, {
      getSourceKey: () => 'live',
      errorCounters: { keyLoadErrorCount: 0, lastErrorTime: 0 },
      callbacks,
    });

    expect(supported).toBe(expected !== 'unsupported');
    expect(oldHls.destroy).toHaveBeenCalledTimes(1);
    if (expected === 'hls.js') {
      expect(load).toHaveBeenCalledWith(url);
      expect(attach).toHaveBeenCalledWith(video);
      video.hls.destroy();
    } else {
      expect(load).not.toHaveBeenCalled();
      expect(attach).not.toHaveBeenCalled();
      expect(video.hls).toBeNull();
      if (expected === 'native') {
        expect(video.getAttribute('src')).toBe(url);
        expect(callbacks.onUnsupportedType).not.toHaveBeenCalled();
      } else {
        expect(video.hasAttribute('src')).toBe(false);
        expect(callbacks.onUnsupportedType).toHaveBeenCalledWith(
          'hls-unsupported',
        );
        expect(callbacks.onVideoLoadingChange).toHaveBeenCalledWith(false);
      }
    }
  });
});
