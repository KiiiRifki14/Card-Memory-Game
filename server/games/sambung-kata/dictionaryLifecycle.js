// Bounded dependency recovery. A staging workspace is published only after the
// loader succeeds; callers never see a half-built catalogue.
export function classifyDictionaryError(error) {
  if (error?.code === 'DICTIONARY_BOOTSTRAP_DISABLED') return 'disabled';
  if (error?.code === 'DICTIONARY_CAPACITY') return 'capacity';
  if (error?.code === 'DICTIONARY_DEADLINE') return 'deadline';
  const status = Number(error?.status || error?.statusCode);
  if (status === 402) return 'quota';
  if ([401,403].includes(status) || ['28P01','28000'].includes(error?.code)) return 'auth';
  if (status === 429) return 'rate_limit';
  if (['57014','ETIMEDOUT'].includes(error?.code) || /timeout/i.test(error?.message || '')) return 'timeout';
  if (error?.code?.startsWith?.('42') || error?.code?.startsWith?.('22')) return 'schema';
  return 'dependency';
}

export function createDictionaryLifecycle({ load, publish, probe = null,
  schedule = (fn, ms) => setTimeout(fn, ms), cancel = timer => clearTimeout(timer),
  log = info => console.info('Dictionary lifecycle:', info), random = Math.random
}) {
  const state = { status:'loading', attempts:0, errorClass:null, nextRetryAt:null };
  let pending = null, probing = null, timer = null, stopped = false;
  const controller = new AbortController();
  function planRetry(error) {
    state.status = 'unavailable'; state.errorClass = classifyDictionaryError(error);
    state.nextRetryAt = null;
    if (!['quota','auth','schema','capacity','deadline','disabled'].includes(state.errorClass)) {
      const needsProbe = state.attempts >= 3;
      if (!needsProbe || probe) {
        const delay = (needsProbe ? 900_000 : [60_000,120_000][Math.min(state.attempts-1,1)]) + Math.floor(random()*10_000);
        state.nextRetryAt = new Date(Date.now()+delay).toISOString();
        timer = schedule(() => { timer = null; return needsProbe ? checkProbe() : start(); },delay);
        timer?.unref?.();
      }
    }
    log({ ...state });
  }
  function checkProbe() {
    if (stopped) return Promise.resolve();
    if (probing) return probing;
    probing = Promise.resolve().then(()=>probe(controller.signal)).then(()=>{
      probing = null;
      return start();
    }).catch(error=>{ if (!stopped) planRetry(error); }).finally(()=>{ probing=null; });
    return probing;
  }
  function start() {
    if (stopped || state.status === 'ready') return Promise.resolve();
    if (pending) return pending;
    if (probing) return probing;
    if (timer) { cancel(timer); timer = null; }
    state.status = 'loading'; state.attempts++; state.nextRetryAt = null;
    pending = Promise.resolve().then(() => load(controller.signal)).then(async value => {
      if (stopped) { await value?.closeDurable?.(); return; }
      await publish(value);
      state.status = 'ready'; state.errorClass = null;
      log({ ...state });
    }).catch(error => {
      if (stopped) return;
      planRetry(error);
    }).finally(() => { pending = null; });
    return pending;
  }
  return { state, start, async stop() { stopped = true; controller.abort(); if (timer) cancel(timer); await Promise.all([pending,probing]); } };
}
