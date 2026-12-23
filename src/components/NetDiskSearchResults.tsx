'use client';

import { useEffect, useRef, useState } from 'react';

import { CLOUD_TYPES, type NetDiskLink } from '@/components/netdisk/cloudTypes';
import { NetDiskLinkRow } from '@/components/netdisk/NetDiskLinkRow';

interface NetDiskSearchResultsProps {
  results: { [key: string]: NetDiskLink[] } | null;
  loading: boolean;
  error: string | null;
  total: number;
}

export default function NetDiskSearchResults({
  results,
  loading,
  error,
  total,
}: NetDiskSearchResultsProps) {
  const [visiblePasswords, setVisiblePasswords] = useState<{
    [key: string]: boolean;
  }>({});
  const [copiedItems, setCopiedItems] = useState<{ [key: string]: boolean }>(
    {},
  );
  const [selectedFilter, setSelectedFilter] = useState<string[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'selected'>('all');
  const [expandedTitles, setExpandedTitles] = useState<{
    [key: string]: boolean;
  }>({});
  const copyTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  useEffect(() => {
    const timers = copyTimersRef.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const togglePasswordVisibility = (key: string) => {
    setVisiblePasswords((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleTitleExpansion = (key: string) => {
    setExpandedTitles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const copyToClipboard = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedItems((prev) => ({ ...prev, [key]: true }));
      const existing = copyTimersRef.current.get(key);
      if (existing) clearTimeout(existing);
      const timerId = setTimeout(() => {
        copyTimersRef.current.delete(key);
        setCopiedItems((prev) => ({ ...prev, [key]: false }));
      }, 2000);
      copyTimersRef.current.set(key, timerId);
    } catch (err) {
      console.error('复制失败:', err);
    }
  };

  const filteredResults =
    results && filterMode === 'selected' && selectedFilter.length > 0
      ? Object.fromEntries(
          Object.entries(results).filter(([type]) =>
            selectedFilter.includes(type),
          ),
        )
      : results;

  const scrollToCloudType = (type: string) => {
    const element = document.getElementById(`cloud-type-${type}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const toggleFilterTag = (type: string) => {
    setSelectedFilter((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    );
  };

  const availableTypes = results
    ? Object.entries(results)
        .map(([type, links]) => ({
          type,
          count: links.length,
          info: CLOUD_TYPES[type] || CLOUD_TYPES.others,
        }))
        .sort((a, b) => b.count - a.count)
    : [];

  if (loading) {
    return (
      <div className='flex items-center justify-center py-12'>
        <div className='animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500'></div>
        <span className='ml-3 text-gray-600 dark:text-gray-300'>
          正在搜索网盘资源...
        </span>
      </div>
    );
  }

  if (error) {
    const isFunctionDisabled =
      error.includes('未启用') ||
      error.includes('未配置') ||
      error.includes('配置不完整');

    return (
      <div
        className={`${
          isFunctionDisabled
            ? 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800'
            : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800'
        } border rounded-lg p-4 animate-fade-in`}
      >
        <div className='flex items-start'>
          <div className='flex-shrink-0 mt-0.5'>
            {isFunctionDisabled ? (
              <svg
                className='h-5 w-5 text-blue-500'
                fill='currentColor'
                viewBox='0 0 20 20'
              >
                <path
                  fillRule='evenodd'
                  d='M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z'
                  clipRule='evenodd'
                />
              </svg>
            ) : (
              <svg
                className='h-5 w-5 text-red-400'
                viewBox='0 0 20 20'
                fill='currentColor'
              >
                <path
                  fillRule='evenodd'
                  d='M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM8.707 7.293a1 1 0 0 0-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 1 0 1.414 1.414L10 11.414l1.293 1.293a1 1 0 0 0 1.414-1.414L11.414 10l1.293-1.293a1 1 0 0 0-1.414-1.414L10 8.586 8.707 7.293z'
                  clipRule='evenodd'
                />
              </svg>
            )}
          </div>
          <div className='ml-3 flex-1'>
            <h3
              className={`text-sm font-medium ${
                isFunctionDisabled
                  ? 'text-blue-800 dark:text-blue-200'
                  : 'text-red-800 dark:text-red-200'
              }`}
            >
              {isFunctionDisabled ? '网盘搜索功能未启用' : '网盘搜索失败'}
            </h3>
            <div
              className={`mt-2 text-sm ${
                isFunctionDisabled
                  ? 'text-blue-700 dark:text-blue-300'
                  : 'text-red-700 dark:text-red-300'
              }`}
            >
              {error}
            </div>

            <div
              className={`mt-3 p-3 ${
                isFunctionDisabled
                  ? 'bg-blue-100 dark:bg-blue-800/30'
                  : 'bg-red-100 dark:bg-red-800/30'
              } rounded-md`}
            >
              <div
                className={`text-xs ${
                  isFunctionDisabled
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                💡 <strong>解决方案：</strong>
                {isFunctionDisabled ? (
                  <div className='mt-1'>
                    • 联系管理员启用网盘搜索功能
                    <br />
                    • 管理员可在后台设置中配置PanSou服务地址
                    <br />• 暂时可以使用影视搜索功能查找内容
                  </div>
                ) : (
                  <div className='mt-1'>
                    • 检查网络连接是否正常
                    <br />
                    • 稍后重试或使用不同关键词搜索
                    <br />• 如问题持续，请联系管理员检查服务状态
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!results || Object.keys(results).length === 0) {
    return (
      <div className='text-center py-12'>
        <div className='mx-auto h-12 w-12 text-gray-400'>
          <svg fill='none' viewBox='0 0 24 24' stroke='currentColor'>
            <path
              strokeLinecap='round'
              strokeLinejoin='round'
              strokeWidth={2}
              d='M9.172 16.172a4 4 0 015.656 0M9 12h6m-6-4h6m2 5.291A7.962 7.962 0 0 1 12 15c-2.206 0-4.206.896-5.656 2.344M6.343 6.343A8 8 0 1 1 17.657 17.657 8 8 0 016.343 6.343z'
            />
          </svg>
        </div>
        <h3 className='mt-2 text-sm font-medium text-gray-900 dark:text-gray-100'>
          未找到相关资源
        </h3>
        <p className='mt-1 text-sm text-gray-500 dark:text-gray-400'>
          尝试使用其他关键词搜索
        </p>
      </div>
    );
  }

  return (
    <div className='space-y-6'>
      {/* 快速筛选和导航栏 */}
      <div className='bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 sticky top-4 z-10'>
        <div className='p-4'>
          <div className='flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 space-y-3 sm:space-y-0'>
            <div className='flex items-center space-x-2'>
              <h3 className='text-base sm:text-lg font-medium text-gray-900 dark:text-gray-100'>
                快速筛选
              </h3>
              <div className='group relative hidden sm:block'>
                <svg
                  className='h-4 w-4 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-help'
                  fill='currentColor'
                  viewBox='0 0 20 20'
                >
                  <path
                    fillRule='evenodd'
                    d='M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-3a1 1 0 00-.867.5 1 1 0 11-1.731-1A3 3 0 0113 8a3.001 3.001 0 01-2 2.83V11a1 1 0 11-2 0v-1a1 1 0 011-1 1 1 0 100-2zm0 8a1 1 0 100-2 1 1 0 000 2z'
                    clipRule='evenodd'
                  />
                </svg>
                <div className='absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 px-3 py-2 text-xs text-white bg-gray-900 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-20'>
                  <div className='text-center'>
                    💡 使用技巧：
                    <br />
                    • 显示全部：点击标签快速跳转
                    <br />• 仅显示选中：点击标签筛选显示
                  </div>
                  <div className='absolute top-full left-1/2 transform -translate-x-1/2 border-4 border-transparent border-t-gray-900'></div>
                </div>
              </div>
            </div>
            <div className='flex items-center justify-between sm:justify-end space-x-2'>
              <span className='text-xs text-gray-500 dark:text-gray-400 hidden md:inline'>
                {filterMode === 'all'
                  ? '点击标签跳转到对应类型 →'
                  : '点击标签筛选显示 →'}
              </span>
              <button
                type='button'
                onClick={() => {
                  setFilterMode(filterMode === 'all' ? 'selected' : 'all');
                  if (filterMode === 'selected') {
                    setSelectedFilter([]);
                  }
                }}
                className={`px-3 py-1.5 sm:py-1 text-xs rounded-full transition-colors relative ${
                  filterMode === 'selected'
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/20 dark:text-blue-300'
                    : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                }`}
                title={
                  filterMode === 'all' ? '切换到筛选模式' : '切换到跳转模式'
                }
              >
                {filterMode === 'all' ? '显示全部' : '仅显示选中'}
                {filterMode === 'all' && (
                  <span className='absolute -top-1 -right-1 h-2 w-2 bg-orange-400 rounded-full animate-pulse'></span>
                )}
              </button>
            </div>
          </div>

          <div className='flex flex-wrap gap-2'>
            {availableTypes.map(({ type, count, info }) => (
              <button
                type='button'
                key={type}
                onClick={() => {
                  if (filterMode === 'all') {
                    scrollToCloudType(type);
                  } else {
                    toggleFilterTag(type);
                  }
                }}
                className={`inline-flex items-center space-x-1 sm:space-x-2 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg border transition-colors ${
                  filterMode === 'selected' && selectedFilter.includes(type)
                    ? `${info.color} text-white border-transparent`
                    : `${info.tintColor} border-gray-300 dark:border-gray-600`
                } text-xs sm:text-sm font-medium`}
                title={filterMode === 'all' ? '点击跳转' : '点击筛选'}
              >
                <span className='text-sm sm:text-lg'>{info.icon}</span>
                <span className='whitespace-nowrap'>
                  <span className='block sm:hidden'>
                    {info.name.length > 4
                      ? info.name.substring(0, 4)
                      : info.name}
                  </span>
                  <span className='hidden sm:block'>{info.name}</span>
                </span>
                <span className='bg-white/20 px-1 sm:px-1.5 py-0.5 rounded text-xs'>
                  {count}
                </span>
              </button>
            ))}
          </div>

          <div className='mt-3'>
            {filterMode === 'all' ? (
              <div className='flex items-center space-x-2 text-sm text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 px-3 py-2 rounded-lg'>
                <svg
                  className='h-4 w-4'
                  fill='currentColor'
                  viewBox='0 0 20 20'
                >
                  <path
                    fillRule='evenodd'
                    d='M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-8.293l-3-3a1 1 0 00-1.414 0l-3 3a1 1 0 001.414 1.414L9 9.414V13a1 1 0 102 0V9.414l1.293 1.293a1 1 0 001.414-1.414z'
                    clipRule='evenodd'
                  />
                </svg>
                <span>
                  🎯 <strong>快速跳转模式</strong> -
                  点击任意标签快速滚动到对应网盘类型
                </span>
              </div>
            ) : (
              <div className='text-sm text-gray-600 dark:text-gray-400'>
                {selectedFilter.length === 0 ? (
                  <div className='flex items-center space-x-2 text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 rounded-lg'>
                    <svg
                      className='h-4 w-4'
                      fill='currentColor'
                      viewBox='0 0 20 20'
                    >
                      <path
                        fillRule='evenodd'
                        d='M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z'
                        clipRule='evenodd'
                      />
                    </svg>
                    <span>
                      📌
                      点击上方标签选择要显示的网盘类型，或切换到&ldquo;显示全部&rdquo;模式使用快速跳转
                    </span>
                  </div>
                ) : (
                  <div className='flex items-center space-x-2 text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 px-3 py-2 rounded-lg'>
                    <svg
                      className='h-4 w-4'
                      fill='currentColor'
                      viewBox='0 0 20 20'
                    >
                      <path
                        fillRule='evenodd'
                        d='M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z'
                        clipRule='evenodd'
                      />
                    </svg>
                    <span>
                      ✅ 已选择 <strong>{selectedFilter.length}</strong>{' '}
                      种网盘类型，点击标签可取消选择
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 搜索结果统计 */}
      <div className='bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4'>
        <div className='flex items-center'>
          <svg
            className='h-5 w-5 text-blue-500 mr-2'
            fill='currentColor'
            viewBox='0 0 20 20'
          >
            <path
              fillRule='evenodd'
              d='M3 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z'
              clipRule='evenodd'
            />
          </svg>
          <span className='text-sm text-blue-800 dark:text-blue-200'>
            {filterMode === 'selected' && selectedFilter.length > 0 ? (
              <>
                显示{' '}
                <strong>{Object.keys(filteredResults || {}).length}</strong>{' '}
                种筛选的网盘类型 (总共 <strong>{total}</strong> 个资源)
              </>
            ) : (
              <>
                共找到 <strong>{total}</strong> 个网盘资源，覆盖{' '}
                <strong>{Object.keys(results).length}</strong> 种网盘类型
              </>
            )}
          </span>
        </div>
      </div>

      {/* 按网盘类型分组展示 */}
      {Object.entries(filteredResults || {}).map(([type, links]) => {
        const cloudType = CLOUD_TYPES[type] || CLOUD_TYPES.others;

        return (
          <div
            key={type}
            id={`cloud-type-${type}`}
            className='bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 scroll-mt-20'
          >
            <div
              className={`${cloudType.color} text-white px-4 py-3 rounded-t-lg`}
            >
              <div className='flex items-center justify-between'>
                <div className='flex items-center space-x-2'>
                  <span className='text-lg'>{cloudType.icon}</span>
                  <h3 className='font-medium'>{cloudType.name}</h3>
                  <span className='bg-white/20 px-2 py-1 rounded-full text-xs'>
                    {links.length} 个链接
                  </span>
                </div>
              </div>
            </div>

            <div className='divide-y divide-gray-200 dark:divide-gray-700'>
              {links.map((link, index) => {
                const linkKey = `${type}-${index}`;
                return (
                  <NetDiskLinkRow
                    key={linkKey}
                    link={link}
                    linkKey={linkKey}
                    isPasswordVisible={Boolean(visiblePasswords[linkKey])}
                    isTitleExpanded={Boolean(expandedTitles[linkKey])}
                    isUrlCopied={Boolean(copiedItems[`url-${linkKey}`])}
                    isPwdCopied={Boolean(copiedItems[`pwd-${linkKey}`])}
                    onToggleTitle={toggleTitleExpansion}
                    onTogglePassword={togglePasswordVisibility}
                    onCopy={copyToClipboard}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
