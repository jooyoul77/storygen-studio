// 진행 중 작업(오토파일럿·굽기)의 취소 토큰과 정리 훅을 진행률 job id로 관리한다.
// 토큰은 AbortSignal을 제공하고, 취소 시 등록된 훅(ComfyUI interrupt, 서브프로세스 종료)을 기다린 뒤
// 호출 쪽이 진행률 상태를 canceled로 마무리한다. 훅 오류는 취소 자체를 막지 않는다.
const tokens = new Map();

function create(jobId) {
  if (!jobId) throw new Error('취소 토큰에는 작업 id가 필요합니다');
  const controller = new AbortController();
  const hooks = new Set();
  const token = {
    jobId,
    signal: controller.signal,
    get canceled() { return controller.signal.aborted; },
    onCancel(hook) {
      if (typeof hook !== 'function') return () => {};
      if (controller.signal.aborted) {
        Promise.resolve().then(hook).catch(() => {});
        return () => {};
      }
      hooks.add(hook);
      return () => hooks.delete(hook);
    },
  };
  tokens.set(jobId, { token, controller, hooks, results: null });
  return token;
}

/**
 * 작업을 취소한다. 이미 취소된 작업이면 다시 abort하지 않고 결과만 돌려준다.
 * @returns {Promise<{canceled:boolean, known:boolean, results:object[]|null}>}
 */
async function cancel(jobId, { reason = '사용자가 중지했습니다' } = {}) {
  const entry = tokens.get(jobId);
  if (!entry) return { canceled: false, known: false, results: null };
  if (entry.controller.signal.aborted) return { canceled: true, known: true, results: entry.results };
  entry.controller.abort(new Error(reason));
  const hooks = [...entry.hooks];
  entry.hooks.clear();
  const settled = await Promise.allSettled(hooks.map(hook => Promise.resolve().then(hook)));
  entry.results = settled.map(item => ({
    ok: item.status === 'fulfilled',
    error: item.status === 'rejected' ? (item.reason?.message || String(item.reason)) : null,
  }));
  return { canceled: true, known: true, results: entry.results };
}

function get(jobId) {
  return tokens.get(jobId)?.token || null;
}

function has(jobId) {
  return tokens.has(jobId);
}

function isCanceled(jobId) {
  return Boolean(tokens.get(jobId)?.controller.signal.aborted);
}

function release(jobId) {
  tokens.delete(jobId);
}

function reset() {
  tokens.clear();
}

module.exports = { create, cancel, get, has, isCanceled, release, reset };
