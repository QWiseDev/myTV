'use client';

import type { FormEvent } from 'react';

import type { DeploymentView } from '@/lib/deployment';

import {
  buildRoutingConfig,
  DEPLOYMENT_UI,
  ROUTING_TIME_LABELS,
} from './deploymentPanelUtils';

interface DeploymentRoutingSectionProps {
  config: DeploymentView['config'];
  onRequest: (body: Record<string, unknown>, note?: string) => void;
  submit: (
    handler: (form: FormData) => void,
  ) => (event: FormEvent<HTMLFormElement>) => void;
}

export function DeploymentRoutingSection({
  config,
  onRequest,
  submit,
}: DeploymentRoutingSectionProps) {
  return (
    <details className={DEPLOYMENT_UI.section}>
      <summary>浏览器测速与自动切换</summary>
      <form
        key={config.version}
        className={DEPLOYMENT_UI.grid}
        onSubmit={submit((form) => {
          const routing = buildRoutingConfig(config.routing, form);
          onRequest({ action: 'routing', routing });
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
        {Object.entries(ROUTING_TIME_LABELS).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type='number'
              required
              name={key}
              defaultValue={
                config.routing[key as keyof typeof ROUTING_TIME_LABELS]
              }
            />
          </label>
        ))}
        <button className={DEPLOYMENT_UI.primary}>保存测速规则</button>
      </form>
    </details>
  );
}
