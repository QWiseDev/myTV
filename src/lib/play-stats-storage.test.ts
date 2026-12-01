/** @jest-environment node */
import { RedisStorage } from './redis.db';
import { UpstashRedisStorage } from './upstash.db';

it.each([
  ['Redis', RedisStorage, '__KLMTV_REDIS_CLIENT__'],
  ['Upstash', UpstashRedisStorage, '__KLMTV_UPSTASH_REDIS_CLIENT__'],
] as const)(
  '%s 读取错误可重试，写登录后立即可读新值',
  async (_, Storage, clientKey) => {
    const exec = jest
      .fn()
      .mockRejectedValueOnce(new Error('读取失败'))
      .mockResolvedValueOnce([{}, { loginCount: '3' }])
      .mockResolvedValueOnce([4, 1])
      .mockResolvedValueOnce([{}, { loginCount: '4' }]);
    const pipeline = {
      exec,
      hgetall: jest.fn(),
      hGetAll: jest.fn(),
      hSet: jest.fn(),
      hset: jest.fn(),
      hincrby: jest.fn().mockReturnThis(),
      hIncrBy: jest.fn().mockReturnThis(),
    };
    const current = async () => ({ loginCount: 3, firstLoginTime: 1 });
    const symbol = Symbol.for(clientKey);
    const client = {
      pipeline: () => pipeline,
      multi: () => pipeline,
      hgetall: current,
      hGetAll: current,
    };
    Reflect.set(globalThis, symbol, client);
    try {
      const storage = new Storage();
      await expect(storage.getUserPlayStat('用户')).rejects.toThrow('读取失败');
      expect((await storage.getUserPlayStat('用户')).loginCount).toBe(3);
      expect((await storage.getUserPlayStat('用户')).loginCount).toBe(3);
      await storage.updateUserLoginStats('用户', Date.now());
      expect((await storage.getUserPlayStat('用户')).loginCount).toBe(4);
      expect(exec).toHaveBeenCalledTimes(4);
    } finally {
      Reflect.deleteProperty(globalThis, symbol);
    }
  },
);
