// 무료 텍스트 API 체인(Groq → NVIDIA → K-EXAONE)을 Python subprocess로 호출한다.
// stdout은 JSON 한 덩어리, 로그는 stderr. 키는 Python 환경변수에서만 읽는다.
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = Math.max(30000, Number(process.env.FREE_LLM_TIMEOUT_MS) || 45000);

function resolvePython() {
  if (process.env.FREE_LLM_PYTHON?.trim()) return process.env.FREE_LLM_PYTHON.trim();
  return process.platform === 'win32' ? 'python' : 'python3';
}

function resolveScript() {
  return process.env.FREE_LLM_SCRIPT?.trim() || path.join(__dirname, '../../../scripts/free_llm_chain.py');
}

function hasAnyKey(env = process.env) {
  return Boolean(env.GROQ_API_KEY?.trim() || env.NVIDIA_API_KEY?.trim() || env.EXAONE_API_KEY?.trim());
}

function defaultRunner({ python, script, input, timeoutMs }) {
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let child;
    try {
      child = spawn(python, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      return resolve({ stdout: '', stderr: String(error.message), code: null, timedOut: false, error: error.message });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, timeoutMs);
    const finish = extra => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, ...extra });
    };
    child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.on('error', error => finish({ code: null, error: error.message }));
    child.on('close', code => finish({ code }));
    child.stdin.on('error', () => { /* child may exit before reading stdin */ });
    child.stdin.end(input, 'utf8');
  });
}

/**
 * @returns {Promise<{parsed: object, text: string, provider: string, model: string,
 *   schemaVersion: string, prompt: string, attempts: object[], errors: string[], stderr: string}>}
 */
async function generateStructured({
  prompt, schema, schemaVersion = '1', timeoutMs, providers, run = defaultRunner, python, script,
}) {
  const effectiveTimeout = Math.max(30000, Math.min(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 240000));
  const payload = JSON.stringify({
    prompt, schema, schemaVersion,
    timeoutS: Math.round(effectiveTimeout / 1000),
    ...(providers ? { providers } : {}),
  });
  let outcome;
  try {
    outcome = await run({
      python: python || resolvePython(),
      script: script || resolveScript(),
      input: payload,
      timeoutMs: effectiveTimeout,
    });
  } catch (error) {
    throw new Error('무료 텍스트 체인 실행 실패: ' + error.message);
  }
  if (outcome?.timedOut) {
    throw new Error('무료 텍스트 체인 타임아웃 (' + Math.round(effectiveTimeout / 1000) + '초)');
  }
  const raw = String(outcome?.stdout || '').trim();
  if (!raw) {
    const detail = String(outcome?.stderr || outcome?.error || '').split('\n').filter(Boolean).slice(-3).join(' | ');
    throw new Error('무료 텍스트 체인이 빈 출력을 반환했습니다' + (detail ? ': ' + detail : ''));
  }
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('무료 텍스트 체인 출력이 JSON이 아닙니다');
  }
  if (!json || json.ok !== true) {
    const errors = Array.isArray(json?.errors) ? json.errors : [];
    const skipped = Array.isArray(json?.attempts) && json.attempts.every(a => a.skipped) ? ' (API 키 없음)' : '';
    throw new Error('무료 텍스트 체인 실패' + skipped + (errors.length ? ': ' + errors.join('; ') : ''));
  }
  if (!json.parsed || typeof json.parsed !== 'object') {
    throw new Error('무료 텍스트 체인 응답에 parsed JSON이 없습니다');
  }
  return {
    parsed: json.parsed, text: String(json.text || ''),
    provider: String(json.provider || ''), model: String(json.model || ''),
    schemaVersion: String(json.schemaVersion || schemaVersion),
    prompt: String(json.prompt || prompt),
    attempts: Array.isArray(json.attempts) ? json.attempts : [],
    errors: Array.isArray(json.errors) ? json.errors : [],
    stderr: String(outcome?.stderr || ''),
  };
}

module.exports = {
  generateStructured, resolvePython, resolveScript, defaultRunner, hasAnyKey, DEFAULT_TIMEOUT_MS,
};
