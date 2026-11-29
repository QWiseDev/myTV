import {
  DANMAKU_CONFIG_UPDATED_EVENT,
  getDanmakuVisibilityHint,
  getDevicePerformance,
  getOptimizedDanmakuConfig,
  loadDanmakuConfigFromStorage,
  resetDanmakuConfigInStorage,
  saveDanmakuConfigToStorage,
} from './danmakuConfig';

beforeEach(() => localStorage.clear());
it('损坏的缓存不会导致播放器初始化失败', () => {
  localStorage.setItem('danmaku_modes', '{bad');
  localStorage.setItem('danmaku_margin', 'null');
  localStorage.setItem('danmaku_speed', 'NaN');
  expect(loadDanmakuConfigFromStorage()).toMatchObject({
    modes: [0, 1, 2],
    margin: [10, '75%'],
    speed: 5,
  });
});
it('完整保存模式、边距和播放同步参数', () => {
  saveDanmakuConfigToStorage({
    modes: [0],
    margin: [20, '50%'],
    antiOverlap: false,
    synchronousPlayback: false,
  });
  expect(loadDanmakuConfigFromStorage()).toMatchObject({
    modes: [0],
    margin: [20, '50%'],
    antiOverlap: false,
    synchronousPlayback: false,
  });
});

it('非 Chromium 浏览器无 performance.memory 时按中性内存分分级', () => {
  const perfSpy = jest.spyOn(navigator, 'hardwareConcurrency', 'get');
  perfSpy.mockReturnValue(4);
  const result = getDevicePerformance(false);
  expect(result.score).toBeCloseTo(0.75, 5);
  expect(result.level).toBe('high');
  perfSpy.mockRestore();
});

it('不再随机丢弃正常弹幕，并确保 beforeEmit 严格返回 true', () => {
  jest.spyOn(Math, 'random').mockReturnValue(0.99);
  const config = getOptimizedDanmakuConfig(true);
  expect(config.lockTime).toBe(1);
  expect(config.maxLength).toBe(200);

  for (let i = 0; i < 20; i += 1) {
    expect(config.filter?.({ text: `正常弹幕${i}`, time: i })).toBe(true);
  }
  expect(config.filter?.({ text: 'a'.repeat(201), time: 1 })).toBe(false);
  expect(config.filter?.({ text: '😀😃😄😁😆😅', time: 1 })).toBe(false);

  const longEmit = { text: 'b'.repeat(210), time: 1 };
  expect(config.beforeEmit?.(longEmit)).toBe(true);
  expect(longEmit.text.length).toBe(203);
  jest.restoreAllMocks();
});

it('检测滚动弹幕被屏蔽或透明度为 0 的隐身配置', () => {
  expect(getDanmakuVisibilityHint()).toBeNull();
  expect(getDanmakuVisibilityHint({ modes: [1, 2], opacity: 0.5 })).toBe(
    '滚动弹幕已屏蔽',
  );
  expect(getDanmakuVisibilityHint({ modes: [], opacity: 0.5 })).toBe(
    '已屏蔽全部弹幕类型',
  );
  expect(getDanmakuVisibilityHint({ modes: [0, 1, 2], opacity: 0 })).toBe(
    '不透明度为 0%',
  );
  expect(getDanmakuVisibilityHint({ modes: [1, 2], opacity: 0 })).toBe(
    '滚动弹幕已屏蔽、不透明度为 0%',
  );

  localStorage.setItem('danmaku_modes', '[1,2]');
  expect(getDanmakuVisibilityHint()).toBe('滚动弹幕已屏蔽');
});

it('resetDanmakuConfigInStorage 清空本地样式配置并派发更新事件', () => {
  const onUpdate = jest.fn();
  window.addEventListener(DANMAKU_CONFIG_UPDATED_EVENT, onUpdate);
  saveDanmakuConfigToStorage({
    modes: [1, 2],
    opacity: 0,
    fontSize: 36,
    speed: 10,
  });
  localStorage.setItem('danmaku_visible', 'false');

  const defaults = resetDanmakuConfigInStorage();

  expect(defaults).toMatchObject({
    modes: [0, 1, 2],
    opacity: 0.5,
    fontSize: 20,
    speed: 5,
    margin: [10, '75%'],
    visible: true,
    antiOverlap: true,
    synchronousPlayback: true,
  });
  expect(localStorage.getItem('danmaku_modes')).toBeNull();
  expect(localStorage.getItem('danmaku_opacity')).toBeNull();
  expect(localStorage.getItem('danmaku_visible')).toBeNull();
  expect(getDanmakuVisibilityHint()).toBeNull();
  expect(onUpdate).toHaveBeenCalled();
  window.removeEventListener(DANMAKU_CONFIG_UPDATED_EVENT, onUpdate);
});
