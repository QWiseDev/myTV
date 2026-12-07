'use client';

import { useEffect, useState } from 'react';

import {
  generateStorageKey,
  getPlayRecordByKey,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import type { PlayRecord } from '@/lib/types';

const EMPTY_PLAY_RECORDS: Record<string, PlayRecord> = {};

/**
 * 播放页轻量单条播放记录 Hook：
 * 仅查询当前播放影片的 (source, id) 记录，命中客户端快照时 0 网络，
 * 冷态走 O(1) GET /api/playrecords?key=...，脱离首页 12 条分页与 3s 切屏重验。
 */
export function usePlaySingleRecord(
  source: string,
  id: string,
): Record<string, PlayRecord> | null {
  const [recordState, setRecordState] = useState<{
    key: string;
    records: Record<string, PlayRecord>;
  } | null>(null);

  const targetKey = source && id ? generateStorageKey(source, id) : '';

  useEffect(() => {
    if (!source || !id || !targetKey) {
      return undefined;
    }

    let active = true;

    getPlayRecordByKey(source, id)
      .then((record) => {
        if (!active) return;
        setRecordState({
          key: targetKey,
          records: record ? { [targetKey]: record } : EMPTY_PLAY_RECORDS,
        });
      })
      .catch(() => {
        if (!active) return;
        setRecordState({ key: targetKey, records: EMPTY_PLAY_RECORDS });
      });

    const unsubscribe = subscribeToDataUpdates<Record<string, PlayRecord>>(
      'playRecordsUpdated',
      (records) => {
        if (!active || !records || typeof records !== 'object') return;
        const nextRecord = records[targetKey];
        setRecordState({
          key: targetKey,
          records: nextRecord
            ? { [targetKey]: nextRecord }
            : EMPTY_PLAY_RECORDS,
        });
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [source, id, targetKey]);

  if (!targetKey) {
    return EMPTY_PLAY_RECORDS;
  }

  return recordState?.key === targetKey ? recordState.records : null;
}
