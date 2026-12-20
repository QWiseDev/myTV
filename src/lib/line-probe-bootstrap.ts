import type { PublicRoutes } from './deployment';
import type { Results } from './site-lines';

export const EARLY_LINE_PROBE_KEY = '__MYTV_LINE_PROBE__' as const;

export interface EarlyLineProbe {
  pathname: string;
  routes?: PublicRoutes;
  results: Results;
  fixed: string;
  landed: boolean;
  busy: boolean;
  message: string;
  redirecting: boolean;
  redirectTarget?: string;
  done: Promise<void>;
  abort: () => void;
  subscribe: (listener: () => void) => () => void;
}

declare global {
  interface Window {
    [EARLY_LINE_PROBE_KEY]?: EarlyLineProbe;
  }
}

export function getEarlyLineProbe(): EarlyLineProbe | undefined {
  if (typeof window === 'undefined') return undefined;
  return window[EARLY_LINE_PROBE_KEY];
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * 生成页面首包立即执行的内联测速引导脚本。
 * 在 React 水合、页面 chunk 和业务数据加载前即以高优先级启动测速与切站判定，
 * 避免慢线路整页加载完毕后再跳转；水合后 LineSelector 直接接管同一份状态与结果。
 */
export function buildLineProbeScript(
  initialRoutes: PublicRoutes | null,
  authDomain?: string,
): string {
  const payload = safeInlineJson({
    routes: initialRoutes,
    authDomain: authDomain ?? '',
  });
  return `(()=>{if(window.${EARLY_LINE_PROBE_KEY})return;
const INIT=${payload};
const PREF='mytv:line',ARRIVAL='mytv:line-arrival',CACHE='mytv:latency';
const SHARED='mytv_session',SIGNED_OUT='mytv_signed_out',AUTH='user_auth',LEGACY='auth';
const MAX_AGE=604800000,SKEW=300000;
const startPathname=location.pathname;
const listeners=new Set();
let aborted=false,switching=false,switched=false,activeSwitch=null;
const state={
  pathname:startPathname,
  routes:INIT.routes||undefined,
  results:{},
  fixed:'',
  landed:false,
  busy:true,
  message:'',
  redirecting:false,
  redirectTarget:undefined,
  done:Promise.resolve(),
  abort(){aborted=true;},
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}
};
window.${EARLY_LINE_PROBE_KEY}=state;
const notify=()=>{listeners.forEach((fn)=>{try{fn();}catch{}});};
const read=(k)=>{try{return localStorage.getItem(k);}catch{return null;}};
const save=(k,v)=>{try{localStorage.setItem(k,v);}catch{}};
const safeJson=(raw)=>{if(!raw)return null;try{return JSON.parse(raw);}catch{return null;}};
const timeoutSignal=(ms)=>{
  if(typeof AbortSignal!=='undefined'&&AbortSignal.timeout)return AbortSignal.timeout(ms);
  if(typeof AbortController==='undefined')return undefined;
  const c=new AbortController();
  setTimeout(()=>c.abort(),ms);
  return c.signal;
};
const cookieDomain=(host,cfg)=>{
  const d=(cfg||'').trim().toLowerCase().replace(/^\\./,'');
  if(!d||!/^(?:[a-z0-9-]+\\.)+[a-z][a-z0-9-]*$/.test(d)||(host!==d&&!host.endsWith('.'+d)))return undefined;
  return d;
};
const parseAuthPayload=(raw)=>{
  if(!raw)return null;
  const list=[];
  if(raw.trim().startsWith('{'))list.push(raw);
  try{
    const once=decodeURIComponent(raw);
    list.push(once);
    if(once.includes('%'))list.push(decodeURIComponent(once));
  }catch{}
  for(const item of list){
    try{const obj=JSON.parse(item);if(obj&&typeof obj==='object')return obj;}catch{}
  }
  return null;
};
const hasAuth=()=>{
  try{
    const map=new Map();
    for(const part of (document.cookie||'').split(';')){
      const idx=part.indexOf('=');
      if(idx<=0)continue;
      const k=part.slice(0,idx).trim(),v=part.slice(idx+1).trim();
      if(v&&!map.has(k))map.set(k,v);
    }
    const raw=map.get(SHARED)||(map.get(SIGNED_OUT)?null:map.get(AUTH)||map.get(LEGACY));
    const info=raw?parseAuthPayload(raw):null;
    if(!info)return false;
    if(info.timestamp!==undefined){
      const ts=info.timestamp,now=Date.now();
      if(typeof ts!=='number'||!Number.isFinite(ts)||ts>now+SKEW||now-ts>MAX_AGE)return false;
    }
    return true;
  }catch{return false;}
};
const sharesLogin=(url)=>{
  if(location.protocol!=='https:')return false;
  const el=document.querySelector('script[data-auth-domain]');
  const cfg=INIT.authDomain||(el&&el.dataset?el.dataset.authDomain:'');
  const d=cookieDomain(location.hostname,cfg);
  if(!d)return false;
  try{
    const target=new URL(url);
    return target.protocol==='https:'&&!!cookieDomain(target.hostname,d)&&(document.cookie||'').split(';').some((p)=>p.trim().startsWith(SHARED+'='));
  }catch{return false;}
};
const playing=()=>/^\\/(play|live|shortvideo)(\\/|$)/.test(location.pathname)||Array.from(document.querySelectorAll('video')).some((v)=>!v.paused);
const pauseAuto=(url)=>playing()||/^\\/(admin|login|register|warning|fruit-machine|slot|source-test)(\\/|$)/.test(location.pathname)||(hasAuth()&&!sharesLogin(url))||!!document.querySelector('input[type=password]:focus,[role=dialog]');
const ping=async(line,timeout)=>{
  const start=performance.now();
  const res=await fetch(line.url+'/api/ping',{credentials:'omit',redirect:'error',cache:'no-store',priority:'high',signal:timeoutSignal(timeout)});
  if(!res.ok||!(res.headers.get('content-type')||'').includes('application/json'))throw new Error('响应异常');
  const data=await res.json();
  if(data.ok!==true||data.nodeId!==line.node)throw new Error('节点不匹配');
  return Math.round(performance.now()-start);
};
const measure=async(line,rules,onAttempt)=>{
  const vals=[];let failures=0,reason='';
  for(let i=0;i<rules.samples;i++){
    if(aborted||switched)break;
    try{vals.push(await ping(line,rules.timeout));failures=0;}
    catch(e){failures++;reason=e&&e.name==='TimeoutError'?'超时':e&&e.message==='节点不匹配'?e.message:'无法连接';}
    if(onAttempt)onAttempt(line.id,{attemptsDone:i+1,successes:vals.length,failures});
  }
  vals.sort((a,b)=>a-b);
  const mid=Math.floor(vals.length/2);
  const ms=vals.length?Math.round((vals[mid]+vals[Math.floor((vals.length-1)/2)])/2):null;
  return{success:vals.length,attempts:rules.samples,ms,failures,at:Date.now(),reason};
};
const rankLines=(routes,results,current,cooling)=>{
  const rules=routes.routing;
  const here=current&&results[current.id];
  const healthy=here&&here.failures<2&&here.success>here.attempts/2;
  if(current&&(!here||(!healthy&&here.failures<2)||(healthy&&cooling)))return[];
  const list=routes.lines.filter((line)=>{
    const r=results[line.id];
    return line.enabled&&line.verified&&line.probe&&line.automatic&&r&&r.ms!=null&&r.success>r.attempts/2;
  });
  const bySpeed=(a,b)=>results[b.id].success-results[a.id].success||results[a.id].ms-results[b.id].ms||a.priority-b.priority;
  list.sort((a,b)=>{
    if(rules.strategy==='priority')return a.priority-b.priority||bySpeed(a,b);
    if(rules.strategy==='backup')return Number(b.mode==='full')-Number(a.mode==='full')||bySpeed(a,b);
    return bySpeed(a,b);
  });
  if(rules.strategy==='docker'&&list.length){
    const best=results[list[0].id];
    const idx=list.findIndex((line)=>line.mode==='full'&&results[line.id].success===best.success&&results[line.id].ms<=best.ms+50);
    if(idx>0)list.unshift(...list.splice(idx,1));
  }
  const index=list.findIndex((line)=>line.id===(current&&current.id));
  const targets=healthy&&index>=0?list.slice(0,index):list.filter((line)=>line.id!==(current&&current.id));
  if(!healthy||rules.strategy==='priority'||rules.strategy==='backup')return targets;
  return targets.filter((line)=>{
    const saving=here.ms-results[line.id].ms;
    return saving>=rules.fasterMs&&saving*100>=here.ms*rules.fasterPercent;
  });
};
const dest=(line,from,manual)=>{
  const target=new URL(line.url);
  const allowed=['/','/play','/search','/history','/source-browser','/douban','/live','/login'];
  if(allowed.includes(from.pathname))target.pathname=from.pathname;
  if(target.pathname!=='/'){
    for(const k of['title','stitle','q']){
      const v=from.searchParams.get(k);
      if(v&&/^[\\p{L}\\p{N} .·_-]{1,120}$/u.test(v))target.searchParams.set(k,v);
    }
    for(const k of['source','id','fid','fsource','episode','index','year','douban_id','stype','group','type','type_id','channel']){
      const v=from.searchParams.get(k);
      if(v&&/^[\\w.-]{1,120}$/.test(v))target.searchParams.set(k,v);
    }
  }
  target.searchParams.set('tv_line',line.id);
  if(manual)target.searchParams.set('tv_fixed','1');
  return target.href;
};
const canBeBeaten=(config,values,progress,here,best)=>{
  const samples=config.routing.samples,strategy=config.routing.strategy,bestSample=values[best.id];
  for(const other of config.lines){
    if(other.id===(here&&here.id)||!other.enabled||!other.verified||!other.probe||!other.automatic||values[other.id])continue;
    const p=progress[other.id]||{attemptsDone:0,successes:0,failures:0};
    const maxS=p.successes+(samples-p.attemptsDone);
    if(maxS<=samples/2)continue;
    if(strategy==='priority'){
      if(other.priority>best.priority)continue;
      if(other.priority===best.priority&&maxS<bestSample.success)continue;
      return true;
    }
    if(strategy==='backup'){
      if(best.mode==='full'&&other.mode!=='full')continue;
      if((best.mode==='full')===(other.mode==='full')&&maxS<bestSample.success)continue;
      return true;
    }
    if(maxS<bestSample.success)continue;
    return true;
  }
  return false;
};
const run=async()=>{
  const onPlayer=playing();
  try{
    let config=INIT.routes;
    if(!config){
      const res=await fetch('/api/lines',{cache:'no-store',redirect:'error',priority:'high',signal:timeoutSignal(10000)});
      if(!res.ok)throw new Error('线路加载失败');
      config=await res.json();
    }
    if(aborted)return;
    state.routes=config;
    const here=config.lines.find((line)=>line.url===location.origin);
    const url=new URL(location.href);
    if(url.searchParams.has('tv_line')){
      if(here&&url.searchParams.get('tv_line')===here.id){
        state.landed=true;
        save(ARRIVAL,String(Date.now()));
        save(PREF,url.searchParams.get('tv_fixed')==='1'?here.id:'');
      }
      url.searchParams.delete('tv_line');
      url.searchParams.delete('tv_fixed');
      history.replaceState(history.state,'',url.href);
    }
    const pref=read(PREF);
    const pinned=config.lines.find((line)=>line.id===pref);
    if(!pinned)save(PREF,'');
    state.fixed=pinned?pinned.id:'';
    notify();
    if(!config.lines.length)return;
    const cached=safeJson(read(CACHE));
    const values={};
    const progress={};
    const failedTargets=new Set();
    const cacheOnly=onPlayer||playing();
    const cooling=Date.now()-Number(read(ARRIVAL))<config.routing.cooldownMinutes*60000;
    const autoEligible=!state.landed&&(!!pinned||config.routing.auto)&&!(here&&config.lines.length<2);
    const attemptSwitch=async(target,isPinned)=>{
      if(aborted||switched||switching||location.pathname!==startPathname)return false;
      if(target.url===location.origin)return true;
      if(pauseAuto(target.url)||failedTargets.has(target.id))return false;
      switching=true;
      const task=(async()=>{
        try{
          await ping(target,config.routing.timeout);
          if(aborted||switched||location.pathname!==startPathname||pauseAuto(target.url))return false;
          save(CACHE,JSON.stringify({version:config.version,values}));
          const href=dest(target,new URL(location.href),isPinned);
          switched=true;
          state.landed=true;
          state.redirecting=true;
          state.redirectTarget=href;
          notify();
          location.replace(href);
          return true;
        }catch{
          failedTargets.add(target.id);
          return false;
        }finally{
          switching=false;
          if(activeSwitch===task)activeSwitch=null;
        }
      })();
      activeSwitch=task;
      return task;
    };
    const checkEarly=()=>{
      if(aborted||switched||switching||cacheOnly||!autoEligible)return;
      if(pinned){
        const pv=values[pinned.id];
        if(pinned.probe&&!pv)return;
        if(pv&&(pv.ms===null||pv.failures>=2))return;
        void attemptSwitch(pinned,true);
        return;
      }
      const eff={...values};
      if(here&&here.probe&&!eff[here.id]){
        const hp=progress[here.id];
        const samples=config.routing.samples;
        if(!hp||hp.failures<2||hp.successes+(samples-hp.attemptsDone)>samples/2)return;
        eff[here.id]={success:hp.successes,attempts:samples,ms:null,failures:hp.failures,at:Date.now()};
      }
      const targets=rankLines(config,eff,here,cooling).filter((t)=>!failedTargets.has(t.id));
      if(!targets.length)return;
      const best=targets[0];
      if(best.url===location.origin||pauseAuto(best.url))return;
      if(!canBeBeaten(config,eff,progress,here,best))void attemptSwitch(best,false);
    };
    const probeLines=config.lines.filter((line)=>line.probe);
    const pending=[];
    for(const line of probeLines){
      const prev=cached&&cached.version===config.version&&cached.values?cached.values[line.id]:undefined;
      const reuse=prev&&prev.failures<2&&prev.at<=Date.now()&&Date.now()-prev.at<config.routing.validMinutes*60000;
      if(reuse){
        values[line.id]=prev;
        progress[line.id]={attemptsDone:prev.attempts,successes:prev.success,failures:prev.failures};
      }else if(!cacheOnly){
        pending.push(line);
      }
    }
    if(Object.keys(values).length){
      state.results={...values};
      notify();
    }
    checkEarly();
    if(pending.length){
      await Promise.all(pending.map(async(line)=>{
        const sample=await measure(line,config.routing,(id,p)=>{
          progress[id]=p;
          checkEarly();
        });
        if(aborted||switched)return;
        values[line.id]=sample;
        state.results={...values};
        notify();
        checkEarly();
      }));
    }
    if(activeSwitch)await activeSwitch;
    if(aborted||switched||cacheOnly)return;
    save(CACHE,JSON.stringify({version:config.version,values}));
    if(pinned&&values[pinned.id]&&(values[pinned.id].ms===null||values[pinned.id].failures>=2)){
      state.message='固定线路不可用，请改选其他线路';
      notify();
      return;
    }
    if(Object.values(values).length&&Object.values(values).every((v)=>v.ms===null)){
      state.message='所有线路检测失败，请重新测速';
      notify();
      return;
    }
    if(!autoEligible)return;
    const targets=pinned?[pinned]:rankLines(config,values,here,cooling);
    for(const target of targets){
      if(aborted||switched)return;
      if(target.url===location.origin)return;
      if(pauseAuto(target.url)||failedTargets.has(target.id))continue;
      if(await attemptSwitch(target,!!pinned))return;
      if(!aborted&&!switched){
        state.message='目标线路复测失败';
        notify();
      }
    }
    if(!aborted&&!switched&&failedTargets.size&&!state.message){
      state.message='目标线路复测失败';
      notify();
    }
  }catch{
    if(!aborted&&!switched){
      state.message='加载线路失败，请重试';
      notify();
    }
  }finally{
    if(!aborted&&!switched){
      state.busy=false;
      notify();
    }
  }
};
state.done=run();
})();`;
}
