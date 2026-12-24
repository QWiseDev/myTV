'use client';
import { type FormEvent, useEffect, useEffectEvent, useState } from 'react';

import {
  type DeploymentView,
  effectivePolicy,
  type Overrides,
  proxyLabels,
  type Routing,
  type SiteLine,
  ttlLabels,
} from '@/lib/deployment';
import { linesChanged, ping } from '@/lib/site-lines';

const groups = {
  lines: '访问线路',
  pool: 'Upstash 缓存池',
  proxies: '独立代理',
};
const times = {
  samples: '采样次数',
  timeout: '超时 (ms)',
  validMinutes: '有效期 (分)',
  fasterMs: '快于当前 (ms)',
  fasterPercent: '快于当前 (%)',
  cooldownMinutes: '冷却 (分)',
};
const cacheNames = {
  image: '图片',
  logo: '台标',
  'detail:': '影视详情',
  'metadata:': '影视资料',
  'search-': '搜索',
  'suggestions:': '搜索建议',
  'guest-home-rows': '访客首页',
  home: '首页推荐',
  'live:channels:': '直播与节目单',
  'source-browser:categories': '分类',
  'source-browser:lists': '分类列表',
};
const grid = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3';
const button =
  'rounded-lg border border-gray-400/40 px-3 py-1.5 hover:bg-emerald-500/10';
const primary =
  'rounded-lg bg-emerald-600 px-4 py-2 text-white hover:bg-emerald-700';
const section = 'space-y-3 rounded-xl border border-gray-400/25 p-4';
const format = (time?: number) =>
  time ? new Date(time).toLocaleString() : '暂无';
async function verify(line: SiteLine) {
  const targetOrigin = new URL(line.url).origin;
  const checkUrl = new URL('/api/line-check', line.url);
  checkUrl.searchParams.set('from', location.origin);
  const ms = await ping(line, 5000);
  const proof = await new Promise<string>((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      frame.remove();
    };
    const receive = (event: MessageEvent) => {
      if (
        event.origin === targetOrigin &&
        event.source === frame.contentWindow &&
        event.data?.verified === line.id &&
        typeof event.data.proof === 'string'
      ) {
        finish();
        resolve(event.data.proof);
      }
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error('反向检测失败，请先登记本站并等待配置同步'));
    }, 7000);
    window.addEventListener('message', receive);
    frame.src = checkUrl.toString();
    document.body.appendChild(frame);
  });
  return { ms, proof };
}
export default function DeploymentPanel() {
  const [view, setView] = useState<DeploymentView>();
  const [message, setMessage] = useState('加载中…');
  const [busy, setBusy] = useState(false);
  const [node, setNode] = useState('');
  const [editing, setEditing] = useState('');
  const [unit, setUnit] = useState(60);
  const [checks, setChecks] = useState<Record<string, string>>({});
  async function request(body?: Record<string, unknown>, note = '配置已保存') {
    setBusy(true);
    setMessage('正在处理…');
    try {
      const response = await fetch(
        '/api/admin/deployment',
        body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...body, version: view?.config.version }),
            }
          : { cache: 'no-store' },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setView(result);
      if (body?.kind === 'lines' || body?.action === 'routing')
        window.dispatchEvent(new Event(linesChanged));
      setMessage(body ? note : '');
      setEditing('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }
  const initialLoad = useEffectEvent(() => request());
  useEffect(() => {
    const timer = setTimeout(() => void initialLoad(), 0);
    return () => clearTimeout(timer);
  }, []);
  if (!view)
    return (
      <div>
        {message}{' '}
        <button className={button} onClick={() => void request()}>
          重新加载
        </button>
      </div>
    );
  const { config, nodes, snapshots, errors, tasks } = view;
  const selected = node ? (config.overrides[node] ?? {}) : config.global;
  const effective = effectivePolicy(
    config,
    node || view.current,
    nodes[node || view.current]?.mode ?? 'full',
  );
  const submit =
    (handler: (form: FormData) => void) =>
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      handler(new FormData(event.currentTarget));
    };
  const nodeOptions = Object.keys(nodes).map((id) => (
    <option key={id} value={id}>
      {id} · {nodes[id].mode}
    </option>
  ));
  const savePolicy = submit((form) => {
    const policy: Overrides = { allow: {}, ttl: {} };
    if (form.get('cache'))
      policy.cache = form.get('cache') as Overrides['cache'];
    if (form.get('concurrency'))
      policy.concurrency = Number(form.get('concurrency'));
    for (const key of Object.keys(
      proxyLabels,
    ) as (keyof typeof proxyLabels)[]) {
      const value = form.get('allow-' + key);
      if (value) policy.allow![key] = value === 'on';
    }
    for (const key of Object.keys(ttlLabels) as (keyof typeof ttlLabels)[]) {
      const value = form.get(key);
      if (value) policy.ttl![key] = Math.round(Number(value) * unit);
    }
    void request({ action: 'policy', node, policy });
  });
  return (
    <fieldset
      disabled={busy}
      className='space-y-5 text-sm text-gray-800 dark:text-gray-200 [&_h3]:text-base [&_h3]:font-semibold [&_input:not([type=checkbox])]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-gray-400/40 [&_input]:bg-transparent [&_input]:p-2 [&_select]:rounded-lg [&_select]:border [&_select]:border-gray-400/40 [&_select]:p-2 dark:[&_select]:bg-gray-800 [&_summary]:cursor-pointer'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <strong>
          本站 {view.current} · 配置 v{config.version}
        </strong>
        <span role='status'>{message}</span>
        <button className={button} onClick={() => void request()}>
          重新加载
        </button>
      </div>
      <div className={grid}>
        {Object.entries(nodes).map(([id, info]) => (
          <button
            className={section + ' text-left hover:border-emerald-500'}
            key={id}
            onClick={() => setNode(id)}
          >
            <strong>
              {id} · {info.mode}
            </strong>
            <div>
              {info.storage} · 最近访问 {format(info.seen)}
            </div>
          </button>
        ))}
      </div>
      {(Object.keys(groups) as (keyof typeof groups)[]).map((kind) => {
        const list = config[kind];
        const item = list.find((entry) => entry.id === editing);
        const line =
          kind === 'lines'
            ? config.lines.find((entry) => entry.id === editing)
            : undefined;
        const proxy =
          kind === 'proxies'
            ? config.proxies.find((entry) => entry.id === editing)
            : undefined;
        return (
          <section key={kind} className={section}>
            <div className='flex justify-between'>
              <h3>{groups[kind]}</h3>
              <button className={button} onClick={() => setEditing(kind)}>
                新增
              </button>
            </div>
            {kind === 'pool' && !config.standby && (
              <p className='text-amber-600'>尚未设置热备</p>
            )}
            {[...list]
              .sort((a, b) => a.priority - b.priority)
              .map((entry) => {
                const id = entry.id;
                const snapshot = snapshots[id];
                const site =
                  kind === 'lines'
                    ? config.lines.find((candidate) => candidate.id === id)
                    : undefined;
                const proxyEntry =
                  kind === 'proxies'
                    ? config.proxies.find((candidate) => candidate.id === id)
                    : undefined;
                const checkKey =
                  site && JSON.stringify([site.id, site.url, site.node]);
                return (
                  <div
                    key={id}
                    className='flex flex-wrap items-center justify-between gap-2 border-t border-gray-400/20 pt-3'
                  >
                    <div className='min-w-0 break-all'>
                      <b>{entry.name}</b> · {entry.priority} ·{' '}
                      {entry.enabled
                        ? '启用'
                        : site && !site.verified
                          ? '待验证'
                          : '停用'}{' '}
                      {id === config.active
                        ? '当前库'
                        : id === config.standby
                          ? '热备'
                          : ''}
                      <p className='text-xs opacity-75'>
                        {entry.url}{' '}
                        {site &&
                          ' · ' +
                            site.node +
                            ' · ' +
                            (site.automatic
                              ? '自动切入'
                              : site.probe
                                ? '参与测速'
                                : '仅手动')}{' '}
                        {proxyEntry?.nodes.join('、')}
                      </p>
                      {checkKey && checks[checkKey] && (
                        <p className='text-xs'>{checks[checkKey]}</p>
                      )}
                      {kind === 'pool' && (
                        <p>
                          {snapshot
                            ? '已校验 ' +
                              snapshot.count +
                              ' 项 · ' +
                              format(snapshot.version)
                            : '等待完整快照'}{' '}
                          {snapshot &&
                            snapshot.version <
                              (snapshots[config.active]?.version ?? 0) &&
                            '版本落后'}
                        </p>
                      )}
                      {errors[id] && (
                        <p className='text-red-500'>{errors[id]}</p>
                      )}
                    </div>
                    <div className='flex flex-wrap gap-2'>
                      {site && checkKey ? (
                        <button
                          className={button}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const { ms, proof } = await verify(site);
                              setChecks((previous) => ({
                                ...previous,
                                [checkKey]: ms + ' ms · ' + format(Date.now()),
                              }));
                              if (site.verified)
                                setMessage(site.name + ' · ' + ms + ' ms');
                              else
                                await request(
                                  { kind, id, action: 'verify', proof },
                                  '已验证并启用 · ' + ms + ' ms',
                                );
                            } catch (error) {
                              const reason =
                                '检测失败 · ' + (error as Error).message;
                              setMessage(reason);
                              setChecks((previous) => ({
                                ...previous,
                                [checkKey]: reason + ' · ' + format(Date.now()),
                              }));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {site.verified ? '测试' : '验证并启用'}
                        </button>
                      ) : (
                        <button
                          className={button}
                          onClick={() =>
                            void request(
                              { kind, id, action: 'test' },
                              '连接正常',
                            )
                          }
                        >
                          测试恢复
                        </button>
                      )}
                      {kind === 'pool' &&
                        config.active !== id &&
                        entry.enabled && (
                          <>
                            <button
                              className={button}
                              onClick={() =>
                                void request({ kind, id, action: 'standby' })
                              }
                            >
                              {config.standby === id ? '取消热备' : '设为热备'}
                            </button>
                            <button
                              className={button}
                              onClick={() =>
                                void request({ kind, id, action: 'activate' })
                              }
                            >
                              切换
                            </button>
                          </>
                        )}
                      <button className={button} onClick={() => setEditing(id)}>
                        编辑
                      </button>
                      <button
                        className={button}
                        onClick={() => {
                          if (confirm('移除 ' + entry.name + '？'))
                            void request({ kind, id, action: 'remove' });
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                );
              })}
            {(editing === kind || item) && (
              <form
                key={editing}
                className={grid}
                onSubmit={submit(
                  (form) =>
                    void request({
                      kind,
                      action: 'save',
                      id: item?.id,
                      name: form.get('name'),
                      url: form.get('url'),
                      priority: Number(form.get('priority')),
                      enabled: form.has('enabled'),
                      node: form.get('node'),
                      nodes: form.getAll('nodes'),
                      automatic: form.has('automatic'),
                      probe: form.has('probe'),
                      token: form.get('token'),
                    }),
                )}
              >
                <label>
                  名称
                  <input name='name' required defaultValue={item?.name} />
                </label>
                <label>
                  HTTPS 地址
                  <input
                    name='url'
                    type='url'
                    required
                    defaultValue={item?.url}
                  />
                </label>
                <label>
                  优先级
                  <input
                    type='number'
                    min={0}
                    name='priority'
                    defaultValue={item?.priority ?? 10}
                  />
                </label>
                {kind === 'lines' ? (
                  <>
                    <label>
                      绑定节点{' '}
                      <select
                        name='node'
                        defaultValue={line?.node ?? view.current}
                      >
                        {nodeOptions}
                      </select>
                    </label>
                    <label>
                      <input
                        type='checkbox'
                        name='probe'
                        defaultChecked={line?.probe ?? true}
                      />{' '}
                      参与测速
                    </label>
                    <label>
                      <input
                        type='checkbox'
                        name='automatic'
                        defaultChecked={line?.automatic ?? true}
                      />{' '}
                      允许自动切入
                    </label>
                  </>
                ) : (
                  <label>
                    Token
                    <input
                      name='token'
                      type='password'
                      autoComplete='new-password'
                      placeholder={item ? '留空保留已有凭证' : ''}
                      required={!item}
                    />
                  </label>
                )}
                {kind === 'proxies' && (
                  <div>
                    分配节点{' '}
                    {Object.keys(nodes).map((id) => (
                      <label key={id}>
                        <input
                          name='nodes'
                          type='checkbox'
                          value={id}
                          defaultChecked={proxy?.nodes.includes(id)}
                        />{' '}
                        {id}{' '}
                      </label>
                    ))}
                  </div>
                )}
                {(kind !== 'lines' || line?.verified) && (
                  <label>
                    <input
                      name='enabled'
                      type='checkbox'
                      defaultChecked={item?.enabled ?? true}
                    />{' '}
                    启用
                  </label>
                )}
                <div className='flex gap-2'>
                  <button className={primary}>保存</button>
                  <button
                    type='button'
                    className={button}
                    onClick={() => setEditing('')}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}
          </section>
        );
      })}
      <details className={section}>
        <summary>浏览器测速与自动切换</summary>
        <form
          key={config.version}
          className={grid}
          onSubmit={submit((form) => {
            const routing: Routing = {
              ...config.routing,
              auto: form.has('auto'),
              strategy: form.get('strategy') as Routing['strategy'],
            };
            for (const key of Object.keys(times) as (keyof typeof times)[])
              routing[key] = Number(form.get(key));
            void request({ action: 'routing', routing });
          })}
        >
          <label>
            <input
              type='checkbox'
              name='auto'
              defaultChecked={config.routing.auto}
            />{' '}
            自动切换
          </label>
          <select name='strategy' defaultValue={config.routing.strategy}>
            <option value='speed'>速度优先</option>
            <option value='docker'>Docker 优先</option>
            <option value='priority'>按优先级</option>
            <option value='backup'>Vercel 仅备用</option>
          </select>
          {Object.entries(times).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type='number'
                required
                name={key}
                defaultValue={config.routing[key as keyof typeof times]}
              />
            </label>
          ))}
          <button className={primary}>保存测速规则</button>
        </form>
      </details>
      <section className={section}>
        <h3>代理权限与缓存策略</h3>
        <select value={node} onChange={(e) => setNode(e.target.value)}>
          <option value=''>全局策略</option>
          {nodeOptions}
        </select>{' '}
        <select value={unit} onChange={(e) => setUnit(Number(e.target.value))}>
          {[1, 60, 3600, 86400].map((seconds, index) => (
            <option key={seconds} value={seconds}>
              {['秒', '分钟', '小时', '天'][index]}
            </option>
          ))}
        </select>
        <form
          className={grid}
          key={node + '-' + unit + '-' + config.version}
          onSubmit={savePolicy}
        >
          {Object.entries(proxyLabels).map(([key, label]) => {
            const field = key as keyof typeof proxyLabels;
            return (
              <label key={key}>
                {label}{' '}
                <select
                  name={'allow-' + key}
                  defaultValue={
                    selected.allow?.[field] === undefined
                      ? ''
                      : selected.allow[field]
                        ? 'on'
                        : 'off'
                  }
                >
                  <option value=''>继承</option>
                  <option value='on'>允许</option>
                  <option value='off'>关闭</option>
                </select>{' '}
                {node && (effective.allow[field] ? '已开启' : '已关闭')}
              </label>
            );
          })}
          <label>
            缓存来源{' '}
            <select name='cache' defaultValue={selected.cache ?? ''}>
              <option value=''>继承</option>
              <option value='env'>环境配置</option>
              <option value='pool'>Upstash 池</option>
              <option value='redis'>本地 Redis</option>
            </select>{' '}
            {node && effective.cache}
          </label>
          <label>
            搜索并发
            <input
              name='concurrency'
              type='number'
              min={1}
              max={32}
              defaultValue={selected.concurrency}
              placeholder={'继承 · ' + effective.concurrency}
            />
          </label>
          <p>时长填 0 关闭，留空继承。切换单位前请先保存。</p>
          {Object.entries(ttlLabels).map(([key, label]) => {
            const field = key as keyof typeof ttlLabels;
            const value = selected.ttl?.[field];
            return (
              <label key={key}>
                {label} ·{' '}
                {value !== undefined
                  ? node
                    ? '节点'
                    : '全局'
                  : node && config.global.ttl?.[field] !== undefined
                    ? '全局'
                    : '默认'}
                <input
                  type='number'
                  step='any'
                  min={0}
                  name={key}
                  defaultValue={value !== undefined ? value / unit : ''}
                  placeholder={String(effective.ttl[field] / unit)}
                />
              </label>
            );
          })}
          <button className={primary}>保存策略</button>
          <button
            type='button'
            className={button}
            onClick={() => void request({ action: 'policy', node, policy: {} })}
          >
            全部恢复继承
          </button>
        </form>
        <form
          className='flex gap-2'
          onSubmit={submit(
            (form) =>
              void request(
                { action: 'clear', prefix: form.get('prefix') },
                '已清理本站普通缓存',
              ),
          )}
        >
          <select name='prefix'>
            {Object.entries(cacheNames).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <button className={button}>清理本站缓存</button>
        </form>
      </section>
      <section className={section}>
        <h3>定时任务</h3>
        <form
          key={config.version}
          className='flex flex-wrap items-end gap-3'
          onSubmit={submit(
            (form) =>
              void request({
                action: 'schedule',
                node: form.get('node'),
                intervalMinutes: Number(form.get('interval')),
              }),
          )}
        >
          <select name='node' defaultValue={config.executor}>
            {Object.keys(nodes)
              .filter((id) => nodes[id].mode === 'full')
              .map((id) => (
                <option key={id}>{id}</option>
              ))}
          </select>
          <label>
            执行周期（分钟）
            <input
              type='number'
              min={1}
              max={10080}
              required
              name='interval'
              defaultValue={config.intervalMinutes}
            />
          </label>
          <button className={primary}>保存调度</button>
          <button
            type='button'
            disabled={config.executor !== view.current}
            className={button}
            onClick={() => void request({ action: 'refresh' }, '刷新完成')}
          >
            立即刷新
          </button>
        </form>
        {Object.entries(tasks).map(([name, status]) => (
          <p key={name}>
            {name} · 上次成功 {format(status.success)} {status.failure}
          </p>
        ))}
      </section>
      <p role='status'>{message}</p>
    </fieldset>
  );
}
