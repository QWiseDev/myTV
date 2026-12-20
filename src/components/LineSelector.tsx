'use client';
import {
  Check,
  ChevronDown,
  RefreshCw,
  Signal,
  SignalZero,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
import { sharesLoginWith } from '@/lib/auth-cookie';
import type { PublicRoutes } from '@/lib/deployment';
import { getEarlyLineProbe } from '@/lib/line-probe-bootstrap';
import { saveProgressBeforeNavigation } from '@/lib/play-navigation';
import { safeJsonParse } from '@/lib/safe-storage';
import {
  destination,
  linesChanged,
  measure,
  ping,
  rankLines,
  type Results,
} from '@/lib/site-lines';

const preference = 'mytv:line';
const lastJump = 'mytv:line-arrival';
const savedResults = 'mytv:latency';
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}
function playing() {
  return (
    /^\/(play|live|shortvideo)(\/|$)/.test(location.pathname) ||
    Array.from(document.querySelectorAll('video')).some(
      (video) => !video.paused,
    )
  );
}
function pauseAutoSwitch(target: string) {
  return (
    playing() ||
    (!!getAuthInfoFromBrowserCookie() && !sharesLoginWith(target)) ||
    /^\/(admin|login|register)(\/|$)/.test(location.pathname) ||
    !!document.querySelector('input[type=password]:focus, [role=dialog]')
  );
}
async function load(fresh = false): Promise<PublicRoutes> {
  const response = await fetch('/api/lines' + (fresh ? '?fresh=1' : ''), {
    cache: 'no-store',
    redirect: 'error',
    priority: 'high',
    signal: AbortSignal.timeout(10000),
  } as RequestInit);
  if (!response.ok) throw new Error('线路加载失败');
  return response.json();
}
export default function LineSelector({ dark = false }: { dark?: boolean }) {
  const [routes, setRoutes] = useState<PublicRoutes>();
  const [results, setResults] = useState<Results>({});
  const [open, setOpen] = useState(false);
  const [fixed, setFixed] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const detached = useRef(false);
  const detachBootstrap = useCallback(() => {
    detached.current = true;
    getEarlyLineProbe()?.abort();
  }, []);
  const invalidate = useCallback(() => {
    generation.current++;
  }, []);
  const landed = useRef(false);
  const currentIndex =
    routes?.lines.findIndex((line) => line.url === location.origin) ?? -1;
  const current = routes?.lines[currentIndex];
  const choose = useCallback(
    async (
      id: string,
      action: 'manual' | 'pinned' | 'auto' | 'smart',
      expected: PublicRoutes,
      run: number,
    ) => {
      const fixed = action === 'manual' || action === 'pinned';
      const automatic = action === 'auto' || action === 'pinned';
      const latest = await load(true);
      if (run !== generation.current) return;
      const index = latest.lines.findIndex((line) => line.id === id);
      const target = latest.lines[index];
      if (
        !target ||
        latest.version !== expected.version ||
        (!fixed && !target.automatic)
      )
        throw new Error('线路配置已更新，请重新测速');
      if (automatic && pauseAutoSwitch(target.url)) return;
      if (target.url !== location.origin)
        await ping(target, latest.routing.timeout);
      if (
        run !== generation.current ||
        (automatic && pauseAutoSwitch(target.url))
      )
        return;
      if (
        target.url !== location.origin &&
        getAuthInfoFromBrowserCookie() &&
        !sharesLoginWith(target.url) &&
        !window.confirm(
          `切换到站点${index + 1}（${new URL(target.url).host}）后可能需要重新登录，继续切换？`,
        )
      )
        return;
      if (action === 'manual') {
        save(preference, target.id);
        setFixed(target.id);
      }
      setOpen(false);
      if (target.url === location.origin) return;
      const href = destination(target, new URL(location.href), fixed);
      saveProgressBeforeNavigation(href);
      landed.current = true;
      location.assign(href);
    },
    [],
  );
  const test = useCallback(
    async (force = false, smart = false) => {
      detachBootstrap();
      const run = ++generation.current;
      const onPlayer = playing();
      setBusy(true);
      setMessage('');
      try {
        const config = await load(force);
        if (generation.current !== run) return;
        setRoutes(config);
        const here = config.lines.find((line) => line.url === location.origin);
        const url = new URL(location.href);
        if (url.searchParams.has('tv_line')) {
          if (here && url.searchParams.get('tv_line') === here.id) {
            landed.current = true;
            save(lastJump, String(Date.now()));
            save(
              preference,
              url.searchParams.get('tv_fixed') === '1' ? here.id : '',
            );
          }
          url.searchParams.delete('tv_line');
          url.searchParams.delete('tv_fixed');
          history.replaceState(history.state, '', url.href);
        }
        const preferred = smart ? '' : read(preference);
        const pinned = config.lines.find((line) => line.id === preferred);
        if (!pinned) save(preference, '');
        setFixed(pinned?.id ?? '');
        const cached = safeJsonParse<{
          version: number;
          values: Results;
        } | null>(read(savedResults), null);
        const values: Results = {};
        const cacheOnly = !force && (onPlayer || playing());
        setResults({});
        await Promise.all(
          config.lines
            .filter((line) => line.probe)
            .map(async (line) => {
              const previous =
                cached?.version === config.version
                  ? cached.values?.[line.id]
                  : undefined;
              const reuse =
                !force &&
                previous &&
                previous.failures < 2 &&
                previous.at <= Date.now() &&
                Date.now() - previous.at < config.routing.validMinutes * 60000;
              if (cacheOnly && !reuse) return;
              values[line.id] = reuse
                ? previous
                : await measure(line, config.routing);
              if (generation.current === run) setResults({ ...values });
            }),
        );
        if (generation.current !== run || cacheOnly) return;
        save(savedResults, JSON.stringify({ version: config.version, values }));
        if (!config.lines.length) return;
        if (
          pinned &&
          values[pinned.id] &&
          (values[pinned.id].ms === null || values[pinned.id].failures >= 2)
        ) {
          setMessage('固定线路不可用，请改选其他线路');
          return;
        }
        if (
          Object.values(values).length &&
          Object.values(values).every((value) => value.ms === null)
        ) {
          setMessage('所有线路检测失败，请重新测速');
          return;
        }
        if (
          !smart &&
          (landed.current ||
            force ||
            (!pinned && !config.routing.auto) ||
            (here && config.lines.length < 2))
        )
          return;
        const cooling =
          Date.now() - Number(read(lastJump)) <
          config.routing.cooldownMinutes * 60000;
        const targets = pinned
          ? [pinned]
          : rankLines(
              config,
              values,
              smart ? undefined : here,
              cooling && !smart,
            );
        if (smart && !targets.length) setMessage('暂无可智能选择的线路');
        for (const target of targets) {
          if (target.url === location.origin) return;
          if (!smart && pauseAutoSwitch(target.url)) continue;
          try {
            await choose(
              target.id,
              pinned ? 'pinned' : smart ? 'smart' : 'auto',
              config,
              run,
            );
            return;
          } catch {
            if (run !== generation.current) return;
            setMessage('目标线路复测失败');
          }
        }
      } catch {
        if (run === generation.current) setMessage('加载线路失败，请重试');
      } finally {
        if (run === generation.current) setBusy(false);
      }
    },
    [choose, detachBootstrap],
  );
  useEffect(() => {
    const probe = getEarlyLineProbe();
    if (!probe && !document.querySelector('script[data-multi-node]')) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const reload = () => void test(true);
    window.addEventListener(linesChanged, reload);
    document.addEventListener('pointerdown', outside);
    if (probe && probe.pathname === location.pathname) {
      detached.current = false;
      const sync = () => {
        if (detached.current) return;
        if (probe.routes) setRoutes(probe.routes);
        setResults({ ...probe.results });
        setFixed(probe.fixed);
        setBusy(probe.busy);
        setMessage(probe.message);
        if (probe.landed) landed.current = true;
      };
      sync();
      const unsubscribe = probe.subscribe(sync);
      return () => {
        unsubscribe();
        invalidate();
        document.removeEventListener('pointerdown', outside);
        window.removeEventListener(linesChanged, reload);
      };
    }
    const timer = setTimeout(() => void test(), 0);
    return () => {
      clearTimeout(timer);
      invalidate();
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener(linesChanged, reload);
    };
  }, [test, invalidate]);
  if (!routes?.lines.length) {
    if (message)
      return (
        <button
          type='button'
          className='text-sm text-amber-600'
          onClick={() => void test(true)}
        >
          {message}
        </button>
      );
    return null;
  }
  const latency = current && results[current.id];
  return (
    <div
      ref={root}
      className='relative'
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <button
        type='button'
        aria-label='访问线路'
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={
          'flex h-9 items-center gap-1.5 rounded-full px-2 text-sm hover:bg-gray-400/15 ' +
          (dark ? 'text-white' : 'text-gray-700 dark:text-gray-200')
        }
      >
        {latency?.ms === null ? (
          <SignalZero size={16} className='text-red-500' />
        ) : (
          <Signal size={16} className='text-emerald-500' />
        )}
        <span className='hidden max-w-24 truncate xl:block'>
          {current ? `站点${currentIndex + 1}` : '访问线路'}
        </span>
        <span className='hidden tabular-nums sm:block'>
          {latency?.ms != null
            ? latency.ms + ' ms'
            : busy
              ? '测速中'
              : latency?.ms === null
                ? '不可用'
                : null}
        </span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <section
          aria-label='切换访问线路'
          className='absolute top-11 right-0 z-50 w-72 max-w-[88vw] rounded-2xl border border-gray-200 bg-white p-3 text-sm text-gray-900 shadow-xl max-sm:fixed max-sm:top-16 max-sm:right-3 dark:border-white/10 dark:bg-[#1d2026] dark:text-white'
        >
          <div className='flex items-center justify-between px-2 py-1.5'>
            <strong>访问线路</strong>
            <button
              type='button'
              disabled={busy}
              className='flex items-center gap-1 text-emerald-600 disabled:opacity-60 dark:text-emerald-400'
              onClick={() => void test(true)}
            >
              <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
              {busy ? '测速中' : '重新测速'}
            </button>
          </div>
          <div className='max-h-[55vh] overflow-y-auto'>
            {routes.lines.map((line, index) => {
              const sample = results[line.id];
              const selected = line.id === current?.id;
              return (
                <button
                  key={line.id}
                  type='button'
                  disabled={busy}
                  className={
                    'my-1 flex w-full items-center gap-2 rounded-xl p-2 text-left hover:bg-gray-400/10 ' +
                    (selected ? 'bg-emerald-500/10' : '')
                  }
                  onClick={() => {
                    detachBootstrap();
                    const run = ++generation.current;
                    setBusy(true);
                    setMessage('正在验证线路…');
                    void choose(line.id, 'manual', routes, run)
                      .then(() => {
                        if (run === generation.current) setMessage('');
                      })
                      .catch(() => {
                        if (run === generation.current)
                          setMessage('目标线路不可用，请重新测速');
                      })
                      .finally(() => {
                        if (run === generation.current) setBusy(false);
                      });
                  }}
                >
                  <span className='min-w-0 flex-1'>
                    <span className='block truncate font-medium'>
                      站点{index + 1}{' '}
                      {selected && (
                        <small className='text-emerald-600 dark:text-emerald-400'>
                          当前
                        </small>
                      )}{' '}
                      {fixed === line.id && <small>已固定</small>}
                    </span>
                    <span className='block truncate text-xs text-gray-500 dark:text-gray-400'>
                      {new URL(line.url).host}
                    </span>
                  </span>
                  <span className='text-right text-xs tabular-nums'>
                    {sample?.ms != null ? (
                      <span className='text-emerald-600 dark:text-emerald-400'>
                        {sample.ms} ms
                      </span>
                    ) : sample ? (
                      <span className='flex items-center gap-1 text-red-500'>
                        <SignalZero size={14} />
                        不可用
                      </span>
                    ) : line.probe ? (
                      busy ? (
                        '检测中'
                      ) : (
                        '未测速'
                      )
                    ) : (
                      '仅手动'
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {message && (
            <p role='status' className='p-2 text-xs text-amber-600'>
              {message}
            </p>
          )}
          <button
            type='button'
            disabled={busy}
            className='flex w-full items-center justify-between border-t border-gray-400/20 px-2 pt-3 pb-1'
            onClick={() => {
              save(preference, '');
              setFixed('');
              void test(true, true);
            }}
          >
            智能选择{!fixed && <Check size={16} className='text-emerald-500' />}
          </button>
        </section>
      )}
    </div>
  );
}
