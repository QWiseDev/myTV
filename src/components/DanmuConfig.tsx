'use client';

import {
  AlertCircle,
  CheckCircle,
  FileText,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { useState } from 'react';

import { AdminConfig } from '@/lib/admin.types';

interface DanmuConfigProps {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}

const EXAMPLE_DANMU_API_BASE = 'https://your-danmu-api.example.com';

const DanmuConfig = ({ config, refreshConfig }: DanmuConfigProps) => {
  const [isLoading, setIsLoading] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [serviceLogs, setServiceLogs] = useState('');
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [prevConfig, setPrevConfig] = useState(config);
  const [apiBaseUrl, setApiBaseUrl] = useState(
    () => config?.DanmuConfig?.apiBaseUrl || '',
  );

  if (prevConfig !== config) {
    setPrevConfig(config);
    setApiBaseUrl(config?.DanmuConfig?.apiBaseUrl || '');
  }

  const showMessage = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 3000);
  };

  const handleTest = async () => {
    const trimmedUrl = apiBaseUrl.trim();
    if (!trimmedUrl) {
      showMessage('error', '请先填写弹幕 API 地址');
      return;
    }

    try {
      new URL(trimmedUrl);
    } catch {
      showMessage('error', '弹幕 API 地址格式不正确');
      return;
    }

    setIsTesting(true);
    try {
      const response = await fetch('/api/admin/danmu/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiBaseUrl: trimmedUrl }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || '连接测试失败');
      }

      const rateLimitTip =
        typeof result.rateLimitMaxRequests === 'number' &&
        result.rateLimitMaxRequests > 0 &&
        result.rateLimitMaxRequests <= 10
          ? `（当前限流 ${result.rateLimitMaxRequests} 次/分，多用户反代建议将 RATE_LIMIT_MAX_REQUESTS 设为 0）`
          : '';
      showMessage(
        'success',
        result.version
          ? `弹幕 API 连接正常，版本 ${result.version}${rateLimitTip}`
          : `弹幕 API 连接正常${rateLimitTip}`,
      );
    } catch (error) {
      showMessage(
        'error',
        error instanceof Error ? error.message : '连接测试失败',
      );
    } finally {
      setIsTesting(false);
    }
  };

  const handleLoadLogs = async () => {
    setIsLoadingLogs(true);
    setShowLogs(true);
    try {
      const response = await fetch('/api/admin/danmu/logs');
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || '获取弹幕日志失败');
      }
      setServiceLogs(result.logs || '暂无日志');
    } catch (error) {
      showMessage(
        'error',
        error instanceof Error ? error.message : '获取弹幕日志失败',
      );
    } finally {
      setIsLoadingLogs(false);
    }
  };

  const handleSave = async () => {
    const trimmedUrl = apiBaseUrl.trim();

    if (trimmedUrl) {
      try {
        new URL(trimmedUrl);
      } catch {
        showMessage('error', '弹幕 API 地址格式不正确');
        return;
      }
    }

    setIsLoading(true);
    try {
      const response = await fetch('/api/admin/danmu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiBaseUrl: trimmedUrl }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || '保存失败');
      }

      showMessage(
        'success',
        trimmedUrl ? '弹幕配置保存成功' : '已清空弹幕 API 地址',
      );
      await refreshConfig();
    } catch (error) {
      showMessage('error', error instanceof Error ? error.message : '保存失败');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className='bg-white dark:bg-gray-800 rounded-lg shadow-md p-6'>
      <div className='flex items-center gap-3 mb-6'>
        <MessageSquare className='h-6 w-6 text-blue-600' />
        <div>
          <h2 className='text-xl font-bold text-gray-900 dark:text-gray-100'>
            弹幕配置
          </h2>
          <p className='text-sm text-gray-600 dark:text-gray-400'>
            配置 huangxd-/danmu_api 兼容服务地址，用于获取第三方平台弹幕。
          </p>
        </div>
      </div>

      {message && (
        <div
          className={`mb-4 p-4 rounded-lg flex items-center gap-2 ${
            message.type === 'success'
              ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400'
              : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400'
          }`}
        >
          {message.type === 'success' ? (
            <CheckCircle className='h-5 w-5' />
          ) : (
            <AlertCircle className='h-5 w-5' />
          )}
          {message.text}
        </div>
      )}

      <div className='space-y-4'>
        <div>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            弹幕 API 地址
          </label>
          <input
            type='url'
            value={apiBaseUrl}
            onChange={(e) => setApiBaseUrl(e.target.value)}
            placeholder={EXAMPLE_DANMU_API_BASE}
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-gray-100'
          />
          <p className='mt-1 text-sm text-gray-500 dark:text-gray-400'>
            填写你自建的 danmu_api 服务根地址。未配置时不会请求自建弹幕 API。
          </p>
        </div>

        <div className='flex flex-wrap justify-end gap-3'>
          {Boolean(config?.DanmuConfig?.apiBaseUrl) && (
            <button
              type='button'
              onClick={handleLoadLogs}
              disabled={isLoading || isTesting || isLoadingLogs}
              className='inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50'
            >
              <FileText className='h-4 w-4' />
              {isLoadingLogs ? '加载日志中...' : '查看服务日志'}
            </button>
          )}
          <button
            onClick={handleTest}
            disabled={isLoading || isTesting}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              isLoading || isTesting
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                : 'bg-green-600 text-white hover:bg-green-700'
            }`}
          >
            <CheckCircle className='h-4 w-4' />
            {isTesting ? '测试中...' : '测试连接'}
          </button>
          <button
            onClick={handleSave}
            disabled={isLoading || isTesting}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              isLoading || isTesting
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                : 'bg-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {isLoading ? '保存中...' : '保存配置'}
          </button>
        </div>

        {showLogs && (
          <div className='mt-4 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 p-3'>
            <div className='mb-2 flex items-center justify-between gap-2'>
              <span className='text-xs font-medium text-gray-700 dark:text-gray-300'>
                弹幕服务近期日志（/api/logs）
              </span>
              <div className='flex items-center gap-2'>
                <button
                  type='button'
                  onClick={handleLoadLogs}
                  disabled={isLoadingLogs}
                  className='inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400 disabled:opacity-50'
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isLoadingLogs ? 'animate-spin' : ''}`}
                  />
                  刷新
                </button>
                <button
                  type='button'
                  onClick={() => setShowLogs(false)}
                  className='text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
                >
                  收起
                </button>
              </div>
            </div>
            <pre className='max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-black/90 p-3 font-mono text-[11px] leading-relaxed text-gray-100'>
              {serviceLogs || (isLoadingLogs ? '正在拉取日志...' : '暂无日志')}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};

export default DanmuConfig;
