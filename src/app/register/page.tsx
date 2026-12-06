'use client';

import {
  AlertCircle,
  ArrowRight,
  CheckCircle,
  Compass,
  Lock,
  Shield,
  User,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';

import styles from '../login/login.module.css';

import {
  markLoginRecordedLocally,
  notifyAuthStateChanged,
  readFormInput,
  sanitizeRedirectPath,
  submitRegister,
} from '@/lib/auth-client';
import { usePublicAuthConfig } from '@/hooks/useGuestEnabled';

import { useSite } from '@/components/SiteProvider';

import cinemaNight from '../login/cinema-night.webp';

function RegisterPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { guestEnabled, allowRegister, storageType, loaded } =
    usePublicAuthConfig();
  const { siteName } = useSite();
  const rawRedirect = searchParams.get('redirect');
  const safeRedirect = rawRedirect ? sanitizeRedirectPath(rawRedirect, '') : '';
  const loginHref = safeRedirect
    ? `/login?redirect=${encodeURIComponent(safeRedirect)}`
    : '/login';

  // localStorage 模式不支持注册，直接引导回登录页（不再发空 POST /api/register 探活消耗限速）
  useEffect(() => {
    if (loaded && storageType === 'localstorage') {
      router.replace(loginHref);
    }
  }, [loaded, storageType, router, loginHref]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (loading || success) return;

    const form = e.currentTarget;
    const inputUsername = readFormInput(form, 'username').trim();
    const inputPassword = readFormInput(form, 'password');
    const inputConfirm = readFormInput(form, 'confirmPassword');
    setUsername(inputUsername);
    setPassword(inputPassword);
    setConfirmPassword(inputConfirm);

    if (!inputUsername || !inputPassword || !inputConfirm) {
      setError('请填写完整的注册信息');
      return;
    }

    if (inputPassword !== inputConfirm) {
      setError('两次输入的密码不一致');
      return;
    }

    try {
      setLoading(true);
      const result = await submitRegister({
        username: inputUsername,
        password: inputPassword,
        confirmPassword: inputConfirm,
      });

      if (result.ok) {
        markLoginRecordedLocally();
        notifyAuthStateChanged();
        setError(null);
        setSuccess('注册成功！正在跳转...');
        const redirect = sanitizeRedirectPath(searchParams.get('redirect'));
        redirectTimerRef.current = setTimeout(() => {
          router.replace(redirect);
          router.refresh();
        }, 1200);
      } else {
        setError(result.error ?? '注册失败');
      }
    } finally {
      setLoading(false);
    }
  };

  if (!loaded || storageType === 'localstorage') {
    return <div className='fixed inset-0 bg-[#091410]' />;
  }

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
      </header>

      <div className='mx-auto flex min-h-0 w-full max-w-[1520px] flex-1 flex-col items-center overflow-y-auto overscroll-contain px-4 pb-[max(clamp(1rem,10dvh,6rem),env(safe-area-inset-bottom))] pt-4 sm:px-[6vw] md:items-end md:pb-[clamp(1rem,4dvh,3rem)]'>
        <section className='mt-auto w-full max-w-[304px] shrink-0 md:mb-auto rounded-[20px] md:max-w-[420px] md:rounded-[26px] border border-white/15 bg-[#101c16]/60 px-5 pb-4 pt-5 shadow-[0_8px_30px_#0004] backdrop-blur-md md:bg-[#111d19]/95 md:px-10 md:py-[clamp(1rem,3dvh,2.75rem)] md:shadow-[0_18px_64px_#0006] md:backdrop-blur-xl'>
          {!allowRegister ? (
            <div className='space-y-5 text-center'>
              <div className='mx-auto inline-flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15'>
                <AlertCircle className='h-6 w-6 text-amber-400' />
              </div>
              <div>
                <h1 className='text-2xl font-bold text-[#f5f7fc]'>
                  注册功能暂不可用
                </h1>
                <p className='mt-2 text-sm text-[#afbeb6]'>
                  管理员已关闭用户注册功能，如需账户请联系网站管理员。
                </p>
              </div>
              <Link
                href={loginHref}
                className='flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#90ef38] py-2 text-base font-bold text-[#102006] transition-colors hover:bg-[#abff58]'
              >
                返回登录
                <ArrowRight size={18} aria-hidden />
              </Link>
              {guestEnabled && (
                <Link
                  href='/'
                  className='flex min-h-11 w-full items-center justify-center gap-1.5 text-sm font-medium text-[#ced8d1] transition-colors hover:text-[#00b84d]'
                >
                  <Compass className='h-4 w-4' />
                  <span>游客访问，随便逛逛</span>
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className='mb-4 md:mb-[clamp(1rem,2.5dvh,2rem)]'>
                <h1 className='text-[22px] md:text-[32px] font-bold leading-tight tracking-tight'>
                  创建账户
                </h1>
                <p className='hidden md:block mt-2 text-sm leading-6 text-[#afbeb6]'>
                  注册后自动登录，跨设备同步观看记录。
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
                    <div className='pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4'>
                      <User className='h-5 w-5 text-[#8a909a] transition-colors group-focus-within:text-[#00b84d]' />
                    </div>
                    <input
                      id='username'
                      name='username'
                      type='text'
                      autoComplete='username'
                      className='block w-full rounded-lg border border-[#405047] bg-[#16251d]/75 py-2 text-base min-h-11 md:bg-[#202e28] md:py-[clamp(0.5rem,1.3dvh,0.875rem)] pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#b2bdb7] md:placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                      placeholder='3-20位字母数字下划线'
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
                    <div className='pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4'>
                      <Lock className='h-5 w-5 text-[#8a909a] transition-colors group-focus-within:text-[#00b84d]' />
                    </div>
                    <input
                      id='password'
                      name='password'
                      type='password'
                      autoComplete='new-password'
                      className='block w-full rounded-lg border border-[#405047] bg-[#16251d]/75 py-2 text-base min-h-11 md:bg-[#202e28] md:py-[clamp(0.5rem,1.3dvh,0.875rem)] pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#b2bdb7] md:placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                      placeholder='至少8位字符'
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>

                <div className='group'>
                  <label
                    htmlFor='confirmPassword'
                    className='sr-only md:not-sr-only md:mb-2 md:block text-sm font-medium text-[#d5d9e0]'
                  >
                    确认密码
                  </label>
                  <div className='relative'>
                    <div className='pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4'>
                      <Shield className='h-5 w-5 text-[#8a909a] transition-colors group-focus-within:text-[#00b84d]' />
                    </div>
                    <input
                      id='confirmPassword'
                      name='confirmPassword'
                      type='password'
                      autoComplete='new-password'
                      className='block w-full rounded-lg border border-[#405047] bg-[#16251d]/75 py-2 text-base min-h-11 md:bg-[#202e28] md:py-[clamp(0.5rem,1.3dvh,0.875rem)] pl-12 pr-4 text-[#f5f7fc] outline-none transition-colors duration-200 placeholder:text-[#b2bdb7] md:placeholder:text-[#8a909a] focus:border-[#00b84d] focus:ring-2 focus:ring-[#00b84d]/20 sm:text-base'
                      placeholder='再次输入密码'
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                </div>

                {error && (
                  <div className='flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 animate-slide-down'>
                    <AlertCircle className='h-4 w-4 text-red-400 flex-shrink-0' />
                    <p className='text-sm text-red-400'>{error}</p>
                  </div>
                )}

                {success && (
                  <div className='flex items-center gap-2 p-3 rounded-lg bg-[#00b84d]/10 border border-[#00b84d]/30 animate-slide-down'>
                    <CheckCircle className='h-4 w-4 text-[#00b84d] flex-shrink-0' />
                    <p className='text-sm text-[#4fd06a]'>{success}</p>
                  </div>
                )}

                <button
                  type='submit'
                  disabled={loading || !!success}
                  className='flex w-full items-center justify-center gap-2 rounded-full bg-[#90ef38] min-h-11 py-2 md:py-[clamp(0.5rem,1.3dvh,0.875rem)] text-base font-bold text-[#102006] transition-colors hover:bg-[#abff58] active:bg-[#7bdf2e] disabled:cursor-wait disabled:opacity-60'
                >
                  {loading
                    ? '注册中...'
                    : success
                      ? '注册成功，正在跳转...'
                      : '立即注册'}
                  <ArrowRight size={18} aria-hidden />
                </button>

                <div className='flex items-center justify-center gap-6 text-center text-xs text-[#ced8d1] md:block md:border-t md:border-white/10 md:pt-5 md:text-sm md:text-[#adbcb3]'>
                  <span className='hidden md:inline'>已有账户？ </span>
                  <Link
                    href={loginHref}
                    className='inline-flex min-h-11 items-center font-semibold text-[#a4f76a] hover:underline md:inline'
                  >
                    立即登录
                  </Link>
                  {guestEnabled && (
                    <Link
                      href='/'
                      className='group flex min-h-11 items-center justify-center gap-1 rounded-lg text-[#ced8d1] font-medium md:mt-3 md:w-full md:gap-2 md:px-6 md:py-2.5 md:text-sm md:text-[#9aa0ab] hover:text-[#00b84d] transition-colors'
                    >
                      <Compass className='w-4 h-4' />
                      <span>
                        游客访问
                        <span className='hidden md:inline'>，随便逛逛</span>
                      </span>
                    </Link>
                  )}
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className='fixed inset-0 bg-[#091410]' />}>
      <RegisterPageClient />
    </Suspense>
  );
}
