import { clearRemotePlaybackSource, ensureVideoSource } from './hls-playback';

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

test('标准 MediaSource 或空 video 不追加投屏备用源，防止原生 HLS 劫持绕过去广告', () => {
  const emptyVideo = document.createElement('video');
  ensureVideoSource(emptyVideo, 'https://example.org/ep14/index.m3u8');
  expect(emptyVideo.children).toHaveLength(0);
  expect(emptyVideo.disableRemotePlayback).toBe(false);

  const mseVideo = document.createElement('video');
  mseVideo.src = 'blob:https://example.org/mse-stream';
  const staleFallback = document.createElement('source');
  staleFallback.dataset.remotePlayback = '';
  staleFallback.src = 'https://example.org/ep13/index.m3u8';
  mseVideo.appendChild(staleFallback);

  ensureVideoSource(mseVideo, 'https://example.org/ep14/index.m3u8');
  expect(mseVideo.children).toHaveLength(0);
  expect(mseVideo.getAttribute('src')).toBe(
    'blob:https://example.org/mse-stream',
  );
});

test('原生播放直接使用 video.src 投屏，并清理上一次的投屏备用地址', () => {
  const video = document.createElement('video');
  const staleFallback = document.createElement('source');
  staleFallback.dataset.remotePlayback = '';
  staleFallback.src = '/api/proxy/m3u8?channel=1';
  video.appendChild(staleFallback);
  video.src = '/api/proxy/m3u8?channel=2';
  ensureVideoSource(video, '/api/proxy/m3u8?channel=2');

  expect(video.children).toHaveLength(0);
  expect(video.getAttribute('src')).toBe('/api/proxy/m3u8?channel=2');
  expect(video.disableRemotePlayback).toBe(false);
});

test('clearRemotePlaybackSource 仅清理投屏备用源而不删除主 source', () => {
  const video = document.createElement('video');
  const mediaSource = document.createElement('source');
  mediaSource.src = 'blob:https://example.org/stream';
  video.appendChild(mediaSource);
  ensureVideoSource(video, 'https://example.org/ep14/index.m3u8');
  expect(video.children).toHaveLength(2);

  clearRemotePlaybackSource(video);
  expect(video.children).toHaveLength(1);
  expect(video.firstElementChild).toBe(mediaSource);
});
