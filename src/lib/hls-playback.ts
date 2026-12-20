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

export function clearRemotePlaybackSource(video: HTMLVideoElement | null) {
  video
    ?.querySelector<HTMLSourceElement>('source[data-remote-playback]')
    ?.remove();
}

export function ensureVideoSource(video: HTMLVideoElement | null, url: string) {
  if (!video || !url) return;
  // 仅在 ManagedMediaSource 模式下（hls.js 已挂载首个 <source src="blob:...">）
  // 才追加投屏备用 <source>；标准 MediaSource（video.src = blob:...）或未挂载前
  // 绝不能挂载裸 m3u8 <source>，否则在支持原生 HLS 的浏览器（如 Chrome 159+/Safari）
  // 中一旦 video.src 为空或 hls.destroy()/detachMedia() 触发 video.load()，
  // 浏览器会静默切到原生 HLS 播放并绕过 hls.js 去广告。
  const fallback = video.querySelector<HTMLSourceElement>(
    'source[data-remote-playback]',
  );
  const hasPrimarySourceElement = Boolean(
    video.querySelector('source:not([data-remote-playback])'),
  );
  if (
    video.getAttribute('src') === url ||
    video.src === url ||
    !hasPrimarySourceElement
  ) {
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
