import { db } from './db';
import type { ReleaseCalendarResult } from './types';

// 日历缓存键
const CALENDAR_DATA_KEY = 'calendar:release_calendar_data';
const CALENDAR_TIME_KEY = 'calendar:release_calendar_time';
const CACHE_DURATION = 24 * 60 * 60 * 1000; // 24小时缓存

// 日历数据库缓存管理器
export class CalendarCacheManager {
  // 保存日历数据到数据库
  static async saveCalendarData(data: unknown): Promise<boolean> {
    try {
      const timestamp = Date.now().toString();
      const expireSeconds = Math.floor(CACHE_DURATION / 1000);

      await Promise.all([
        db.setCache(CALENDAR_DATA_KEY, data, expireSeconds),
        db.setCache(CALENDAR_TIME_KEY, timestamp, expireSeconds),
      ]);

      return true;
    } catch (error) {
      console.error('❌ 保存日历数据到数据库缓存失败:', error);
      return false;
    }
  }

  // 从数据库获取日历缓存数据
  static async getCalendarData(): Promise<ReleaseCalendarResult | null> {
    try {
      const [dataValue, timeStr] = await Promise.all([
        db.getCache(CALENDAR_DATA_KEY),
        db.getCache(CALENDAR_TIME_KEY),
      ]);

      if (!dataValue || !timeStr) {
        return null;
      }

      // 检查缓存是否过期
      const age = Date.now() - Number(timeStr);
      if (!Number.isFinite(age) || age >= CACHE_DURATION) {
        // 依靠原有 TTL 回收，避免和并发刷新争用同一对缓存键。
        return null;
      }

      let data: ReleaseCalendarResult;
      if (typeof dataValue === 'string') {
        data = JSON.parse(dataValue) as ReleaseCalendarResult;
      } else if (typeof dataValue === 'object' && dataValue !== null) {
        data = dataValue as ReleaseCalendarResult;
      } else {
        console.warn('⚠️ 数据库返回的日历缓存格式不正确:', typeof dataValue);
        return null;
      }

      return Array.isArray(data?.items) ? data : null;
    } catch (error) {
      console.error('❌ 从数据库读取日历缓存失败:', error);
      return null;
    }
  }

  // 清除日历缓存
  static async clearCalendarData(): Promise<void> {
    try {
      await Promise.all([
        db.deleteCache(CALENDAR_DATA_KEY),
        db.deleteCache(CALENDAR_TIME_KEY),
      ]);
    } catch (error) {
      console.error('❌ 清除数据库日历缓存失败:', error);
    }
  }

  // 检查缓存是否有效
  static async isCacheValid(): Promise<boolean> {
    try {
      const timeStr = await db.getCache(CALENDAR_TIME_KEY);

      if (!timeStr) {
        return false;
      }

      const age = Date.now() - parseInt(timeStr);
      return age < CACHE_DURATION;
    } catch (error) {
      console.error('检查缓存有效性失败:', error);
      return false;
    }
  }
}
