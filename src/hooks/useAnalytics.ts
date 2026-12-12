import { useEffect } from 'react';

import { analytics } from '@/lib/analytics';

const analyticsActions = {
  trackVideoPlay: analytics.trackVideoPlay.bind(analytics),
  trackVideoPause: analytics.trackVideoPause.bind(analytics),
  trackVideoComplete: analytics.trackVideoComplete.bind(analytics),
  trackVideoFavorite: analytics.trackVideoFavorite.bind(analytics),
  trackVideoShare: analytics.trackVideoShare.bind(analytics),
  trackVideoDownload: analytics.trackVideoDownload.bind(analytics),
  trackUserRegistration: analytics.trackUserRegistration.bind(analytics),
  trackUserLogin: analytics.trackUserLogin.bind(analytics),
  trackUserLogout: analytics.trackUserLogout.bind(analytics),
  trackSearch: analytics.trackSearch.bind(analytics),
  trackPageView: analytics.trackPageView.bind(analytics),
  trackCategoryView: analytics.trackCategoryView.bind(analytics),
  trackPageLoadTime: analytics.trackPageLoadTime.bind(analytics),
  trackVideoLoadTime: analytics.trackVideoLoadTime.bind(analytics),
  trackApiPerformance: analytics.trackApiPerformance.bind(analytics),
  trackError: analytics.trackError.bind(analytics),
  trackConversion: analytics.trackConversion.bind(analytics),
  trackUserRetention: analytics.trackUserRetention.bind(analytics),
  trackFeatureUsage: analytics.trackFeatureUsage.bind(analytics),
  setUserId: analytics.setUserId.bind(analytics),
  setUserType: analytics.setUserType.bind(analytics),
  isReady: analytics.isReady.bind(analytics),
};

/**
 * React Hook for Analytics
 * 提供便捷的埋点方法
 */
export function useAnalytics() {
  // 初始化 Analytics（Clarity 未就绪时由 lib 层事件队列兜底，无需轮询等待）
  useEffect(() => {
    if (typeof window === 'undefined') return;
    analytics.init();
  }, []);

  return analyticsActions;
}

/**
 * 页面性能监控 Hook
 */
export function usePagePerformance(pageName?: string) {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const startTime = performance.now();

    // 监听页面加载完成
    const handleLoad = () => {
      const loadTime = performance.now() - startTime;
      analytics.trackPageLoadTime(Math.round(loadTime), pageName);
    };

    if (document.readyState === 'complete') {
      handleLoad();
    } else {
      window.addEventListener('load', handleLoad);
    }

    return () => {
      window.removeEventListener('load', handleLoad);
    };
  }, [pageName]);
}

/**
 * 错误监控 Hook
 */
export function useErrorMonitoring() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 监听 JavaScript 错误
    const handleError = (event: ErrorEvent) => {
      analytics.trackError('javascript_error', event.message, {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
        stack: event.error?.stack,
      });
    };

    // 监听 Promise 拒绝
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      analytics.trackError(
        'unhandled_promise_rejection',
        String(event.reason),
        {
          stack: event.reason?.stack,
        },
      );
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener(
        'unhandledrejection',
        handleUnhandledRejection,
      );
    };
  }, []);
}
