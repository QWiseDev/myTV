import {
  PLAY_STORAGE_KEYS,
  readStorageBoolean,
  readStorageJson,
  readStorageString,
  removeStorageKey,
  writeStorageBoolean,
  writeStorageString,
} from './play-storage';

describe('play-storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('reads, writes, and removes string/boolean/json values safely', () => {
    expect(readStorageBoolean(PLAY_STORAGE_KEYS.blockAdEnabled, true)).toBe(
      true,
    );
    expect(
      readStorageBoolean(PLAY_STORAGE_KEYS.externalDanmuEnabled),
    ).toBeNull();

    expect(writeStorageBoolean(PLAY_STORAGE_KEYS.blockAdEnabled, false)).toBe(
      true,
    );
    expect(readStorageBoolean(PLAY_STORAGE_KEYS.blockAdEnabled, true)).toBe(
      false,
    );

    writeStorageString(PLAY_STORAGE_KEYS.optimizationEnabled, 'true');
    expect(readStorageJson(PLAY_STORAGE_KEYS.optimizationEnabled, false)).toBe(
      true,
    );

    writeStorageString(PLAY_STORAGE_KEYS.optimizationEnabled, '{bad-json');
    expect(readStorageJson(PLAY_STORAGE_KEYS.optimizationEnabled, false)).toBe(
      false,
    );

    removeStorageKey(PLAY_STORAGE_KEYS.blockAdEnabled);
    expect(readStorageString(PLAY_STORAGE_KEYS.blockAdEnabled)).toBeNull();
  });
});
