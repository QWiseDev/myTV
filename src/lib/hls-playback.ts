import type Hls from 'hls.js';

export function supportsNativeHls(video: HTMLVideoElement): boolean {
  return Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
}

export function getHlsPlaybackMode(
  hls: typeof Hls,
  video?: HTMLVideoElement,
): 'hls.js' | 'native' | 'unsupported' {
  if (hls.isSupported()) return 'hls.js';
  return supportsNativeHls(video ?? document.createElement('video'))
    ? 'native'
    : 'unsupported';
}

export function ensureVideoSource(video: HTMLVideoElement | null, url: string) {
  if (!video || !url) return;
  // ManagedMediaSource 的 blob 源必须留在首位；只维护我们添加的投屏备用源。
  const fallback = video.querySelector<HTMLSourceElement>(
    'source[data-remote-playback]',
  );
  if (video.getAttribute('src') === url || video.src === url) {
    fallback?.remove();
  } else if (fallback) {
    if (fallback.getAttribute('src') !== url) fallback.src = url;
  } else {
    const source = document.createElement('source');
    source.dataset.remotePlayback = '';
    source.src = url;
    video.appendChild(source);
  }
  video.disableRemotePlayback = false;
  video.removeAttribute('disableRemotePlayback');
}
