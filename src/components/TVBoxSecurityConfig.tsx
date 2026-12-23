'use client';

import {
  AlertCircle,
  CheckCircle,
  Copy,
  ExternalLink,
  Shield,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AdminConfig } from '@/lib/admin.types';

import {
  TVBoxDiagnosePanel,
  type TVBoxDiagnoseResult,
} from '@/components/tvbox/TVBoxDiagnosePanel';

interface TVBoxSecurityConfigProps {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}

const TOKEN_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function generateSecureToken(length = 32): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    result += TOKEN_ALPHABET.charAt(bytes[i] % TOKEN_ALPHABET.length);
  }
  return result;
}

function isValidIPv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

function isValidIPv6(ip: string): boolean {
  if (!ip.includes(':')) return false;
  // 仅允许十六进制、冒号及末尾可选的 IPv4 映射段
  if (!/^[0-9a-fA-F:.]+$/.test(ip)) return false;
  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return false;
  const groups = ip.split(':').filter((g) => g.length > 0);
  if (groups.length > 8) return false;
  return groups.every(
    (g, idx) =>
      /^[0-9a-fA-F]{1,4}$/.test(g) ||
      (idx === groups.length - 1 && isValidIPv4(g)),
  );
}

export function isValidIPOrCIDR(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const slashParts = trimmed.split('/');
  if (slashParts.length > 2) return false;
  const [ip, prefixStr] = slashParts;

  if (isValidIPv4(ip)) {
    if (prefixStr === undefined) return true;
    if (!/^\d{1,2}$/.test(prefixStr)) return false;
    const prefix = Number(prefixStr);
    return prefix >= 0 && prefix <= 32;
  }

  if (isValidIPv6(ip)) {
    if (prefixStr === undefined) return true;
    if (!/^\d{1,3}$/.test(prefixStr)) return false;
    const prefix = Number(prefixStr);
    return prefix >= 0 && prefix <= 128;
  }

  return false;
}

function buildSecuritySettings(
  tvboxConfig: AdminConfig['TVBoxSecurityConfig'] | undefined,
  fallbackToken: string,
) {
  if (tvboxConfig) {
    return {
      enableAuth: tvboxConfig.enableAuth ?? false,
      token: tvboxConfig.token || fallbackToken,
      enableIpWhitelist: tvboxConfig.enableIpWhitelist ?? false,
      allowedIPs: tvboxConfig.allowedIPs || [],
      enableRateLimit: tvboxConfig.enableRateLimit ?? false,
      rateLimit: tvboxConfig.rateLimit ?? 60,
    };
  }

  return {
    enableAuth: false,
    token: fallbackToken,
    enableIpWhitelist: false,
    allowedIPs: [] as string[],
    enableRateLimit: false,
    rateLimit: 60,
  };
}

const TVBoxSecurityConfig = ({
  config,
  refreshConfig,
}: TVBoxSecurityConfigProps) => {
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const messageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [defaultToken] = useState(() => generateSecureToken());
  const [securitySettings, setSecuritySettings] = useState(() =>
    buildSecuritySettings(config?.TVBoxSecurityConfig, defaultToken),
  );
  const [prevConfig, setPrevConfig] = useState(config);
  if (prevConfig !== config) {
    setPrevConfig(config);
    setSecuritySettings((prev) =>
      buildSecuritySettings(
        config?.TVBoxSecurityConfig,
        prev.token || defaultToken,
      ),
    );
  }

  const [newIP, setNewIP] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnoseResult, setDiagnoseResult] =
    useState<TVBoxDiagnoseResult | null>(null);

  useEffect(() => {
    return () => {
      if (messageTimerRef.current) {
        clearTimeout(messageTimerRef.current);
      }
    };
  }, []);

  const showMessage = useCallback((type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    if (messageTimerRef.current) {
      clearTimeout(messageTimerRef.current);
    }
    messageTimerRef.current = setTimeout(() => {
      messageTimerRef.current = null;
      setMessage(null);
    }, 3000);
  }, []);

  const handleSave = async () => {
    setIsLoading(true);

    try {
      for (const ip of securitySettings.allowedIPs) {
        if (ip && !isValidIPOrCIDR(ip)) {
          showMessage('error', `无效的IP地址或CIDR格式: ${ip}`);
          return;
        }
      }

      if (securitySettings.rateLimit < 1 || securitySettings.rateLimit > 1000) {
        showMessage('error', '频率限制应在1-1000之间');
        return;
      }

      const response = await fetch('/api/admin/tvbox-security', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(securitySettings),
      });

      if (!response.ok) {
        const errorData = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(errorData?.error || '保存失败');
      }

      showMessage('success', 'TVBox安全配置保存成功！');
      await refreshConfig();
    } catch (error) {
      showMessage('error', error instanceof Error ? error.message : '保存失败');
    } finally {
      setIsLoading(false);
    }
  };

  const addIP = () => {
    const trimmed = newIP.trim();
    if (!trimmed) return;

    if (!isValidIPOrCIDR(trimmed)) {
      showMessage(
        'error',
        '请输入有效的 IPv4/IPv6 地址或 CIDR 格式 (例如: 192.168.1.100 或 192.168.1.0/24)',
      );
      return;
    }

    if (securitySettings.allowedIPs.includes(trimmed)) {
      showMessage('error', 'IP地址已存在');
      return;
    }

    setSecuritySettings((prev) => ({
      ...prev,
      allowedIPs: [...prev.allowedIPs, trimmed],
    }));
    setNewIP('');
  };

  const removeIP = (index: number) => {
    setSecuritySettings((prev) => ({
      ...prev,
      allowedIPs: prev.allowedIPs.filter((_, i) => i !== index),
    }));
  };

  const copyToken = () => {
    void navigator.clipboard.writeText(securitySettings.token);
    showMessage('success', 'Token已复制到剪贴板');
  };

  const generateExampleURL = () => {
    const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
    let url = `${baseUrl}/api/tvbox`;

    if (securitySettings.enableAuth) {
      url += `?token=${securitySettings.token}`;
    }

    return url;
  };

  const handleDiagnose = async () => {
    setIsDiagnosing(true);
    setDiagnoseResult(null);

    try {
      let diagnoseUrl = '/api/tvbox/diagnose';
      if (securitySettings.token) {
        diagnoseUrl += `?token=${encodeURIComponent(securitySettings.token)}`;
      }

      const response = await fetch(diagnoseUrl);
      const result = (await response.json()) as TVBoxDiagnoseResult;

      setDiagnoseResult(result);

      if (result.pass) {
        showMessage('success', '配置诊断通过！所有检查项正常');
      } else {
        showMessage('error', `发现 ${result.issues?.length || 0} 个问题`);
      }
    } catch (error) {
      showMessage(
        'error',
        '诊断失败：' + (error instanceof Error ? error.message : '未知错误'),
      );
    } finally {
      setIsDiagnosing(false);
    }
  };

  const exampleUrl = generateExampleURL();

  return (
    <div className='bg-white dark:bg-gray-800 rounded-lg shadow-md p-6'>
      <div className='flex items-center gap-3 mb-6'>
        <Shield className='h-6 w-6 text-blue-600' />
        <h2 className='text-xl font-bold text-gray-900 dark:text-gray-100'>
          TVBox 安全配置
        </h2>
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

      <div className='space-y-6'>
        {/* Token验证 */}
        <div className='border border-gray-200 dark:border-gray-700 rounded-lg p-4'>
          <div className='flex items-center justify-between mb-4'>
            <div>
              <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                Token 验证
              </h3>
              <p className='text-sm text-gray-600 dark:text-gray-400'>
                要求TVBox在URL中携带token参数才能访问
              </p>
            </div>
            <label className='relative inline-flex items-center cursor-pointer'>
              <input
                type='checkbox'
                checked={securitySettings.enableAuth}
                onChange={(e) =>
                  setSecuritySettings((prev) => ({
                    ...prev,
                    enableAuth: e.target.checked,
                  }))
                }
                className='sr-only peer'
              />
              <div className="w-11 h-6 bg-gray-200 dark:bg-gray-700 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
            </label>
          </div>

          {securitySettings.enableAuth && (
            <div className='space-y-3'>
              <div>
                <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1'>
                  访问Token
                </label>
                <div className='space-y-2'>
                  <div className='flex gap-2'>
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={securitySettings.token}
                      onChange={(e) =>
                        setSecuritySettings((prev) => ({
                          ...prev,
                          token: e.target.value,
                        }))
                      }
                      className='flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 text-sm break-all'
                    />
                    <button
                      type='button'
                      onClick={() => setShowToken(!showToken)}
                      className='px-3 py-2 text-sm bg-gray-100 dark:bg-gray-600 hover:bg-gray-200 dark:hover:bg-gray-500 rounded-lg whitespace-nowrap'
                    >
                      {showToken ? '隐藏' : '显示'}
                    </button>
                  </div>

                  <div className='flex flex-col sm:flex-row gap-2'>
                    <button
                      type='button'
                      onClick={copyToken}
                      className='flex-1 sm:flex-none px-4 py-2 text-sm bg-blue-100 dark:bg-blue-900 hover:bg-blue-200 dark:hover:bg-blue-800 text-blue-700 dark:text-blue-300 rounded-lg flex items-center justify-center gap-2 transition-colors'
                    >
                      <Copy className='h-4 w-4' />
                      复制Token
                    </button>
                    <button
                      type='button'
                      onClick={() =>
                        setSecuritySettings((prev) => ({
                          ...prev,
                          token: generateSecureToken(),
                        }))
                      }
                      className='flex-1 sm:flex-none px-4 py-2 text-sm bg-green-100 dark:bg-green-900 hover:bg-green-200 dark:hover:bg-green-800 text-green-700 dark:text-green-300 rounded-lg flex items-center justify-center gap-2 transition-colors'
                    >
                      <svg
                        className='h-4 w-4'
                        fill='none'
                        stroke='currentColor'
                        viewBox='0 0 24 24'
                      >
                        <path
                          strokeLinecap='round'
                          strokeLinejoin='round'
                          strokeWidth='2'
                          d='M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'
                        />
                      </svg>
                      重新生成
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* IP白名单 */}
        <div className='border border-gray-200 dark:border-gray-700 rounded-lg p-4'>
          <div className='flex items-center justify-between mb-4'>
            <div>
              <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                IP 白名单
              </h3>
              <p className='text-sm text-gray-600 dark:text-gray-400'>
                只允许指定IP地址访问TVBox接口
              </p>
            </div>
            <label className='relative inline-flex items-center cursor-pointer'>
              <input
                type='checkbox'
                checked={securitySettings.enableIpWhitelist}
                onChange={(e) =>
                  setSecuritySettings((prev) => ({
                    ...prev,
                    enableIpWhitelist: e.target.checked,
                  }))
                }
                className='sr-only peer'
              />
              <div className="w-11 h-6 bg-gray-200 dark:bg-gray-700 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
            </label>
          </div>

          {securitySettings.enableIpWhitelist && (
            <div className='space-y-3'>
              <div className='flex gap-2'>
                <input
                  type='text'
                  value={newIP}
                  onChange={(e) => setNewIP(e.target.value)}
                  placeholder='192.168.1.100 或 192.168.1.0/24'
                  className='flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100'
                  onKeyDown={(e) => e.key === 'Enter' && addIP()}
                />
                <button
                  type='button'
                  onClick={addIP}
                  className='px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg'
                >
                  添加
                </button>
              </div>

              {securitySettings.allowedIPs.length > 0 && (
                <div className='space-y-2'>
                  {securitySettings.allowedIPs.map((ip, index) => (
                    <div
                      key={`${ip}-${index}`}
                      className='flex items-center justify-between bg-gray-50 dark:bg-gray-700 px-3 py-2 rounded'
                    >
                      <span className='text-gray-900 dark:text-gray-100'>
                        {ip}
                      </span>
                      <button
                        type='button'
                        onClick={() => removeIP(index)}
                        className='text-red-600 hover:text-red-800 text-sm'
                      >
                        删除
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <p className='text-xs text-gray-500 dark:text-gray-400'>
                支持单个 IPv4/IPv6 地址 (192.168.1.100) 和 CIDR 格式
                (192.168.1.0/24、2001:db8::/32)
              </p>
            </div>
          )}
        </div>

        {/* 频率限制 */}
        <div className='border border-gray-200 dark:border-gray-700 rounded-lg p-4'>
          <div className='flex items-center justify-between mb-4'>
            <div>
              <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                访问频率限制
              </h3>
              <p className='text-sm text-gray-600 dark:text-gray-400'>
                限制每个IP每分钟的访问次数，防止滥用
              </p>
            </div>
            <label className='relative inline-flex items-center cursor-pointer'>
              <input
                type='checkbox'
                checked={securitySettings.enableRateLimit}
                onChange={(e) =>
                  setSecuritySettings((prev) => ({
                    ...prev,
                    enableRateLimit: e.target.checked,
                  }))
                }
                className='sr-only peer'
              />
              <div className="w-11 h-6 bg-gray-200 dark:bg-gray-700 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
            </label>
          </div>

          {securitySettings.enableRateLimit && (
            <div>
              <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1'>
                每分钟请求次数限制
              </label>
              <input
                type='number'
                min='1'
                max='1000'
                value={securitySettings.rateLimit}
                onChange={(e) =>
                  setSecuritySettings((prev) => ({
                    ...prev,
                    rateLimit: parseInt(e.target.value, 10) || 60,
                  }))
                }
                className='w-32 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100'
              />
              <p className='text-xs text-gray-500 dark:text-gray-400 mt-1'>
                建议设置30-60次，过低可能影响正常使用
              </p>
            </div>
          )}
        </div>

        {/* URL示例 */}
        <div className='bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4'>
          <h3 className='text-sm font-semibold text-blue-900 dark:text-blue-300 mb-2'>
            TVBox配置URL
          </h3>
          <div className='space-y-2'>
            <div className='bg-white dark:bg-gray-800 px-3 py-2 rounded border'>
              <code className='block text-sm text-gray-900 dark:text-gray-100 break-all leading-relaxed'>
                {exampleUrl}
              </code>
            </div>

            <div className='flex flex-col sm:flex-row gap-2'>
              <button
                type='button'
                onClick={() => {
                  void navigator.clipboard.writeText(exampleUrl);
                  showMessage('success', 'URL已复制到剪贴板');
                }}
                className='flex-1 sm:flex-none px-4 py-2 text-sm bg-blue-100 dark:bg-blue-800 hover:bg-blue-200 dark:hover:bg-blue-700 text-blue-700 dark:text-blue-300 rounded-lg flex items-center justify-center gap-2 transition-colors'
              >
                <Copy className='h-4 w-4' />
                复制URL
              </button>
              <a
                href={exampleUrl}
                target='_blank'
                rel='noopener noreferrer'
                className='flex-1 sm:flex-none px-4 py-2 text-sm bg-green-100 dark:bg-green-800 hover:bg-green-200 dark:hover:bg-green-700 text-green-700 dark:text-green-300 rounded-lg flex items-center justify-center gap-2 transition-colors'
              >
                <ExternalLink className='h-4 w-4' />
                测试访问
              </a>
              <button
                type='button'
                onClick={handleDiagnose}
                disabled={isDiagnosing}
                className='flex-1 sm:flex-none px-4 py-2 text-sm bg-purple-100 dark:bg-purple-800 hover:bg-purple-200 dark:hover:bg-purple-700 disabled:opacity-50 text-purple-700 dark:text-purple-300 rounded-lg flex items-center justify-center gap-2 transition-colors'
              >
                <svg
                  className='h-4 w-4'
                  fill='none'
                  stroke='currentColor'
                  viewBox='0 0 24 24'
                >
                  <path
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    strokeWidth='2'
                    d='M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z'
                  />
                </svg>
                {isDiagnosing ? '诊断中...' : '诊断配置'}
              </button>
            </div>
          </div>

          <p className='text-xs text-blue-700 dark:text-blue-400 mt-3'>
            💡 在TVBox中导入此URL即可使用。Base64格式请在URL后添加
            &format=base64
          </p>
        </div>

        {/* 诊断结果 */}
        {diagnoseResult && <TVBoxDiagnosePanel result={diagnoseResult} />}
      </div>

      <div className='flex justify-end pt-6'>
        <button
          type='button'
          onClick={handleSave}
          disabled={isLoading}
          className='px-6 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg font-medium transition-colors'
        >
          {isLoading ? '保存中...' : '保存配置'}
        </button>
      </div>
    </div>
  );
};

export default TVBoxSecurityConfig;
