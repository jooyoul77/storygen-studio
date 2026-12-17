// ComfyUI 실행 중 작업 정리. 취소 시 현재 실행(/interrupt)과 대기 큐(POST /queue {clear:true})를 비운다.
// 로컬 서버가 꺼져 있거나 응답이 없어도 취소 자체는 계속 진행되도록 오류를 삼키고 결과만 남긴다.
const { fetch, Agent } = require('undici');

const localAgent = new Agent();
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

function baseUrl(url) {
  return (url || process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
}

async function post(base, route, body, timeoutMs) {
  const host = new URL(base).hostname;
  const res = await fetch(base + route, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    ...(LOCAL_HOSTS.includes(host) ? { dispatcher: localAgent } : {}),
  });
  return res;
}

/**
 * @returns {Promise<{interrupted:boolean, clearedQueue:boolean, errors:string[], url:string}>}
 */
async function interruptComfy({ url, timeoutMs = 3000 } = {}) {
  const base = baseUrl(url);
  const errors = [];
  let interrupted = false;
  let clearedQueue = false;
  try {
    const res = await post(base, '/interrupt', undefined, timeoutMs);
    interrupted = res.ok;
    if (!res.ok) errors.push('/interrupt ' + res.status);
  } catch (error) {
    errors.push('/interrupt ' + error.message);
  }
  try {
    const res = await post(base, '/queue', { clear: true }, timeoutMs);
    clearedQueue = res.ok;
    if (!res.ok) errors.push('/queue ' + res.status);
  } catch (error) {
    errors.push('/queue ' + error.message);
  }
  return { interrupted, clearedQueue, errors, url: base };
}

module.exports = { interruptComfy, baseUrl };
