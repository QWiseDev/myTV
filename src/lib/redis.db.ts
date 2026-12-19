import { BaseRedisStorage } from './redis-base.db';

export interface RedisStorageOptions {
  url?: string;
  clientName?: string;
  globalSymbol?: symbol;
}

export class RedisStorage extends BaseRedisStorage {
  constructor(options: RedisStorageOptions = {}) {
    const config = {
      url: options.url ?? process.env.REDIS_URL!,
      clientName: options.clientName ?? 'Redis',
    };
    const globalSymbol =
      options.globalSymbol ?? Symbol.for('__KLMTV_REDIS_CLIENT__');
    super(config, globalSymbol);
  }
}
