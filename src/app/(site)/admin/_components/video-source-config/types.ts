export interface DataSource {
  name: string;
  key: string;
  api: string;
  detail?: string;
  disabled?: boolean;
  adult?: boolean;
  from: 'config' | 'custom';
}

export type BatchSourceAction =
  | 'batch_enable'
  | 'batch_disable'
  | 'batch_delete';

export interface ImportExportDetail {
  name: string;
  key: string;
  status: 'success' | 'failed' | 'skipped';
  reason?: string;
}

export interface ImportExportResult {
  success: number;
  failed: number;
  skipped: number;
  details: ImportExportDetail[];
}

export interface ImportExportModalState {
  isOpen: boolean;
  mode: 'import' | 'export' | 'result';
  result?: ImportExportResult;
}

export interface ConfirmModalState {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export interface ValidationResultItem {
  key: string;
  name: string;
  status: 'valid' | 'no_results' | 'invalid' | 'validating';
  message: string;
  resultCount: number;
}

export interface ValidationBadgeInfo {
  text: string;
  className: string;
  icon: string;
  message: string;
}

export const EMPTY_NEW_SOURCE: DataSource = {
  name: '',
  key: '',
  api: '',
  detail: '',
  disabled: false,
  adult: false,
  from: 'config',
};

export function getValidationStatusBadge(
  results: ValidationResultItem[],
  sourceKey: string,
): ValidationBadgeInfo | null {
  const result = results.find((r) => r.key === sourceKey);
  if (!result) return null;

  switch (result.status) {
    case 'validating':
      return {
        text: '检测中',
        className:
          'bg-blue-100 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300',
        icon: '⟳',
        message: result.message,
      };
    case 'valid':
      return {
        text: '有效',
        className:
          'bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300',
        icon: '✓',
        message: result.message,
      };
    case 'no_results':
      return {
        text: '无法搜索',
        className:
          'bg-yellow-100 dark:bg-yellow-900/20 text-yellow-800 dark:text-yellow-300',
        icon: '⚠',
        message: result.message,
      };
    case 'invalid':
      return {
        text: '无效',
        className:
          'bg-red-100 dark:bg-red-900/20 text-red-800 dark:text-red-300',
        icon: '✗',
        message: result.message,
      };
    default:
      return null;
  }
}
