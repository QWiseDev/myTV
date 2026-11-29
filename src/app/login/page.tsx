'use client';

import {
  AlertCircle,
  CheckCircle,
  Compass,
  Lock,
  MessageSquare,
  Send,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

import { useSite } from '@/components/SiteProvider';

function LoginPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 留言功能状态
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackContent, setFeedbackContent] = useState('');
  const [feedbackUsername, setFeedbackUsername] = useState('');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState(false);

  // 访客访问开关：管理页开启时显示「游客访问」入口（默认 false 防关闭态误显示）
  const [guestEnabled, setGuestEnabled] = useState(false);

  const { siteName } = useSite();

  // 登录前可访问（middleware 白名单），据此显隐游客入口
  useEffect(() => {
    const fetchGuestEnabled = async () => {
      try {
        const res = await fetch('/api/server-config');
        const data = await res.json();
        setGuestEnabled(data.GuestEnabled === true);
      } catch {
        /* 获取失败不显示游客入口 */
      }
    };
    fetchGuestEnabled();
  }, []);

  /**
   * iOS 钥匙串/QuickType 自动填充可能不派发 React 能捕获的 input 事件，
   * 受控 state 停留为空导致提交按钮一直 disabled（用户看到"按钮点不动"）。
   * 提交时以表单 DOM 实际值为准兜底（namedItem 按 id 命中），并同步回 state
   * 避免失败提示触发重渲染时把自动填充的内容清掉。
   */
  function readFormInput(form: HTMLFormElement, id: string): string {
    return (
      (form.elements.namedItem(id) as HTMLInputElement | null)?.value ?? ''
    );
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (loading) return;

    const form = e.currentTarget;
    const inputUsername = readFormInput(form, 'username').trim();
    const inputPassword = readFormInput(form, 'password');
    setUsername(inputUsername);
    setPassword(inputPassword);

    if (!inputUsername || !inputPassword) {
      setError('请输入用户名和密码');
      return;
    }

    try {
      setLoading(true);
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: inputPassword,
          username: inputUsername,
        }),
      });

      if (res.ok) {
        // 记录登入时间
        // 不等待、keepalive 绕过路由切换取消：串行等待会多付一个完整回源往返
        fetch('/api/user/my-stats', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loginTime: Date.now() }),
          keepalive: true,
        }).catch(() => undefined);

        const redirect = searchParams.get('redirect') || '/';
        router.replace(redirect);
      } else if (res.status === 401) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? '密码错误');
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? '服务器错误');
      }
    } catch (error) {
      setError('网络错误，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  // 提交留言
  const handleFeedbackSubmit = async () => {
    if (!feedbackContent.trim()) return;

    setFeedbackLoading(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: feedbackUsername.trim() || undefined,
          content: feedbackContent.trim(),
        }),
      });

      if (res.ok) {
        setFeedbackSuccess(true);
        setFeedbackContent('');
        setFeedbackUsername('');
        setTimeout(() => {
          setShowFeedbackModal(false);
          setFeedbackSuccess(false);
        }, 2000);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? '留言提交失败');
      }
    } catch {
      setError('网络错误，请稍后重试');
    } finally {
      setFeedbackLoading(false);
    }
  };

  return (
    // py-10 产生滚动余地：iOS 键盘不收缩布局视口，内容溢出才能滚动到被键盘遮住的按钮
    <div className='relative min-h-screen flex items-center justify-center px-4 py-10 overflow-y-auto bg-[#111214] text-[#f5f7fc]'>
      {/* 暗色底 + 品牌绿微光 */}
      <div className='absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,rgba(0, 184, 77,0.10),transparent_30rem)]' />

      <div className='relative z-10 w-full max-w-md rounded-2xl border border-[#2e3138] bg-[#1c1d1f] p-8 shadow-[0_24px_70px_rgba(0,0,0,0.45)] animate-fade-in sm:p-10'>
        {/* 标题区域 */}
        <div className='text-center mb-8'>
          <div className='mb-5 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-[#00b84d]/15'>
            <span className='h-3.5 w-3.5 rounded-full bg-[#00b84d]' />
          </div>
          <h1 className='mb-2 text-3xl font-bold text-[#f5f7fc]'>{siteName}</h1>
          <p className='text-sm text-[#9aa0ab]'>欢迎回来，请登录您的账户</p>
        </div>

        <form onSubmit={handleSubmit} className='space-y-5'>
          <div className='group'>
            <label
              htmlFor='username'
              className='block text-sm font-medium text-[#d5d9e0] mb-2'
            >
              用户名
            </label>
            <div className='relative'>
              <div className='absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none'>
                <User className='h-5 w-5 text-[#8a909a] transition-colors group-focus-within:text-[#00b84d]' />
              </div>
              <input
                id='username'
                type='text'
                autoComplete='username'
                className='block w-full rounded-lg border border-[#3a3d44] bg-[#292c33] py-3.5 pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                placeholder='请输入用户名'
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>
          </div>

          <div className='group'>
            <label
              htmlFor='password'
              className='block text-sm font-medium text-[#d5d9e0] mb-2'
            >
              密码
            </label>
            <div className='relative'>
              <div className='absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none'>
                <Lock className='h-5 w-5 text-[#8a909a] transition-colors group-focus-within:text-[#00b84d]' />
              </div>
              <input
                id='password'
                type='password'
                autoComplete='current-password'
                className='block w-full rounded-lg border border-[#3a3d44] bg-[#292c33] py-3.5 pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                placeholder='请输入密码'
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>

          {error && (
            <div className='flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 animate-slide-down'>
              <AlertCircle className='h-4 w-4 text-red-400 flex-shrink-0' />
              <p className='text-sm text-red-400'>{error}</p>
            </div>
          )}

          {/* 登录按钮：仅 loading 时禁用，空值提交给出明确提示而非无响应 */}
          <button
            type='submit'
            disabled={loading}
            className='inline-flex w-full justify-center items-center gap-2 rounded-lg bg-[#00b84d] py-3.5 text-base font-semibold text-white transition-colors duration-200 hover:bg-[#009940] disabled:cursor-not-allowed disabled:opacity-50'
          >
            <Lock className='h-5 w-5' />
            {loading ? '登录中...' : '立即登录'}
          </button>

          {/* 注册链接 */}
          <div className='pt-5 border-t border-[#2e3138]'>
            <p className='text-center text-[#9aa0ab] text-sm mb-3'>
              还没有账户？
            </p>
            <a
              href='/register'
              className='group flex items-center justify-center gap-2 w-full px-6 py-2.5 rounded-lg border border-[#3a3d44] text-[#f5f7fc] text-sm font-medium hover:border-[#00b84d] hover:text-[#00b84d] transition-colors'
            >
              <UserPlus className='w-4 h-4' />
              <span>立即注册</span>
              <span className='inline-block transition-transform group-hover:translate-x-1'>
                →
              </span>
            </a>

            {/* 游客访问入口：仅管理页开启访客访问时显示 */}
            {guestEnabled && (
              <Link
                href='/'
                className='group flex items-center justify-center gap-2 w-full mt-3 px-6 py-2.5 rounded-lg text-[#9aa0ab] text-sm font-medium hover:text-[#00b84d] transition-colors'
              >
                <Compass className='w-4 h-4' />
                <span>游客访问，随便逛逛</span>
              </Link>
            )}
          </div>
        </form>
      </div>

      {/* 留言按钮 */}
      <button
        onClick={() => setShowFeedbackModal(true)}
        className='fixed bottom-4 right-4 z-20 flex items-center gap-2 px-4 py-2 rounded-lg border border-[#2e3138] bg-[#1c1d1f]/90 backdrop-blur-sm shadow-sm hover:shadow-md transition-all duration-200 text-[#d5d9e0] hover:-translate-y-0.5'
      >
        <MessageSquare className='w-4 h-4' />
        <span className='text-sm font-medium'>留言反馈</span>
      </button>

      {/* 留言弹窗 */}
      {showFeedbackModal && (
        <div className='fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in'>
          <div className='relative w-full max-w-md rounded-2xl border border-[#2e3138] bg-[#1c1d1f] p-6 shadow-[0_24px_70px_rgba(0,0,0,0.5)] animate-scaleIn'>
            <button
              onClick={() => setShowFeedbackModal(false)}
              className='absolute top-4 right-4 p-1 rounded-md hover:bg-[#292c33] transition-colors'
            >
              <X className='w-5 h-5 text-[#9aa0ab]' />
            </button>

            <div className='text-center mb-6'>
              <div className='inline-flex items-center justify-center w-12 h-12 mb-3 rounded-lg bg-[#00b84d]/15'>
                <MessageSquare className='w-6 h-6 text-[#00b84d]' />
              </div>
              <h2 className='text-xl font-semibold text-[#f5f7fc]'>留言反馈</h2>
              <p className='text-sm text-[#9aa0ab] mt-1'>
                有问题或建议？请留言告诉我们
              </p>
            </div>

            {feedbackSuccess ? (
              <div className='flex flex-col items-center py-8'>
                <CheckCircle className='w-14 h-14 text-[#00b84d] mb-4' />
                <p className='text-lg font-medium text-[#f5f7fc]'>
                  留言提交成功！
                </p>
                <p className='text-sm text-[#9aa0ab] mt-1'>感谢您的反馈</p>
              </div>
            ) : (
              <div className='space-y-4'>
                <div>
                  <label className='block text-sm font-medium text-[#d5d9e0] mb-1'>
                    用户名（可选）
                  </label>
                  <input
                    type='text'
                    value={feedbackUsername}
                    onChange={(e) => setFeedbackUsername(e.target.value)}
                    placeholder='输入您的用户名方便我们回复'
                    className='w-full px-4 py-2.5 rounded-lg border border-[#3a3d44] bg-[#292c33] text-[#f5f7fc] placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 outline-none transition-colors'
                  />
                </div>
                <div>
                  <label className='block text-sm font-medium text-[#d5d9e0] mb-1'>
                    留言内容 *
                  </label>
                  <textarea
                    value={feedbackContent}
                    onChange={(e) => setFeedbackContent(e.target.value)}
                    placeholder='请输入您的留言内容...'
                    rows={4}
                    maxLength={500}
                    className='w-full px-4 py-2.5 rounded-lg border border-[#3a3d44] bg-[#292c33] text-[#f5f7fc] placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 outline-none transition-colors resize-none'
                  />
                  <p className='text-xs text-[#8a909a] text-right mt-1'>
                    {feedbackContent.length}/500
                  </p>
                </div>
                <button
                  onClick={handleFeedbackSubmit}
                  disabled={feedbackLoading || !feedbackContent.trim()}
                  className='w-full flex items-center justify-center gap-2 py-3 rounded-lg bg-[#00b84d] hover:bg-[#009940] text-white font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed'
                >
                  <Send className='w-4 h-4' />
                  {feedbackLoading ? '提交中...' : '提交留言'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <LoginPageClient />
    </Suspense>
  );
}
