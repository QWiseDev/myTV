'use client';

import {
  type FormEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';

import {
  type DeploymentView,
  effectivePolicy,
  type SiteLine,
} from '@/lib/deployment';
import { linesChanged } from '@/lib/site-lines';

import {
  DEPLOYMENT_GROUPS,
  DEPLOYMENT_UI,
  formatDeploymentTime,
  verifySiteLine,
} from './deployment/deploymentPanelUtils';
import { DeploymentPolicySection } from './deployment/DeploymentPolicySection';
import { DeploymentResourceSection } from './deployment/DeploymentResourceSection';
import { DeploymentRoutingSection } from './deployment/DeploymentRoutingSection';
import { DeploymentScheduleSection } from './deployment/DeploymentScheduleSection';

export default function DeploymentPanel() {
  const [view, setView] = useState<DeploymentView>();
  const [message, setMessage] = useState('加载中…');
  const [busy, setBusy] = useState(false);
  const [node, setNode] = useState('');
  const [editing, setEditing] = useState('');
  const [unit, setUnit] = useState(60);
  const [checks, setChecks] = useState<Record<string, string>>({});

  const isMountedRef = useRef(true);
  const verifyAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      verifyAbortRef.current?.abort();
      verifyAbortRef.current = null;
    };
  }, []);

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
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.error || `操作失败: ${response.status}`);
      }
      if (!result) {
        throw new Error('响应格式无效');
      }
      if (!isMountedRef.current) return;
      setView(result);
      if (body?.kind === 'lines' || body?.action === 'routing') {
        window.dispatchEvent(new Event(linesChanged));
      }
      setMessage(body ? note : '');
      setEditing('');
    } catch (error) {
      if (!isMountedRef.current) return;
      setMessage(error instanceof Error ? error.message : '操作失败');
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }

  const initialLoad = useEffectEvent(() => request());
  useEffect(() => {
    const timer = setTimeout(() => void initialLoad(), 0);
    return () => clearTimeout(timer);
  }, []);

  const handleVerifyLine = async (
    kind: keyof typeof DEPLOYMENT_GROUPS,
    site: SiteLine,
    checkKey: string,
  ) => {
    verifyAbortRef.current?.abort();
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    setBusy(true);
    try {
      const { ms, proof } = await verifySiteLine(site, controller.signal);
      if (!isMountedRef.current || controller.signal.aborted) return;
      setChecks((previous) => ({
        ...previous,
        [checkKey]: `${ms} ms · ${formatDeploymentTime(Date.now())}`,
      }));
      if (site.verified) {
        setMessage(`${site.name} · ${ms} ms`);
      } else {
        await request(
          { kind, id: site.id, action: 'verify', proof },
          `已验证并启用 · ${ms} ms`,
        );
      }
    } catch (error) {
      if (
        controller.signal.aborted ||
        !isMountedRef.current ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        return;
      }
      const reason = `检测失败 · ${(error as Error).message}`;
      setMessage(reason);
      setChecks((previous) => ({
        ...previous,
        [checkKey]: `${reason} · ${formatDeploymentTime(Date.now())}`,
      }));
    } finally {
      if (verifyAbortRef.current === controller) {
        verifyAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  if (!view) {
    return (
      <div>
        {message}{' '}
        <button className={DEPLOYMENT_UI.button} onClick={() => void request()}>
          重新加载
        </button>
      </div>
    );
  }

  const { config, nodes } = view;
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
        <button className={DEPLOYMENT_UI.button} onClick={() => void request()}>
          重新加载
        </button>
      </div>

      <div className={DEPLOYMENT_UI.grid}>
        {Object.entries(nodes).map(([id, info]) => (
          <button
            className={`${DEPLOYMENT_UI.section} text-left hover:border-emerald-500`}
            key={id}
            onClick={() => setNode(id)}
          >
            <strong>
              {id} · {info.mode}
            </strong>
            <div>
              {info.storage} · 最近访问 {formatDeploymentTime(info.seen)}
            </div>
          </button>
        ))}
      </div>

      {(
        Object.keys(DEPLOYMENT_GROUPS) as (keyof typeof DEPLOYMENT_GROUPS)[]
      ).map((kind) => (
        <DeploymentResourceSection
          key={kind}
          kind={kind}
          view={view}
          editing={editing}
          checks={checks}
          nodeOptions={nodeOptions}
          onSetEditing={setEditing}
          onVerifyLine={(k, site, checkKey) =>
            void handleVerifyLine(k, site, checkKey)
          }
          onRequest={(body, note) => void request(body, note)}
          submit={submit}
        />
      ))}

      <DeploymentRoutingSection
        config={config}
        onRequest={(body, note) => void request(body, note)}
        submit={submit}
      />

      <DeploymentPolicySection
        config={config}
        node={node}
        unit={unit}
        selected={selected}
        effective={effective}
        nodeOptions={nodeOptions}
        onNodeChange={setNode}
        onUnitChange={setUnit}
        onRequest={(body, note) => void request(body, note)}
        submit={submit}
      />

      <DeploymentScheduleSection
        view={view}
        onRequest={(body, note) => void request(body, note)}
        submit={submit}
      />

      <p role='status'>{message}</p>
    </fieldset>
  );
}
