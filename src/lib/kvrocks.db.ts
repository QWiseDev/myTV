import { BaseRedisStorage } from './redis-base.db';

export interface KvrocksStorageOptions {
  url?: string;
  clientName?: string;
  globalSymbol?: symbol;
}

export class KvrocksStorage extends BaseRedisStorage {
  constructor(options: KvrocksStorageOptions = {}) {
    const config = {
      url: options.url ?? process.env.KVROCKS_URL!,
      clientName: options.clientName ?? 'Kvrocks',
    };
    const globalSymbol =
      options.globalSymbol ?? Symbol.for('__KLMTV_KVROCKS_CLIENT__');
    super(config, globalSymbol);
  }
}
