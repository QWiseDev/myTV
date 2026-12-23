'use client';

import {
  ClipboardIcon,
  EyeIcon,
  EyeSlashIcon,
  LinkIcon,
} from '@/components/OutlineIcons';

import { type NetDiskLink, sanitizeNetDiskUrl } from './cloudTypes';

interface NetDiskLinkRowProps {
  link: NetDiskLink;
  linkKey: string;
  isPasswordVisible: boolean;
  isTitleExpanded: boolean;
  isUrlCopied: boolean;
  isPwdCopied: boolean;
  onToggleTitle: (key: string) => void;
  onTogglePassword: (key: string) => void;
  onCopy: (text: string, key: string) => void;
}

export function NetDiskLinkRow({
  link,
  linkKey,
  isPasswordVisible,
  isTitleExpanded,
  isUrlCopied,
  isPwdCopied,
  onToggleTitle,
  onTogglePassword,
  onCopy,
}: NetDiskLinkRowProps) {
  const title = link.note || '未命名资源';
  const shouldShowExpandMobile = title.length > 30;
  const shouldShowExpandDesktop = title.length > 80;
  const safeHref = sanitizeNetDiskUrl(link.url);

  const expandButton = (
    <button
      type='button'
      onClick={() => onToggleTitle(linkKey)}
      className='inline-flex items-center space-x-1 px-2 py-1 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/20 dark:hover:bg-blue-800/30 text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-700 transition-all duration-200 ease-in-out'
    >
      <span>{isTitleExpanded ? '收起' : '展开'}</span>
      <svg
        className={`h-3 w-3 transition-transform duration-200 ${
          isTitleExpanded ? 'rotate-180' : ''
        }`}
        fill='currentColor'
        viewBox='0 0 20 20'
      >
        <path
          fillRule='evenodd'
          d='M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z'
          clipRule='evenodd'
        />
      </svg>
    </button>
  );

  return (
    <div className='p-3 sm:p-4 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors'>
      <div className='flex flex-col sm:flex-row sm:items-start sm:justify-between space-y-3 sm:space-y-0'>
        <div className='flex-1 min-w-0'>
          {/* 资源标题 */}
          <div className='mb-2'>
            <div className='block sm:hidden text-sm font-medium text-gray-900 dark:text-gray-100 break-words pr-2'>
              {shouldShowExpandMobile ? (
                <div className='space-y-2'>
                  <h4>
                    {isTitleExpanded ? title : `${title.substring(0, 30)}...`}
                  </h4>
                  <div className='flex justify-start'>{expandButton}</div>
                </div>
              ) : (
                <h4>{title}</h4>
              )}
            </div>
            <div className='hidden sm:block text-sm font-medium text-gray-900 dark:text-gray-100 break-words pr-2'>
              {shouldShowExpandDesktop ? (
                <div className='space-y-2'>
                  <h4 className={isTitleExpanded ? '' : 'line-clamp-2'}>
                    {title}
                  </h4>
                  {expandButton}
                </div>
              ) : (
                <h4 className='line-clamp-2'>{title}</h4>
              )}
            </div>
          </div>

          {/* 链接和密码 */}
          <div className='space-y-2'>
            <div className='flex items-start space-x-2'>
              <LinkIcon className='h-4 w-4 text-gray-400 flex-shrink-0 mt-0.5' />
              <div className='flex-1 min-w-0'>
                <code className='text-xs bg-gray-100 dark:bg-gray-700 px-2 py-1 rounded font-mono break-all block w-full'>
                  <span className='block sm:hidden'>
                    {link.url.length > 40
                      ? `${link.url.substring(0, 40)}...`
                      : link.url}
                  </span>
                  <span className='hidden sm:block'>{link.url}</span>
                </code>
              </div>
              <button
                type='button'
                onClick={() => onCopy(link.url, `url-${linkKey}`)}
                className={`p-1 transition-colors flex-shrink-0 ${
                  isUrlCopied
                    ? 'text-green-500'
                    : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'
                }`}
                title={isUrlCopied ? '已复制' : '复制链接'}
              >
                {isUrlCopied ? (
                  <svg
                    className='h-4 w-4'
                    fill='currentColor'
                    viewBox='0 0 20 20'
                  >
                    <path
                      fillRule='evenodd'
                      d='M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z'
                      clipRule='evenodd'
                    />
                  </svg>
                ) : (
                  <ClipboardIcon className='h-4 w-4' />
                )}
              </button>
            </div>

            {link.password && (
              <div className='flex items-start space-x-2'>
                <svg
                  className='h-4 w-4 text-gray-400 flex-shrink-0 mt-0.5'
                  fill='currentColor'
                  viewBox='0 0 20 20'
                >
                  <path
                    fillRule='evenodd'
                    d='M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z'
                    clipRule='evenodd'
                  />
                </svg>
                <div className='flex-1 min-w-0'>
                  <code className='text-xs bg-gray-100 dark:bg-gray-700 px-2 py-1 rounded font-mono block'>
                    {isPasswordVisible ? link.password : '****'}
                  </code>
                </div>
                <div className='flex items-center space-x-1 flex-shrink-0'>
                  <button
                    type='button'
                    onClick={() => onTogglePassword(linkKey)}
                    className='p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors'
                    title={isPasswordVisible ? '隐藏密码' : '显示密码'}
                  >
                    {isPasswordVisible ? (
                      <EyeSlashIcon className='h-4 w-4' />
                    ) : (
                      <EyeIcon className='h-4 w-4' />
                    )}
                  </button>
                  <button
                    type='button'
                    onClick={() => onCopy(link.password, `pwd-${linkKey}`)}
                    className={`p-1 transition-colors ${
                      isPwdCopied
                        ? 'text-green-500'
                        : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'
                    }`}
                    title={isPwdCopied ? '已复制' : '复制密码'}
                  >
                    {isPwdCopied ? (
                      <svg
                        className='h-4 w-4'
                        fill='currentColor'
                        viewBox='0 0 20 20'
                      >
                        <path
                          fillRule='evenodd'
                          d='M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z'
                          clipRule='evenodd'
                        />
                      </svg>
                    ) : (
                      <ClipboardIcon className='h-4 w-4' />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 元信息 */}
          <div className='mt-3 flex flex-col sm:flex-row sm:items-center space-y-1 sm:space-y-0 sm:space-x-4 text-xs text-gray-500 dark:text-gray-400'>
            <span className='truncate'>来源: {link.source}</span>
            <span className='truncate'>
              时间: {new Date(link.datetime).toLocaleString('zh-CN')}
            </span>
          </div>
        </div>

        {/* 操作按钮（仅允许安全外部协议，阻止 javascript: 等危险 URI） */}
        {safeHref && (
          <div className='sm:ml-4 flex-shrink-0'>
            <a
              href={safeHref}
              target='_blank'
              rel='noopener noreferrer'
              className='inline-flex items-center px-3 py-2 sm:py-1 border border-gray-300 dark:border-gray-600 rounded-md text-xs font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors w-full sm:w-auto justify-center'
            >
              访问链接
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
