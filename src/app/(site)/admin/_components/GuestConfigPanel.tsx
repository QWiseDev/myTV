'use client';

import { AlertTriangle, ArrowDown, ArrowUp, Users } from 'lucide-react';
import { useState } from 'react';

import { AdminConfig } from '@/lib/admin.types';

import {
  AlertModal,
  buttonStyles,
  showError,
  showSuccess,
  useAlertModal,
  useLoadingState,
} from './adminShared';

interface GuestSettings {
  enabled: boolean;
  sources: string[];
}

const DEFAULT_GUEST_SOURCE_HINT =
  'mtzy.me / iqiyizyapi.com / bfzy.tv / xinlangapi.com（可用环境变量 GUEST_SOURCE_KEYS 覆盖）';

/** 与服务端 POST /api/admin/guest 保持一致的访客源数量上限 */
const MAX_GUEST_SOURCES = 20;

const GuestConfigPanel = ({
  config,
  refreshConfig,
}: {
  config: AdminConfig | null;
  refreshConfig: () => Promise<void>;
}) => {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();

  const [guestSettings, setGuestSettings] = useState<GuestSettings>(() => ({
    enabled: config ? config.GuestConfig?.enabled !== false : true,
    sources: Array.isArray(config?.GuestConfig?.sources)
      ? [...config.GuestConfig.sources]
      : [],
  }));
  const [prevConfig, setPrevConfig] = useState(config);

  // 从 config 加载设置；配置重置后 GuestConfig 缺省时同步复位为默认值
  if (prevConfig !== config) {
    setPrevConfig(config);
    if (config) {
      setGuestSettings({
        enabled: config.GuestConfig?.enabled !== false,
        sources: Array.isArray(config.GuestConfig?.sources)
          ? [...config.GuestConfig.sources]
          : [],
      });
    }
  }

  // 候选源：全部非成人源（含已禁用——已选中的禁用源要展示出来供取消勾选）
  const candidateSources = (config?.SourceConfig || []).filter((s) => !s.adult);
  const candidateKeys = new Set(candidateSources.map((s) => s.key));

  // 将可见已选源与失效 key 拆分：序号与上下移只在可见源内生效，避免被隐藏的失效 key 错位干扰
  const activeSources = guestSettings.sources.filter((key) =>
    candidateKeys.has(key),
  );
  // 已选 key 中已不在非成人源配置里的（源被删除/订阅重写/改为成人源），保存时自动移除
  const staleKeys = guestSettings.sources.filter(
    (key) => !candidateKeys.has(key),
  );
  const isAtSourceLimit = activeSources.length >= MAX_GUEST_SOURCES;

  // 展示顺序：已选中的按优先级在前，其余候选源按配置顺序殿后
  const orderedCandidates = [
    ...activeSources
      .map((key) => candidateSources.find((s) => s.key === key))
      .filter((s): s is (typeof candidateSources)[number] => Boolean(s)),
    ...candidateSources.filter((s) => !activeSources.includes(s.key)),
  ];

  const handleToggleSource = (key: string) => {
    setGuestSettings((prev) => {
      const currentActive = prev.sources.filter((k) => candidateKeys.has(k));
      const currentStale = prev.sources.filter((k) => !candidateKeys.has(k));
      if (currentActive.includes(key)) {
        return {
          ...prev,
          sources: [...currentActive.filter((k) => k !== key), ...currentStale],
        };
      }
      if (currentActive.length >= MAX_GUEST_SOURCES) {
        return prev;
      }
      return {
        ...prev,
        sources: [...currentActive, key, ...currentStale],
      };
    });
  };

  const handleMoveSource = (key: string, direction: -1 | 1) => {
    setGuestSettings((prev) => {
      const currentActive = prev.sources.filter((k) => candidateKeys.has(k));
      const currentStale = prev.sources.filter((k) => !candidateKeys.has(k));
      const index = currentActive.indexOf(key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= currentActive.length) {
        return prev;
      }
      const nextActive = [...currentActive];
      [nextActive[index], nextActive[target]] = [
        nextActive[target],
        nextActive[index],
      ];
      return { ...prev, sources: [...nextActive, ...currentStale] };
    });
  };

  // 保存访客配置（仅提交有效非成人源，失效 key 保存即移除）
  const handleSave = async () => {
    await withLoading('saveGuestConfig', async () => {
      try {
        const resp = await fetch('/api/admin/guest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: guestSettings.enabled,
            sources: activeSources,
          }),
        });

        if (!resp.ok) {
          const data = await resp.json().catch(() => ({}));
          throw new Error(data.error || `保存失败: ${resp.status}`);
        }

        showSuccess('保存成功, 请刷新页面', showAlert);
        await refreshConfig();
      } catch (err) {
        showError(err instanceof Error ? err.message : '保存失败', showAlert);
        throw err;
      }
    });
  };

  if (!config) {
    return (
      <div className='flex justify-center items-center py-8'>
        <div className='flex items-center gap-3 px-6 py-3 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 rounded-xl border border-blue-200/50 dark:border-blue-700/50 shadow-md'>
          <div className='animate-spin rounded-full h-5 w-5 border-2 border-blue-300 border-t-blue-600 dark:border-blue-700 dark:border-t-blue-400'></div>
          <span className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            加载配置中...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className='space-y-6'>
      {/* 开启访客访问 */}
      <div>
        <div className='flex items-center justify-between'>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            开启访客访问
          </label>
          <button
            type='button'
            onClick={() =>
              setGuestSettings((prev) => ({ ...prev, enabled: !prev.enabled }))
            }
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 ${
              guestSettings.enabled
                ? buttonStyles.toggleOn
                : buttonStyles.toggleOff
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full ${
                buttonStyles.toggleThumb
              } transition-transform ${
                guestSettings.enabled
                  ? buttonStyles.toggleThumbOn
                  : buttonStyles.toggleThumbOff
              }`}
            />
          </button>
        </div>
        <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
          开启后未登录访客可浏览首页、播放与搜索（范围限定为下方访客源）；关闭后访客访问任何页面将直接跳转登录页。
        </p>
      </div>

      {/* 访客源设置 */}
      <div className='border-t border-gray-200 dark:border-gray-700 pt-6'>
        <div className='flex items-center justify-between gap-2 mb-1'>
          <div className='flex items-center gap-2'>
            <Users className='w-4 h-4 text-gray-500 dark:text-gray-400' />
            <h3 className='text-base font-medium text-gray-900 dark:text-gray-100'>
              访客源设置（顺序即优先级）
            </h3>
          </div>
          <span
            className={`text-xs ${
              isAtSourceLimit
                ? 'text-amber-600 dark:text-amber-400 font-medium'
                : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            已选 {activeSources.length}/{MAX_GUEST_SOURCES}
          </span>
        </div>
        <p className='mt-1 mb-4 text-xs text-gray-500 dark:text-gray-400'>
          访客首页聚合、搜索与换源仅使用勾选的源（最多可选 {MAX_GUEST_SOURCES}{' '}
          个）；未勾选任何源时使用默认访客源集合（
          {DEFAULT_GUEST_SOURCE_HINT}）。
        </p>

        {/* 失效 key 提示 */}
        {staleKeys.length > 0 && (
          <div className='mb-3 flex items-start gap-2 rounded-lg border border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-900/20 p-3'>
            <AlertTriangle className='w-4 h-4 text-yellow-600 dark:text-yellow-400 flex-shrink-0 mt-0.5' />
            <p className='text-xs text-yellow-700 dark:text-yellow-300'>
              以下访客源已不在可用非成人源配置中，保存后自动移除：
              {staleKeys.join('、')}
            </p>
          </div>
        )}

        {/* 源选择列表 */}
        {orderedCandidates.length === 0 ? (
          <div className='rounded-lg border border-dashed border-gray-200 dark:border-gray-700 p-4 text-center text-sm text-gray-500 dark:text-gray-400'>
            暂无可用源，请先在「视频源配置」中添加
          </div>
        ) : (
          <div className='rounded-lg border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-800 max-h-80 overflow-auto'>
            {orderedCandidates.map((site) => {
              const priorityIndex = activeSources.indexOf(site.key);
              const isSelected = priorityIndex >= 0;
              const isDisabledCheck = !isSelected && isAtSourceLimit;
              return (
                <div
                  key={site.key}
                  className='flex items-center gap-3 px-4 py-2.5'
                >
                  <input
                    type='checkbox'
                    checked={isSelected}
                    disabled={isDisabledCheck}
                    onChange={() => handleToggleSource(site.key)}
                    className='h-4 w-4 rounded border-gray-300 text-green-600 focus:ring-green-500 dark:border-gray-600 disabled:opacity-40 disabled:cursor-not-allowed'
                  />
                  <div className='flex-1 min-w-0'>
                    <div className='flex items-center gap-2'>
                      <span
                        className={`text-sm truncate ${
                          site.disabled
                            ? 'text-gray-400 dark:text-gray-500 line-through'
                            : 'text-gray-900 dark:text-gray-100'
                        }`}
                      >
                        {site.name}
                      </span>
                      {site.disabled && (
                        <span className='flex-shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'>
                          已禁用
                        </span>
                      )}
                    </div>
                    <span className='block text-xs text-gray-400 dark:text-gray-500 truncate'>
                      {site.key}
                    </span>
                  </div>
                  {isSelected && (
                    <>
                      <span className='text-xs text-gray-400 dark:text-gray-500 flex-shrink-0'>
                        #{priorityIndex + 1}
                      </span>
                      <div className='flex items-center gap-1 flex-shrink-0'>
                        <button
                          type='button'
                          aria-label={`上移 ${site.name}`}
                          onClick={() => handleMoveSource(site.key, -1)}
                          disabled={priorityIndex === 0}
                          className='p-1 rounded text-gray-400 hover:text-green-600 dark:hover:text-green-400 disabled:opacity-30 disabled:hover:text-gray-400'
                        >
                          <ArrowUp className='w-4 h-4' />
                        </button>
                        <button
                          type='button'
                          aria-label={`下移 ${site.name}`}
                          onClick={() => handleMoveSource(site.key, 1)}
                          disabled={priorityIndex === activeSources.length - 1}
                          className='p-1 rounded text-gray-400 hover:text-green-600 dark:hover:text-green-400 disabled:opacity-30 disabled:hover:text-gray-400'
                        >
                          <ArrowDown className='w-4 h-4' />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 操作按钮 */}
      <div className='flex justify-end'>
        <button
          onClick={handleSave}
          disabled={isLoading('saveGuestConfig')}
          className={`px-4 py-2 ${
            isLoading('saveGuestConfig')
              ? buttonStyles.disabled
              : buttonStyles.success
          } rounded-lg transition-colors`}
        >
          {isLoading('saveGuestConfig') ? '保存中…' : '保存'}
        </button>
      </div>

      {/* 通用弹窗组件 */}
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

export default GuestConfigPanel;
