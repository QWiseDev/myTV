import { randomBytes } from 'node:crypto';

import { deployment, lineProof, nodeId } from '@/lib/deployment.server';
import { markRequestScoped } from '@/lib/request-scope';
import { getRequestOrigin } from '@/lib/url-safety';

// 由目标域名中的浏览器上下文反向读取发起站点，避免把服务器网络当作用户网络。
export async function GET(request: Request) {
  await markRequestScoped();
  const from = new URL(request.url).searchParams.get('from');
  const { lines, version } = await deployment(true);
  const source = lines.find(
    (line) => line.url === from && (line.enabled || !line.verified),
  );
  const target = lines.find(
    (line) => line.url === getRequestOrigin(request) && line.node === nodeId(),
  );
  if (!source || !target) return new Response(null, { status: 403 });
  const nonce = randomBytes(18).toString('base64');
  const proof = lineProof(target, source.url, version);
  const script = `const from=${JSON.stringify(source.url)};
    fetch(from+'/api/ping',{credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)})
      .then(res=>res.ok?res.json():null).then(data=>{
        if(data?.ok && data.nodeId===${JSON.stringify(source.node)})parent.postMessage({verified:${JSON.stringify(target.id)},proof:${JSON.stringify(proof)}},from);
      });`;
  return new Response(
    `<!doctype html><script nonce="${nonce}">${script}</script>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${source.url}; frame-ancestors ${source.url}`,
      },
    },
  );
}
