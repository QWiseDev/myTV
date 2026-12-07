import '@testing-library/jest-dom';

// Next 15 的 compiled edge-runtime primitives 依赖较新的 Web API 全局
// （structuredClone / TextEncoderStream 等）。jest 27 的 jsdom/node 沙箱
// 都不会拷贝这些新全局，这里从宿主 realm（vm.runInThisContext）桥接补齐。
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vm = require('node:vm');
const hostGlobal = vm.runInThisContext('globalThis');

for (const key of [
  'structuredClone',
  'TextEncoder',
  'TextDecoder',
  'TextEncoderStream',
  'TextDecoderStream',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  // fetch API 三件套：lib/auth 的 requireUser 顶层引入 next/server（NextRequest 继承 Request），
  // jsdom 沙箱没有这些全局，会导致所有间接依赖 lib/auth 的测试套件加载失败
  'Request',
  'Response',
  'Headers',
  'DOMException',
  'Blob',
  'File',
  'MessagePort',
]) {
  if (
    typeof globalThis[key] === 'undefined' &&
    typeof hostGlobal[key] !== 'undefined'
  ) {
    globalThis[key] = hostGlobal[key];
  }
}

if (
  !globalThis.crypto?.subtle &&
  typeof hostGlobal.crypto?.subtle !== 'undefined'
) {
  Object.defineProperty(globalThis, 'crypto', {
    value: hostGlobal.crypto,
    configurable: true,
    writable: true,
  });
}

if (
  typeof window === 'undefined' &&
  typeof globalThis.fetch !== 'function' &&
  typeof hostGlobal.fetch === 'function'
) {
  globalThis.fetch = hostGlobal.fetch.bind(hostGlobal);
}

// jsdom 沙箱没有 fetch：Header 首页热词等组件会在 effect 中直接调用 fetch，
// 这里给一个安全的默认实现（返回 ok:false 的空响应，调用方按失败分支处理），
// 需要断言请求行为的用例应自行 mock fetch 覆盖
if (typeof window !== 'undefined' && typeof window.fetch !== 'function') {
  window.fetch = () =>
    Promise.resolve(
      new Response(null, { status: 204, headers: { 'X-Jest-Stubs': '1' } }),
    );
}

// jsdom 未实现 matchMedia（LoginModal 用它区分桌面/触屏的自动聚焦行为）。
// 宿主 realm 的 matchMedia 在 node 环境同样不存在，这里给一个恒为 false 的最小实现：
// 测试默认走"触屏不聚焦"分支，需要断言 focus 行为的用例可自行覆盖。
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
}

// Allow router mocks.
// eslint-disable-next-line no-undef
jest.mock('next/router', () => require('next-router-mock'));
