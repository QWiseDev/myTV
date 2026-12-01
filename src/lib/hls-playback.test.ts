import { ensureVideoSource } from './hls-playback';

test('投屏地址更新时保留 ManagedMediaSource 的首个 blob 播放源', () => {
  const video = document.createElement('video');
  const mediaSource = document.createElement('source');
  mediaSource.src = 'blob:https://example.org/stream';
  video.appendChild(mediaSource);
  video.setAttribute('disableremoteplayback', '');
  ensureVideoSource(video, '/api/proxy/m3u8?channel=1');
  ensureVideoSource(video, '/api/proxy/m3u8?channel=2');
  ensureVideoSource(video, '/api/proxy/m3u8?channel=2');

  expect(video.children).toHaveLength(2);
  expect(video.firstElementChild).toBe(mediaSource);
  expect(video.lastElementChild?.getAttribute('src')).toBe(
    '/api/proxy/m3u8?channel=2',
  );
  expect(video.hasAttribute('disableremoteplayback')).toBe(false);
});

test('原生播放直接使用 video.src 投屏，并清理上一次的投屏备用地址', () => {
  const video = document.createElement('video');
  ensureVideoSource(video, '/api/proxy/m3u8?channel=1');
  video.src = '/api/proxy/m3u8?channel=2';
  ensureVideoSource(video, '/api/proxy/m3u8?channel=2');

  expect(video.children).toHaveLength(0);
  expect(video.getAttribute('src')).toBe('/api/proxy/m3u8?channel=2');
  expect(video.disableRemotePlayback).toBe(false);
});
