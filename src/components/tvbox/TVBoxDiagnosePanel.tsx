'use client';

import { AlertCircle, CheckCircle } from 'lucide-react';

export interface TVBoxDiagnoseResult {
  ok?: boolean;
  pass?: boolean;
  status?: number;
  contentType?: string;
  hasJson?: boolean;
  receivedToken?: string;
  size?: number;
  sitesCount?: number;
  livesCount?: number;
  parsesCount?: number;
  privateApis?: number;
  configUrl?: string;
  spider?: string;
  spiderPrivate?: boolean;
  spiderReachable?: boolean;
  spiderStatus?: number;
  spiderSizeKB?: number;
  spiderLastModified?: string;
  spider_url?: string;
  spider_md5?: string;
  spider_cached?: boolean;
  spider_real_size?: number;
  spider_tried?: number;
  spider_success?: boolean;
  spider_backup?: string;
  issues?: string[];
}

interface TVBoxDiagnosePanelProps {
  result: TVBoxDiagnoseResult;
}

export function TVBoxDiagnosePanel({ result }: TVBoxDiagnosePanelProps) {
  return (
    <div
      className={`border rounded-lg p-4 ${
        result.pass
          ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800'
          : 'bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800'
      }`}
    >
      <div className='flex items-center gap-2 mb-3'>
        {result.pass ? (
          <CheckCircle className='h-5 w-5 text-green-600 dark:text-green-400' />
        ) : (
          <AlertCircle className='h-5 w-5 text-yellow-600 dark:text-yellow-400' />
        )}
        <h3
          className={`text-sm font-semibold ${
            result.pass
              ? 'text-green-900 dark:text-green-300'
              : 'text-yellow-900 dark:text-yellow-300'
          }`}
        >
          诊断结果 {result.pass ? '✓ 通过' : '⚠ 发现问题'}
        </h3>
      </div>

      <div className='space-y-2 text-sm'>
        <div className='grid grid-cols-2 gap-2'>
          <div className='text-gray-600 dark:text-gray-400'>状态码:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.status}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>Content-Type:</div>
          <div className='text-gray-900 dark:text-gray-100 text-xs'>
            {result.contentType || 'N/A'}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>JSON解析:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.hasJson ? (
              <span className='text-green-600 dark:text-green-400'>✓ 成功</span>
            ) : (
              <span className='text-red-600 dark:text-red-400'>✗ 失败</span>
            )}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>接收到的Token:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.receivedToken || 'none'}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>配置大小:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.size} 字节
          </div>

          <div className='text-gray-600 dark:text-gray-400'>影视源数量:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.sitesCount}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>直播源数量:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.livesCount}
          </div>

          <div className='text-gray-600 dark:text-gray-400'>解析源数量:</div>
          <div className='text-gray-900 dark:text-gray-100'>
            {result.parsesCount}
          </div>

          {result.privateApis !== undefined && (
            <>
              <div className='text-gray-600 dark:text-gray-400'>
                私网API数量:
              </div>
              <div className='text-gray-900 dark:text-gray-100'>
                {result.privateApis > 0 ? (
                  <span className='text-yellow-600 dark:text-yellow-400'>
                    {result.privateApis}
                  </span>
                ) : (
                  <span className='text-green-600 dark:text-green-400'>0</span>
                )}
              </div>
            </>
          )}
        </div>

        {result.configUrl && (
          <div className='mt-3 pt-3 border-t border-gray-200 dark:border-gray-700'>
            <div className='text-gray-600 dark:text-gray-400 mb-1'>
              配置URL:
            </div>
            <div className='text-xs text-gray-900 dark:text-gray-100 break-all bg-white dark:bg-gray-800 p-2 rounded font-mono'>
              {result.configUrl}
            </div>
          </div>
        )}

        {result.spider && (
          <div className='mt-3 pt-3 border-t border-gray-200 dark:border-gray-700'>
            <div className='text-gray-600 dark:text-gray-400 mb-1'>
              Spider JAR:
            </div>
            <div className='text-xs text-gray-900 dark:text-gray-100 break-all bg-white dark:bg-gray-800 p-2 rounded'>
              {result.spider}
            </div>
            <div className='mt-2 space-y-1'>
              {result.spiderPrivate !== undefined && (
                <div className='text-xs'>
                  {result.spiderPrivate ? (
                    <span className='text-yellow-600 dark:text-yellow-400'>
                      ⚠ Spider 是私网地址
                    </span>
                  ) : (
                    <span className='text-green-600 dark:text-green-400'>
                      ✓ Spider 是公网地址
                    </span>
                  )}
                </div>
              )}
              {result.spiderReachable !== undefined && (
                <div className='text-xs'>
                  {result.spiderReachable ? (
                    <span className='text-green-600 dark:text-green-400'>
                      ✓ Spider 可访问
                      {result.spiderStatus &&
                        ` (状态码: ${result.spiderStatus})`}
                    </span>
                  ) : (
                    <span className='text-red-600 dark:text-red-400'>
                      ✗ Spider 不可访问
                      {result.spiderStatus &&
                        ` (状态码: ${result.spiderStatus})`}
                    </span>
                  )}
                </div>
              )}
              {result.spiderSizeKB !== undefined && (
                <div className='text-xs'>
                  <span
                    className={
                      result.spiderSizeKB < 50
                        ? 'text-yellow-600 dark:text-yellow-400'
                        : 'text-green-600 dark:text-green-400'
                    }
                  >
                    {result.spiderSizeKB < 50 ? '⚠' : '✓'} 文件大小:{' '}
                    {result.spiderSizeKB}KB
                  </span>
                </div>
              )}
              {result.spiderLastModified && (
                <div className='text-xs text-gray-600 dark:text-gray-400'>
                  最后修改:{' '}
                  {new Date(result.spiderLastModified).toLocaleString('zh-CN')}
                </div>
              )}
            </div>

            {(result.spider_url || result.spider_md5) && (
              <div className='mt-2 p-2 bg-blue-50 dark:bg-blue-900/20 rounded text-xs'>
                <div className='font-medium text-blue-800 dark:text-blue-200 mb-1'>
                  Spider Jar 状态:
                </div>
                <div className='space-y-0.5 text-blue-700 dark:text-blue-300'>
                  {result.spider_url && <div>• 来源: {result.spider_url}</div>}
                  {result.spider_md5 && <div>• MD5: {result.spider_md5}</div>}
                  {result.spider_cached !== undefined && (
                    <div>
                      • 缓存:{' '}
                      {result.spider_cached ? '✓ 是' : '✗ 否（实时下载）'}
                    </div>
                  )}
                  {result.spider_real_size !== undefined && (
                    <div>
                      • 真实大小: {Math.round(result.spider_real_size / 1024)}KB
                    </div>
                  )}
                  {result.spider_tried !== undefined && (
                    <div>• 尝试次数: {result.spider_tried}</div>
                  )}
                  {result.spider_success !== undefined && (
                    <div>
                      • 状态:{' '}
                      {result.spider_success
                        ? '✓ 成功'
                        : '✗ 降级（使用fallback jar）'}
                    </div>
                  )}
                </div>
              </div>
            )}

            {result.spider_backup && (
              <div className='mt-2 p-2 bg-gray-50 dark:bg-gray-800 rounded text-xs'>
                <div className='text-gray-600 dark:text-gray-400 mb-1'>
                  备用代理地址:
                </div>
                <div className='text-gray-900 dark:text-gray-100 break-all font-mono'>
                  {result.spider_backup}
                </div>
              </div>
            )}
          </div>
        )}

        {result.issues && result.issues.length > 0 && (
          <div className='mt-3 pt-3 border-t border-yellow-200 dark:border-yellow-800'>
            <div className='text-yellow-900 dark:text-yellow-300 font-medium mb-2'>
              发现以下问题:
            </div>
            <ul className='list-disc list-inside space-y-1 text-yellow-800 dark:text-yellow-400'>
              {result.issues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
