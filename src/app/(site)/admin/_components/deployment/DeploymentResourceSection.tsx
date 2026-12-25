'use client';

import type { FormEvent, ReactNode } from 'react';

import type { DeploymentView, SiteLine } from '@/lib/deployment';

import {
  DEPLOYMENT_GROUPS,
  DEPLOYMENT_UI,
  formatDeploymentTime,
} from './deploymentPanelUtils';

type ResourceKind = keyof typeof DEPLOYMENT_GROUPS;

interface DeploymentResourceSectionProps {
  kind: ResourceKind;
  view: DeploymentView;
  editing: string;
  checks: Record<string, string>;
  nodeOptions: ReactNode;
  onSetEditing: (id: string) => void;
  onVerifyLine: (kind: ResourceKind, site: SiteLine, checkKey: string) => void;
  onRequest: (body: Record<string, unknown>, note?: string) => void;
  submit: (
    handler: (form: FormData) => void,
  ) => (event: FormEvent<HTMLFormElement>) => void;
}

export function DeploymentResourceSection({
  kind,
  view,
  editing,
  checks,
  nodeOptions,
  onSetEditing,
  onVerifyLine,
  onRequest,
  submit,
}: DeploymentResourceSectionProps) {
  const { config, nodes, snapshots, errors } = view;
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
    <section className={DEPLOYMENT_UI.section}>
      <div className='flex justify-between'>
        <h3>{DEPLOYMENT_GROUPS[kind]}</h3>
        <button
          className={DEPLOYMENT_UI.button}
          onClick={() => onSetEditing(kind)}
        >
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
                    ` · ${site.node} · ${
                      site.automatic
                        ? '自动切入'
                        : site.probe
                          ? '参与测速'
                          : '仅手动'
                    }`}{' '}
                  {proxyEntry?.nodes.join('、')}
                </p>
                {checkKey && checks[checkKey] && (
                  <p className='text-xs'>{checks[checkKey]}</p>
                )}
                {kind === 'pool' && (
                  <p>
                    {snapshot
                      ? `已校验 ${snapshot.count} 项 · ${formatDeploymentTime(snapshot.version)}`
                      : '等待完整快照'}{' '}
                    {snapshot &&
                      snapshot.version <
                        (snapshots[config.active]?.version ?? 0) &&
                      '版本落后'}
                  </p>
                )}
                {errors[id] && <p className='text-red-500'>{errors[id]}</p>}
              </div>
              <div className='flex flex-wrap gap-2'>
                {site && checkKey ? (
                  <button
                    className={DEPLOYMENT_UI.button}
                    onClick={() => onVerifyLine(kind, site, checkKey)}
                  >
                    {site.verified ? '测试' : '验证并启用'}
                  </button>
                ) : (
                  <button
                    className={DEPLOYMENT_UI.button}
                    onClick={() =>
                      onRequest({ kind, id, action: 'test' }, '连接正常')
                    }
                  >
                    测试恢复
                  </button>
                )}
                {kind === 'pool' && config.active !== id && entry.enabled && (
                  <>
                    <button
                      className={DEPLOYMENT_UI.button}
                      onClick={() => onRequest({ kind, id, action: 'standby' })}
                    >
                      {config.standby === id ? '取消热备' : '设为热备'}
                    </button>
                    <button
                      className={DEPLOYMENT_UI.button}
                      onClick={() =>
                        onRequest({ kind, id, action: 'activate' })
                      }
                    >
                      切换
                    </button>
                  </>
                )}
                <button
                  className={DEPLOYMENT_UI.button}
                  onClick={() => onSetEditing(id)}
                >
                  编辑
                </button>
                <button
                  className={DEPLOYMENT_UI.button}
                  onClick={() => {
                    if (confirm(`移除 ${entry.name}？`)) {
                      onRequest({ kind, id, action: 'remove' });
                    }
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
          className={DEPLOYMENT_UI.grid}
          onSubmit={submit((form) =>
            onRequest({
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
            <input name='url' type='url' required defaultValue={item?.url} />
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
                <select name='node' defaultValue={line?.node ?? view.current}>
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
            <button className={DEPLOYMENT_UI.primary}>保存</button>
            <button
              type='button'
              className={DEPLOYMENT_UI.button}
              onClick={() => onSetEditing('')}
            >
              取消
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
