interface ImageEntry {
  data: ArrayBuffer;
  contentType: string;
  timestamp: number;
  etag?: string;
}

// 图片与台标各自限制总字节数和条目数，按请求当时的策略判断是否过期。
function createImageCache() {
  const entries = new Map<string, ImageEntry>();
  let bytes = 0;
  function remove(key: string) {
    bytes -= entries.get(key)?.data.byteLength ?? 0;
    entries.delete(key);
  }
  return {
    get: (key: string) => entries.get(key),
    set(key: string, value: ImageEntry) {
      remove(key);
      entries.set(key, value);
      bytes += value.data.byteLength;
      while (entries.size > 500 || bytes > 32 * 1024 * 1024) {
        remove(entries.keys().next().value!);
      }
    },
    clear() {
      entries.clear();
      bytes = 0;
    },
  };
}
export const imageCache = createImageCache();
export const logoCache = createImageCache();
