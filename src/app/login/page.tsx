'use client';

import {
  AlertCircle,
  ArrowRight,
  CheckCircle,
  Compass,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Send,
  User,
  X,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';

import styles from './login.module.css';

import {
  notifyAuthStateChanged,
  readFormInput,
  recordLoginStat,
  sanitizeRedirectPath,
  submitLogin,
} from '@/lib/auth-client';
import { usePublicAuthConfig } from '@/hooks/useGuestEnabled';

import LineSelector from '@/components/LineSelector';
import { useSite } from '@/components/SiteProvider';

import cinemaNight from './cinema-night.webp';

function LoginPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [motionPaused, setMotionPaused] = useState(false);

  // 留言功能状态
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackContent, setFeedbackContent] = useState('');
  const [feedbackUsername, setFeedbackUsername] = useState('');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // 公开鉴权配置：访客访问开关、开放注册开关与存储类型
  const { guestEnabled, allowRegister, storageType, loaded } =
    usePublicAuthConfig();
  const showRegisterEntry =
    !loaded || (allowRegister && storageType !== 'localstorage');
  const rawRedirect = searchParams.get('redirect');
  const safeRedirect = rawRedirect ? sanitizeRedirectPath(rawRedirect, '') : '';
  const registerHref = safeRedirect
    ? `/register?redirect=${encodeURIComponent(safeRedirect)}`
    : '/register';

  const { siteName } = useSite();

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
      const result = await submitLogin({
        username: inputUsername,
        password: inputPassword,
      });

      if (result.ok) {
        recordLoginStat();
        notifyAuthStateChanged();
        const redirect = sanitizeRedirectPath(searchParams.get('redirect'));
        router.replace(redirect);
        // 登录态已变化，重新获取服务端布局，避免沿用访客预取结果。
        router.refresh();
      } else {
        setError(result.error ?? '服务器错误');
      }
    } finally {
      setLoading(false);
    }
  };

  // 提交留言
  const handleFeedbackSubmit = async () => {
    if (!feedbackContent.trim()) return;

    setFeedbackError(null);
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
        if (feedbackTimerRef.current) {
          clearTimeout(feedbackTimerRef.current);
        }
        feedbackTimerRef.current = setTimeout(() => {
          setShowFeedbackModal(false);
          setFeedbackSuccess(false);
        }, 2000);
      } else {
        const data = await res.json().catch(() => ({}));
        setFeedbackError(data.error ?? '留言提交失败');
      }
    } catch {
      setFeedbackError('网络错误，请稍后重试');
    } finally {
      setFeedbackLoading(false);
    }
  };

  return (
    <main className='fixed inset-x-0 top-0 isolate flex h-dvh flex-col overflow-hidden bg-[#091410] text-[#f5f7f6]'>
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-0 -z-10 overflow-hidden'
      >
        <Image
          src={cinemaNight}
          alt=''
          priority
          unoptimized
          fill
          sizes='100vw'
          style={{ animationPlayState: motionPaused ? 'paused' : 'running' }}
          className={`${styles.cinemaScene} object-cover object-[15%_center] lg:object-center`}
        />
        <div className='absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-[#08130f]/95 md:bg-gradient-to-r md:from-black/10 md:via-transparent md:to-[#08130f]/75' />
      </div>
      <header className='mx-auto flex w-full max-w-[1600px] shrink-0 items-center justify-between gap-4 px-6 py-5 sm:px-[5vw] sm:py-[clamp(0.75rem,2.5dvh,2rem)]'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <Image
            src='/icons/icon-192x192.png'
            unoptimized
            width={40}
            height={40}
            alt=''
            className='rounded-xl'
          />
          <span className='truncate text-xl font-extrabold tracking-tight text-white drop-shadow-md sm:text-2xl'>
            {siteName}
          </span>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <LineSelector dark />
          <button
            type='button'
            aria-label={motionPaused ? '播放背景动画' : '暂停背景动画'}
            title={motionPaused ? '播放背景动画' : '暂停背景动画'}
            onClick={() => setMotionPaused((paused) => !paused)}
            className='hidden h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/35 text-white hover:bg-black/60 motion-safe:flex'
          >
            {motionPaused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button
            type='button'
            onClick={() => setShowFeedbackModal(true)}
            className='flex shrink-0 items-center gap-2 rounded-full border border-white/20 bg-black/35 px-4 py-2 text-sm text-white hover:bg-black/60'
          >
            <MessageSquare size={16} />
            留言反馈
          </button>
        </div>
      </header>
      <div className='mx-auto flex min-h-0 w-full max-w-[1520px] flex-1 flex-col items-center overflow-y-auto overscroll-contain px-4 pb-[max(clamp(1rem,10dvh,6rem),env(safe-area-inset-bottom))] pt-4 sm:px-[6vw] md:items-end md:pb-[clamp(1rem,4dvh,3rem)]'>
        <section className='mt-auto w-full max-w-[304px] shrink-0 md:mb-auto rounded-[20px] md:max-w-[420px] md:rounded-[26px] border border-white/15 bg-[#101c16]/60 px-5 pb-2 pt-5 shadow-[0_8px_30px_#0004] backdrop-blur-md md:bg-[#111d19]/95 md:px-10 md:py-[clamp(1rem,3dvh,2.75rem)] md:shadow-[0_18px_64px_#0006] md:backdrop-blur-xl'>
          <div className='mb-4 md:mb-[clamp(1rem,2.5dvh,2rem)]'>
            <h1 className='text-[22px] md:text-[32px] font-bold leading-tight tracking-tight'>
              欢迎回来
            </h1>
            <p className='hidden md:block mt-2 text-sm leading-6 text-[#afbeb6]'>
              登录账户，继续观看。
            </p>
          </div>
          <form
            onSubmit={handleSubmit}
            className='space-y-2.5 md:space-y-[clamp(0.75rem,2dvh,1.25rem)]'
          >
            <div className='group'>
              <label
                htmlFor='username'
                className='sr-only md:not-sr-only md:mb-2 md:block text-sm font-medium text-[#d5d9e0]'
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
                  className='block w-full rounded-lg border border-[#405047] bg-[#16251d]/75 py-2 text-base min-h-11 md:bg-[#202e28] md:py-[clamp(0.5rem,1.3dvh,0.875rem)] pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#b2bdb7] md:placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                  placeholder='请输入用户名'
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            </div>

            <div className='group'>
              <label
                htmlFor='password'
                className='sr-only md:not-sr-only md:mb-2 md:block text-sm font-medium text-[#d5d9e0]'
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
                  className='block w-full rounded-lg border border-[#405047] bg-[#16251d]/75 py-2 text-base min-h-11 md:bg-[#202e28] md:py-[clamp(0.5rem,1.3dvh,0.875rem)] pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#b2bdb7] md:placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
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
              className='flex w-full items-center justify-center gap-2 rounded-full bg-[#90ef38] min-h-11 py-2 md:py-[clamp(0.5rem,1.3dvh,0.875rem)] text-base font-bold text-[#102006] transition-colors hover:bg-[#abff58] active:bg-[#7bdf2e] disabled:cursor-wait disabled:opacity-60'
            >
              {loading ? '登录中...' : '立即登录'}{' '}
              <ArrowRight size={18} aria-hidden />
            </button>

            <div className='flex items-center justify-center gap-6 text-center text-xs text-[#ced8d1] md:block md:border-t md:border-white/10 md:pt-5 md:text-sm md:text-[#adbcb3]'>
              {showRegisterEntry && (
                <>
                  <span className='hidden md:inline'>还没有账户？ </span>
                  <Link
                    href={registerHref}
                    className='inline-flex min-h-11 items-center font-semibold text-[#a4f76a] hover:underline md:inline'
                  >
                    立即注册
                  </Link>
                </>
              )}
              {/* 游客访问入口：仅管理页开启访客访问时显示 */}
              {guestEnabled && (
                <Link
                  href='/'
                  className='group flex min-h-11 items-center justify-center gap-1 rounded-lg text-[#ced8d1] font-medium md:mt-3 md:w-full md:gap-2 md:px-6 md:py-2.5 md:text-sm md:text-[#9aa0ab] hover:text-[#00b84d] transition-colors'
                >
                  <Compass className='w-4 h-4' />
                  <span>
                    游客访问<span className='hidden md:inline'>，随便逛逛</span>
                  </span>
                </Link>
              )}
            </div>
          </form>
        </section>
      </div>
      {/* 留言弹窗 */}
      {showFeedbackModal && (
        <div className='fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in'>
          <div className='relative max-h-full w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[#2e3138] bg-[#1c1d1f] p-6 shadow-[0_24px_70px_rgba(0,0,0,0.5)] animate-scaleIn'>
            <button
              aria-label='关闭留言反馈'
              onClick={() => {
                setShowFeedbackModal(false);
                setFeedbackError(null);
              }}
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
                {feedbackError && (
                  <div className='flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30'>
                    <AlertCircle className='h-4 w-4 text-red-400 flex-shrink-0' />
                    <p className='text-sm text-red-400'>{feedbackError}</p>
                  </div>
                )}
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
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className='fixed inset-0 bg-[#091410]' />}>
      <LoginPageClient />
    </Suspense>
  );
}
