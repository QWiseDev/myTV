interface LiveLoadingViewProps {
  loadingStage: 'loading' | 'fetching' | 'ready';
  loadingMessage: string;
}

/**
 * 直播页全屏初始化加载视图。
 */
export function LiveLoadingView({
  loadingStage,
  loadingMessage,
}: LiveLoadingViewProps) {
  return (
    <div className='flex items-center justify-center min-h-screen bg-transparent'>
      <div className='text-center max-w-md mx-auto px-6'>
        {/* 动画直播图标 */}
        <div className='relative mb-8'>
          <div className='relative mx-auto w-24 h-24 bg-gradient-to-r from-green-500 to-emerald-600 rounded-2xl shadow-2xl flex items-center justify-center transform hover:scale-105 transition-transform duration-300'>
            <div className='text-white text-4xl'>📺</div>
            <div className='absolute -inset-2 bg-gradient-to-r from-green-500 to-emerald-600 rounded-2xl opacity-20 animate-spin'></div>
          </div>

          {/* 浮动粒子效果 */}
          <div className='absolute top-0 left-0 w-full h-full pointer-events-none'>
            <div className='absolute top-2 left-2 w-2 h-2 bg-green-400 rounded-full animate-bounce'></div>
            <div
              className='absolute top-4 right-4 w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce'
              style={{ animationDelay: '0.5s' }}
            ></div>
            <div
              className='absolute bottom-3 left-6 w-1 h-1 bg-lime-400 rounded-full animate-bounce'
              style={{ animationDelay: '1s' }}
            ></div>
          </div>
        </div>

        {/* 进度指示器 */}
        <div className='mb-6 w-80 mx-auto'>
          <div className='flex justify-center space-x-2 mb-4'>
            <div
              className={`w-3 h-3 rounded-full transition-all duration-500 ${
                loadingStage === 'loading'
                  ? 'bg-green-500 scale-125'
                  : 'bg-green-500'
              }`}
            ></div>
            <div
              className={`w-3 h-3 rounded-full transition-all duration-500 ${
                loadingStage === 'fetching'
                  ? 'bg-green-500 scale-125'
                  : 'bg-green-500'
              }`}
            ></div>
            <div
              className={`w-3 h-3 rounded-full transition-all duration-500 ${
                loadingStage === 'ready'
                  ? 'bg-green-500 scale-125'
                  : 'bg-gray-300'
              }`}
            ></div>
          </div>

          {/* 进度条 */}
          <div className='w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2 overflow-hidden'>
            <div
              className='h-full bg-gradient-to-r from-green-500 to-emerald-600 rounded-full transition-all duration-1000 ease-out'
              style={{
                width:
                  loadingStage === 'loading'
                    ? '33%'
                    : loadingStage === 'fetching'
                      ? '66%'
                      : '100%',
              }}
            ></div>
          </div>
        </div>

        {/* 加载消息 */}
        <div className='space-y-2'>
          <p className='text-xl font-semibold text-gray-800 dark:text-gray-200 animate-pulse'>
            {loadingMessage}
          </p>
        </div>
      </div>
    </div>
  );
}

interface LiveErrorViewProps {
  error: string;
  onRetry: () => void;
}

/**
 * 直播页全屏错误视图。
 */
export function LiveErrorView({ error, onRetry }: LiveErrorViewProps) {
  return (
    <div className='flex items-center justify-center min-h-screen bg-transparent'>
      <div className='text-center max-w-md mx-auto px-6'>
        <div className='relative mb-8'>
          <div className='relative mx-auto w-24 h-24 bg-gradient-to-r from-red-500 to-orange-500 rounded-2xl shadow-2xl flex items-center justify-center transform hover:scale-105 transition-transform duration-300'>
            <div className='text-white text-4xl'>😵</div>
            <div className='absolute -inset-2 bg-gradient-to-r from-red-500 to-orange-500 rounded-2xl opacity-20 animate-pulse'></div>
          </div>
        </div>

        <div className='space-y-4 mb-8'>
          <h2 className='text-2xl font-bold text-gray-800 dark:text-gray-200'>
            哎呀，出现了一些问题
          </h2>
          <div className='bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4'>
            <p className='text-red-600 dark:text-red-400 font-medium'>
              {error}
            </p>
          </div>
          <p className='text-sm text-gray-500 dark:text-gray-400'>
            请检查网络连接或尝试刷新页面
          </p>
        </div>

        <div className='space-y-3'>
          <button
            onClick={onRetry}
            className='w-full px-6 py-3 bg-gradient-to-r from-blue-500 to-cyan-600 text-white rounded-xl font-medium hover:from-blue-600 hover:to-cyan-700 transform hover:scale-105 transition-all duration-200 shadow-lg hover:shadow-xl'
          >
            🔄 重新尝试
          </button>
        </div>
      </div>
    </div>
  );
}
