'use client';

import type { FormEvent } from 'react';

import type { DeploymentView } from '@/lib/deployment';

import { DEPLOYMENT_UI, formatDeploymentTime } from './deploymentPanelUtils';

interface DeploymentScheduleSectionProps {
  view: DeploymentView;
  onRequest: (body: Record<string, unknown>, note?: string) => void;
  submit: (
    handler: (form: FormData) => void,
  ) => (event: FormEvent<HTMLFormElement>) => void;
}

export function DeploymentScheduleSection({
  view,
  onRequest,
  submit,
}: DeploymentScheduleSectionProps) {
  const { config, nodes, tasks } = view;
  return (
    <section className={DEPLOYMENT_UI.section}>
      <h3>定时任务</h3>
      <form
        key={config.version}
        className='flex flex-wrap items-end gap-3'
        onSubmit={submit((form) =>
          onRequest({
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
        <button className={DEPLOYMENT_UI.primary}>保存调度</button>
        <button
          type='button'
          disabled={config.executor !== view.current}
          className={DEPLOYMENT_UI.button}
          onClick={() => onRequest({ action: 'refresh' }, '刷新完成')}
        >
          立即刷新
        </button>
      </form>
      {Object.entries(tasks).map(([name, status]) => (
        <p key={name}>
          {name} · 上次成功 {formatDeploymentTime(status.success)}{' '}
          {status.failure}
        </p>
      ))}
    </section>
  );
}
