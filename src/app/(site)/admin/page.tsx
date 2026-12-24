/* eslint-disable @typescript-eslint/no-explicit-any */

'use client';

import {
  Brain,
  ChevronDown,
  ChevronUp,
  Database,
  DoorOpen,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  MessageSquare,
  Settings,
  TestTube,
  Tv,
  Users,
  Video,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  Activity,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react';

import { AdminConfig, AdminConfigResult } from '@/lib/admin.types';

import { AdminResetConfigModal } from './_components/AdminResetConfigModal';
import {
  AlertModal,
  buttonStyles,
  showError,
  showSuccess,
  useAlertModal,
  useLoadingState,
} from './_components/adminShared';

// 可折叠标签组件
interface CollapsibleTabProps {
  title: string;
  icon?: ReactNode;
  isExpanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

const CollapsibleTab = ({
  title,
  icon,
  isExpanded,
  onToggle,
  children,
}: CollapsibleTabProps) => {
  const [hasOpened, setHasOpened] = useState(isExpanded);

  return (
    <div className='rounded-xl shadow-sm mb-4 overflow-hidden bg-white/80 backdrop-blur-md dark:bg-gray-800/50 dark:ring-1 dark:ring-gray-700'>
      <button
        type='button'
        aria-expanded={isExpanded}
        onClick={() => {
          if (!isExpanded && !hasOpened) {
            setHasOpened(true);
          }
          onToggle();
        }}
        className='w-full px-6 py-4 flex items-center justify-between bg-gray-50/70 dark:bg-gray-800/60 hover:bg-gray-100/80 dark:hover:bg-gray-700/60 transition-colors'
      >
        <div className='flex items-center gap-3'>
          {icon}
          <h3 className='text-lg font-medium text-gray-900 dark:text-gray-100'>
            {title}
          </h3>
        </div>
        <div className='text-gray-500 dark:text-gray-400'>
          {isExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
        </div>
      </button>

      {(hasOpened || isExpanded) && (
        <Activity mode={isExpanded ? 'visible' : 'hidden'}>
          <div className='px-6 py-4'>{children}</div>
        </Activity>
      )}
    </div>
  );
};

const SectionSkeleton = () => (
  <div className='rounded-xl border border-dashed border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-800/40 p-6 text-center text-sm text-gray-500 dark:text-gray-400'>
    <div className='animate-pulse'>模块加载中...</div>
  </div>
);

const UserConfigPanel = dynamic(() => import('./_components/UserConfigPanel'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const VideoSourceConfigPanel = dynamic(
  () => import('./_components/VideoSourceConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const CategoryConfigPanel = dynamic(
  () => import('./_components/CategoryConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const ConfigFilePanel = dynamic(() => import('./_components/ConfigFilePanel'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const SiteConfigPanel = dynamic(() => import('./_components/SiteConfigPanel'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const HeroBannerConfigPanel = dynamic(
  () => import('./_components/HeroBannerConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const GuestConfigPanel = dynamic(
  () => import('./_components/GuestConfigPanel'),
  {
    loading: () => <SectionSkeleton />,
    ssr: false,
  },
);

const CustomAdFilterConfigPanel = dynamic(
  () => import('./_components/CustomAdFilterConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const LiveSourceConfigPanel = dynamic(
  () => import('./_components/LiveSourceConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const NetDiskConfigPanel = dynamic(
  () => import('./_components/NetDiskConfigPanel'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const AIRecommendConfigPanel = dynamic(
  () => import('@/components/AIRecommendConfig'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const DeploymentPanel = dynamic(() => import('./_components/DeploymentPanel'), {
  ssr: false,
});
const CacheManagerPanel = dynamic(() => import('@/components/CacheManager'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const DataMigrationPanel = dynamic(() => import('@/components/DataMigration'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const SourceTestModule = dynamic(
  () => import('@/components/SourceTestModule'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const TVBoxSecurityConfigPanel = dynamic(
  () => import('@/components/TVBoxSecurityConfig'),
  { loading: () => <SectionSkeleton />, ssr: false },
);

const YouTubeConfigPanel = dynamic(() => import('@/components/YouTubeConfig'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const DanmuConfigPanel = dynamic(() => import('@/components/DanmuConfig'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

const FeedbackPanel = dynamic(() => import('./_components/FeedbackPanel'), {
  loading: () => <SectionSkeleton />,
  ssr: false,
});

// 用户配置组件
function AdminPageClient() {
  const { alertModal, showAlert, hideAlert } = useAlertModal();
  const { isLoading, withLoading } = useLoadingState();
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<'owner' | 'admin' | null>(null);
  const [showResetConfigModal, setShowResetConfigModal] = useState(false);
  const [expandedTabs, setExpandedTabs] = useState<{ [key: string]: boolean }>({
    userConfig: false,
    videoSource: false,
    sourceTest: false,
    liveSource: false,
    siteConfig: false,
    heroBannerConfig: false,
    guestConfig: false,
    customAdFilter: false,
    categoryConfig: false,
    netdiskConfig: false,
    aiRecommendConfig: false,
    youtubeConfig: false,
    danmuConfig: false,
    tvboxSecurityConfig: false,
    configFile: false,
    deployment: false,
    cacheManager: false,
    dataMigration: false,
    feedbackPanel: false,
  });

  const requestAdminConfig = useCallback(async () => {
    const response = await fetch(`/api/admin/config`);

    if (!response.ok) {
      const data = (await response.json()) as any;
      throw new Error(`获取配置失败: ${data.error}`);
    }

    return (await response.json()) as AdminConfigResult;
  }, []);

  // 获取管理员配置
  // showLoading 用于控制是否在请求期间显示整体加载骨架。
  const fetchConfig = useCallback(
    async (showLoading = false) => {
      try {
        if (showLoading) {
          setLoading(true);
        }

        const data = await requestAdminConfig();
        setConfig(data.Config);
        setRole(data.Role);
        setError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '获取配置失败';
        showError(msg, showAlert);
        setError(msg);
      } finally {
        if (showLoading) {
          setLoading(false);
        }
      }
    },
    [requestAdminConfig, showAlert],
  );

  useEffect(() => {
    let cancelled = false;
    // 首次加载时 loading 初始即为 true，异步拉取完成后写入配置
    const load = async () => {
      try {
        const data = await requestAdminConfig();
        if (cancelled) return;
        setConfig(data.Config);
        setRole(data.Role);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '获取配置失败';
        showError(msg, showAlert);
        setError(msg);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [requestAdminConfig, showAlert]);

  // 切换标签展开状态
  const toggleTab = (tabKey: string) => {
    setExpandedTabs((prev) => ({
      ...prev,
      [tabKey]: !prev[tabKey],
    }));
  };

  // 新增: 重置配置处理函数
  const handleResetConfig = () => {
    setShowResetConfigModal(true);
  };

  const handleConfirmResetConfig = async () => {
    await withLoading('resetConfig', async () => {
      try {
        const response = await fetch(`/api/admin/reset`, {
          method: 'POST',
        });
        if (!response.ok) {
          throw new Error(`重置失败: ${response.status}`);
        }
        showSuccess('重置成功，请刷新页面！', showAlert);
        await fetchConfig();
        setShowResetConfigModal(false);
      } catch (err) {
        showError(err instanceof Error ? err.message : '重置失败', showAlert);
      }
    });
  };

  if (loading) {
    return (
      <div className='px-2 sm:px-10 py-4 sm:py-8'>
        <div className='max-w-[95%] mx-auto'>
          <h1 className='text-2xl font-bold text-gray-900 dark:text-gray-100 mb-8'>
            管理员设置
          </h1>
          <div className='space-y-6'>
            {Array.from({ length: 3 }).map((_, index) => (
              <div
                key={index}
                className='relative h-24 bg-gradient-to-r from-gray-100 via-gray-200 to-gray-100 dark:from-gray-800 dark:via-gray-700 dark:to-gray-800 rounded-xl overflow-hidden'
              >
                <div className='absolute inset-0 -translate-x-full animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent via-white/20 to-transparent'></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <>
        <div className='px-2 sm:px-10 py-4 sm:py-8'>
          <div className='max-w-[95%] mx-auto'>
            <h1 className='text-2xl font-bold text-gray-900 dark:text-gray-100 mb-6'>
              管理员设置
            </h1>
            <div className='rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50/70 dark:bg-red-950/30 p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4'>
              <div>
                <p className='text-sm font-medium text-red-700 dark:text-red-300'>
                  加载管理配置失败
                </p>
                <p className='text-xs text-red-600/80 dark:text-red-400/80 mt-1'>
                  {error}
                </p>
              </div>
              <button
                type='button'
                onClick={() => void fetchConfig(true)}
                className='self-start sm:self-auto px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors'
              >
                重新加载
              </button>
            </div>
          </div>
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
      </>
    );
  }

  const iconClass = 'text-gray-600 dark:text-gray-400';
  const adminSections: Array<{
    key: string;
    title: string;
    icon: ReactNode;
    ownerOnly?: boolean;
    content: ReactNode;
  }> = [
    {
      key: 'configFile',
      title: '配置文件',
      icon: <FileText size={20} className={iconClass} />,
      ownerOnly: true,
      content: <ConfigFilePanel config={config} refreshConfig={fetchConfig} />,
    },
    {
      key: 'siteConfig',
      title: '站点配置',
      icon: <Settings size={20} className={iconClass} />,
      content: <SiteConfigPanel config={config} refreshConfig={fetchConfig} />,
    },
    {
      key: 'heroBannerConfig',
      title: '首页 Banner 配置',
      icon: <ImageIcon size={20} className={iconClass} />,
      content: (
        <HeroBannerConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'guestConfig',
      title: '访客模式',
      icon: <DoorOpen size={20} className={iconClass} />,
      content: <GuestConfigPanel config={config} refreshConfig={fetchConfig} />,
    },
    {
      key: 'customAdFilter',
      title: '自定义去广告',
      icon: <Settings size={20} className={iconClass} />,
      content: (
        <CustomAdFilterConfigPanel
          config={config}
          refreshConfig={fetchConfig}
        />
      ),
    },
    {
      key: 'userConfig',
      title: '用户配置',
      icon: <Users size={20} className={iconClass} />,
      content: (
        <UserConfigPanel
          config={config}
          role={role}
          refreshConfig={fetchConfig}
        />
      ),
    },
    {
      key: 'videoSource',
      title: '视频源配置',
      icon: <Video size={20} className={iconClass} />,
      content: (
        <VideoSourceConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'sourceTest',
      title: '源检测',
      icon: <TestTube size={20} className={iconClass} />,
      content: <SourceTestModule />,
    },
    {
      key: 'liveSource',
      title: '直播源配置',
      icon: <Tv size={20} className={iconClass} />,
      content: (
        <LiveSourceConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'categoryConfig',
      title: '分类配置',
      icon: <FolderOpen size={20} className={iconClass} />,
      content: (
        <CategoryConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'netdiskConfig',
      title: '网盘搜索配置',
      icon: <Database size={20} className={iconClass} />,
      content: (
        <NetDiskConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'aiRecommendConfig',
      title: 'AI推荐配置',
      icon: <Brain size={20} className={iconClass} />,
      content: (
        <AIRecommendConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'youtubeConfig',
      title: 'YouTube配置',
      icon: <Video size={20} className={iconClass} />,
      content: (
        <YouTubeConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'danmuConfig',
      title: '弹幕配置',
      icon: <MessageSquare size={20} className={iconClass} />,
      content: <DanmuConfigPanel config={config} refreshConfig={fetchConfig} />,
    },
    {
      key: 'tvboxSecurityConfig',
      title: 'TVBox安全配置',
      icon: <Settings size={20} className={iconClass} />,
      content: (
        <TVBoxSecurityConfigPanel config={config} refreshConfig={fetchConfig} />
      ),
    },
    {
      key: 'deployment',
      title: '节点管理',
      icon: <Database size={20} className={iconClass} />,
      ownerOnly: true,
      content: <DeploymentPanel />,
    },
    {
      key: 'cacheManager',
      title: '缓存管理',
      icon: <Database size={20} className={iconClass} />,
      ownerOnly: true,
      content: <CacheManagerPanel />,
    },
    {
      key: 'dataMigration',
      title: '数据迁移',
      icon: <Database size={20} className={iconClass} />,
      ownerOnly: true,
      content: <DataMigrationPanel onRefreshConfig={fetchConfig} />,
    },
    {
      key: 'feedbackPanel',
      title: '用户留言',
      icon: <MessageSquare size={20} className={iconClass} />,
      content: <FeedbackPanel role={role} />,
    },
  ];

  return (
    <>
      <div className='px-2 sm:px-10 py-4 sm:py-8'>
        <div className='max-w-[95%] mx-auto'>
          {/* 标题 + 重置配置按钮 */}
          <div className='flex items-center gap-2 mb-8'>
            <h1 className='text-2xl font-bold text-gray-900 dark:text-gray-100'>
              管理员设置
            </h1>
            {config && role === 'owner' && (
              <button
                type='button'
                onClick={handleResetConfig}
                className={`px-3 py-1 text-xs rounded-md transition-colors ${buttonStyles.dangerSmall}`}
              >
                重置配置
              </button>
            )}
          </div>

          <div className='space-y-4'>
            {adminSections
              .filter((section) => !section.ownerOnly || role === 'owner')
              .map((section) => (
                <CollapsibleTab
                  key={section.key}
                  title={section.title}
                  icon={section.icon}
                  isExpanded={Boolean(expandedTabs[section.key])}
                  onToggle={() => toggleTab(section.key)}
                >
                  {section.content}
                </CollapsibleTab>
              ))}
          </div>
        </div>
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

      <AdminResetConfigModal
        isOpen={showResetConfigModal}
        isSubmitting={isLoading('resetConfig')}
        onClose={() => setShowResetConfigModal(false)}
        onConfirm={handleConfirmResetConfig}
      />
    </>
  );
}

export default function AdminPage() {
  return (
    <Suspense>
      <AdminPageClient />
    </Suspense>
  );
}
