// 内存受限时，起播与播放中使用相同的前向目标、时长上限、后向窗口和字节预算。
export const MEMORY_PRESSURE_BUFFER_LIMITS = {
  medium: {
    maxBufferLength: 5,
    maxMaxBufferLength: 60,
    backBufferLength: 2,
    maxBufferSize: 20_000_000,
  },
  high: {
    maxBufferLength: 3,
    maxMaxBufferLength: 30,
    backBufferLength: 1,
    maxBufferSize: 12_000_000,
  },
  critical: {
    maxBufferLength: 2,
    maxMaxBufferLength: 10,
    backBufferLength: 0.5,
    maxBufferSize: 8_000_000,
  },
} as const;
