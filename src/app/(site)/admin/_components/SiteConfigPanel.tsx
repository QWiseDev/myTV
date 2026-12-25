'use client';

import { useEffect, useRef, useState } from 'react';

import type { AdminConfig } from '@/lib/admin.types';

import {
  AdminLoadingBanner,
  AlertModal,
  buttonStyles,
  showError,
  showSuccess,
  useAlertModal,
  useLoadingState,
} from './adminShared';
import { DoubanProxySelectField } from './site-config/DoubanProxySelectField';
import {
  DOUBAN_DATA_SOURCE_OPTIONS,
  DOUBAN_IMAGE_PROXY_OPTIONS,
  normalizeSiteConfig,
  sanitizeSiteConfigPayload,
  type SiteConfigFormState,
} from './site-config/siteConfigUtils';
import { SiteToggleField } from './site-config/SiteToggleField';

const SiteConfigComponent = ({
  config,
  refreshConfig,
}: {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}) => {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();
  const [siteSettings, setSiteSettings] = useState<SiteConfigFormState>(() =>
    normalizeSiteConfig(config?.SiteConfig),
  );
  const [prevConfig, setPrevConfig] = useState(config);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config?.SiteConfig) {
      setSiteSettings(normalizeSiteConfig(config.SiteConfig));
    }
  }

  const handleSave = async () => {
    const payload = sanitizeSiteConfigPayload(siteSettings);
    await withLoading('saveSiteConfig', async () => {
      try {
        const resp = await fetch('/api/admin/site', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!resp.ok) {
          const data = await resp.json().catch(() => ({}));
          throw new Error(data.error || `保存失败: ${resp.status}`);
        }

        if (!isMountedRef.current) return;
        setSiteSettings(payload);
        showSuccess('保存成功, 请刷新页面', showAlert);
        await refreshConfig();
      } catch (err) {
        if (isMountedRef.current) {
          showError(err instanceof Error ? err.message : '保存失败', showAlert);
        }
      }
    });
  };

  if (!config) {
    return <AdminLoadingBanner />;
  }

  return (
    <div className='space-y-6'>
      {/* 站点名称 */}
      <div>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          站点名称
        </label>
        <input
          type='text'
          value={siteSettings.SiteName}
          onChange={(e) =>
            setSiteSettings((prev) => ({ ...prev, SiteName: e.target.value }))
          }
          className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
        />
      </div>

      {/* 站点公告 */}
      <div>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          站点公告
        </label>
        <textarea
          value={siteSettings.Announcement}
          onChange={(e) =>
            setSiteSettings((prev) => ({
              ...prev,
              Announcement: e.target.value,
            }))
          }
          rows={3}
          className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
        />
      </div>

      {/* 豆瓣数据源设置 */}
      <DoubanProxySelectField
        dataDropdown='douban-datasource'
        label='豆瓣数据代理'
        description='选择获取豆瓣数据的方式'
        options={DOUBAN_DATA_SOURCE_OPTIONS}
        selectedType={siteSettings.DoubanProxyType}
        onSelectType={(value) =>
          setSiteSettings((prev) => ({ ...prev, DoubanProxyType: value }))
        }
        customLabel='豆瓣代理地址'
        customDescription='自定义代理服务器地址'
        customValue={siteSettings.DoubanProxy}
        onCustomValueChange={(value) =>
          setSiteSettings((prev) => ({ ...prev, DoubanProxy: value }))
        }
      />

      {/* 豆瓣图片代理设置 */}
      <DoubanProxySelectField
        dataDropdown='douban-image-proxy'
        label='豆瓣图片代理'
        description='选择获取豆瓣图片的方式'
        options={DOUBAN_IMAGE_PROXY_OPTIONS}
        selectedType={siteSettings.DoubanImageProxyType}
        onSelectType={(value) =>
          setSiteSettings((prev) => ({ ...prev, DoubanImageProxyType: value }))
        }
        customLabel='豆瓣图片代理地址'
        customDescription='自定义图片代理服务器地址'
        customValue={siteSettings.DoubanImageProxy}
        onCustomValueChange={(value) =>
          setSiteSettings((prev) => ({ ...prev, DoubanImageProxy: value }))
        }
      />

      {/* 搜索接口可拉取最大页数 */}
      <div>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          搜索接口可拉取最大页数
        </label>
        <input
          type='number'
          min={1}
          value={siteSettings.SearchDownstreamMaxPage}
          onChange={(e) =>
            setSiteSettings((prev) => ({
              ...prev,
              SearchDownstreamMaxPage: Number(e.target.value),
            }))
          }
          className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
        />
      </div>

      {/* 站点接口缓存时间 */}
      <div>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          站点接口缓存时间（秒）
        </label>
        <input
          type='number'
          min={1}
          value={siteSettings.SiteInterfaceCacheTime}
          onChange={(e) =>
            setSiteSettings((prev) => ({
              ...prev,
              SiteInterfaceCacheTime: Number(e.target.value),
            }))
          }
          className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
        />
      </div>

      <SiteToggleField
        label='禁用黄色过滤器'
        description='禁用黄色内容的过滤功能，允许显示所有内容。'
        checked={siteSettings.DisableYellowFilter}
        onToggle={() =>
          setSiteSettings((prev) => ({
            ...prev,
            DisableYellowFilter: !prev.DisableYellowFilter,
          }))
        }
      />

      <SiteToggleField
        label='启用流式搜索'
        description='启用后搜索结果将实时流式返回，提升用户体验。'
        checked={siteSettings.FluidSearch}
        onToggle={() =>
          setSiteSettings((prev) => ({
            ...prev,
            FluidSearch: !prev.FluidSearch,
          }))
        }
      />

      {/* TMDB配置 */}
      <div className='border-t border-gray-200 dark:border-gray-700 pt-6'>
        <h3 className='text-lg font-medium text-gray-900 dark:text-gray-100 mb-4'>
          TMDB 演员搜索配置
        </h3>

        <div className='mb-6'>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            TMDB API Key
          </label>
          <input
            type='password'
            autoComplete='off'
            value={siteSettings.TMDBApiKey || ''}
            onChange={(e) =>
              setSiteSettings((prev) => ({
                ...prev,
                TMDBApiKey: e.target.value,
              }))
            }
            placeholder='请输入TMDB API Key'
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
          />
          <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
            请在{' '}
            <a
              href='https://www.themoviedb.org/settings/api'
              target='_blank'
              rel='noopener noreferrer'
              className='text-blue-500 hover:text-blue-600'
            >
              TMDB 官网
            </a>{' '}
            申请免费的 API Key
          </p>
        </div>

        <div className='mb-6'>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            TMDB 语言
          </label>
          <select
            value={siteSettings.TMDBLanguage || 'zh-CN'}
            onChange={(e) =>
              setSiteSettings((prev) => ({
                ...prev,
                TMDBLanguage: e.target.value,
              }))
            }
            className='w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-green-500 focus:border-transparent'
          >
            <option value='zh-CN'>中文（简体）</option>
            <option value='zh-TW'>中文（繁体）</option>
            <option value='en-US'>英语</option>
            <option value='ja-JP'>日语</option>
            <option value='ko-KR'>韩语</option>
          </select>
        </div>

        <SiteToggleField
          label='启用 TMDB 演员搜索'
          description='启用后用户可以在搜索页面按演员名字搜索相关影视作品'
          checked={Boolean(siteSettings.EnableTMDBActorSearch)}
          inlineDescription
          onToggle={() =>
            setSiteSettings((prev) => ({
              ...prev,
              EnableTMDBActorSearch: !prev.EnableTMDBActorSearch,
            }))
          }
        />
      </div>

      {/* 操作按钮 */}
      <div className='flex justify-end'>
        <button
          type='button'
          onClick={() => void handleSave()}
          disabled={isLoading('saveSiteConfig')}
          className={`px-4 py-2 ${
            isLoading('saveSiteConfig')
              ? buttonStyles.disabled
              : buttonStyles.success
          } rounded-lg transition-colors`}
        >
          {isLoading('saveSiteConfig') ? '保存中…' : '保存'}
        </button>
      </div>

      <AlertModal
        isOpen={alertModal.isOpen}
        onClose={hideAlert}
        type={alertModal.type}
        title={alertModal.title}
        message={alertModal.message}
        timer={alertModal.timer}
        showConfirm={alertModal.showConfirm}
      />
    </div>
  );
};

export default SiteConfigComponent;
