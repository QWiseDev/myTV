export type {
  PlayRecordsAuthoritativeSnapshot,
  PlayRecordsReconciliationResult,
} from './api';
export {
  clearAllPlayRecords,
  deletePlayRecord,
  deletePlayRecordsBatch,
  getAllPlayRecords,
  getPlayRecordByKey,
  getPlayRecordsPage,
  getPlayRecordsRevision,
  PlayRecordsMutationError,
  reconcilePlayRecordsAuthoritative,
  savePlayRecord,
  syncAuthoritativePlayRecords,
} from './api';
