'use client';

import type { FormEvent, ReactNode } from 'react';

import {
  type DeploymentView,
  type Overrides,
  proxyLabels,
  ttlLabels,
} from '@/lib/deployment';

import {
  buildPolicyOverrides,
  CACHE_PREFIX_NAMES,
  DEPLOYMENT_UI,
} from './deploymentPanelUtils';

interface DeploymentPolicySectionProps {
  config: DeploymentView['config'];
  node: string;
  unit: number;
  selected: Overrides;
  effective: {
    allow: Record<keyof typeof proxyLabels, boolean>;
    cache: string;
    concurrency: number;
    ttl: Record<keyof typeof ttlLabels, number>;
  };
  nodeOptions: ReactNode;
  onNodeChange: (node: string) => void;
  onUnitChange: (unit: number) => void;
  onRequest: (body: Record<string, unknown>, note?: string) => void;
  submit: (
    handler: (form: FormData) => void,
  ) => (event: FormEvent<HTMLFormElement>) => void;
}

export function DeploymentPolicySection({
  config,
  node,
  unit,
  selected,
  effective,
  nodeOptions,
  onNodeChange,
  onUnitChange,
  onRequest,
  submit,
}: DeploymentPolicySectionProps) {
  return (
    <section className={DEPLOYMENT_UI.section}>
      <h3>代理权限与缓存策略</h3>
      <select value={node} onChange={(e) => onNodeChange(e.target.value)}>
        <option value=''>全局策略</option>
        {nodeOptions}
      </select>{' '}
      <select
        value={unit}
        onChange={(e) => onUnitChange(Number(e.target.value))}
      >
        {[1, 60, 3600, 86400].map((seconds, index) => (
          <option key={seconds} value={seconds}>
            {['秒', '分钟', '小时', '天'][index]}
          </option>
        ))}
      </select>
      <form
        className={DEPLOYMENT_UI.grid}
        key={`${node}-${unit}-${config.version}`}
        onSubmit={submit((form) => {
          const policy = buildPolicyOverrides(form, unit);
          onRequest({ action: 'policy', node, policy });
        })}
      >
        {Object.entries(proxyLabels).map(([key, label]) => {
          const field = key as keyof typeof proxyLabels;
          return (
            <label key={key}>
              {label}{' '}
              <select
                name={`allow-${key}`}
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
            placeholder={`继承 · ${effective.concurrency}`}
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
        <button className={DEPLOYMENT_UI.primary}>保存策略</button>
        <button
          type='button'
          className={DEPLOYMENT_UI.button}
          onClick={() => onRequest({ action: 'policy', node, policy: {} })}
        >
          全部恢复继承
        </button>
      </form>
      <form
        className='flex gap-2'
        onSubmit={submit((form) =>
          onRequest(
            { action: 'clear', prefix: form.get('prefix') },
            '已清理本站普通缓存',
          ),
        )}
      >
        <select name='prefix'>
          {Object.entries(CACHE_PREFIX_NAMES).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <button className={DEPLOYMENT_UI.button}>清理本站缓存</button>
      </form>
    </section>
  );
}
