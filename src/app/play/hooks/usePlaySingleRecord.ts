'use client';

import { useEffect, useState } from 'react';

import {
  generateStorageKey,
  getPlayRecordByKey,
  subscribeToDataUpdates,
} from '@/lib/db.client';
import type { PlayRecord } from '@/lib/types';

/**
 * 播放页轻量单条播放记录 Hook：
 * 仅查询当前播放影片的 (source, id) 记录，命中客户端快照时 0 网络，
 * 冷态走 O(1) GET /api/playrecords?key=...，脱离首页 12 条分页与 3s 切屏重验。
 */
export function usePlaySingleRecord(
  source: string,
  id: string,
): Record<string, PlayRecord> | null {
  const [playRecords, setPlayRecords] = useState<Record<
    string,
    PlayRecord
  > | null>(null);

  useEffect(() => {
    if (!source || !id) {
      setPlayRecords({});
      return undefined;
    }

    const targetKey = generateStorageKey(source, id);
    let active = true;

    getPlayRecordByKey(source, id)
      .then((record) => {
        if (!active) return;
        setPlayRecords(record ? { [targetKey]: record } : {});
      })
      .catch(() => {
        if (!active) return;
        setPlayRecords({});
      });

    const unsubscribe = subscribeToDataUpdates<Record<string, PlayRecord>>(
      'playRecordsUpdated',
      (records) => {
        if (!active || !records || typeof records !== 'object') return;
        const nextRecord = records[targetKey];
        setPlayRecords(nextRecord ? { [targetKey]: nextRecord } : {});
      },
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [source, id]);

  return playRecords;
}
