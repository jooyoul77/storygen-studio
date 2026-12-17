// sian_to_video.py의 `[sian] ...` 로그 줄을 작업 진행률로 해석한다.
const { spawn } = require('node:child_process');

const STAGE_WEIGHTS = { plan: 5, motion: 20, subtitle: 20, video: 10, audio: 20, render: 25 };

function clamp(n) { return Math.max(0, Math.min(100, Math.round(n))); }

function parseRatio(text) {
  const m = String(text).match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  return total > 0 ? done / total : null;
}

/**
 * @param {string} raw 한 줄(개행 포함 가능)
 * @returns {{stage:string, percent:number, message:string, status?:string}|null}
 */
function parseSianLine(raw) {
  if (typeof raw !== 'string') return null;
  const line = raw.trim();
  const marker = '[sian]';
  const at = line.indexOf(marker);
  if (at < 0) return null;
  const message = line.slice(at + marker.length).trim();
  if (!message) return null;

  if (/^완료:/.test(message)) {
    return { stage: 'render', percent: 100, message, status: 'done' };
  }
  if (/컷\s*\d+개\s*·/.test(message)) {
    return { stage: 'plan', percent: 100, message, status: 'running' };
  }
  const motionRatio = parseRatio(message.match(/모션 클립[^0-9]*(\d+\s*\/\s*\d+)/)?.[1] || '');
  if (/모션 클립.*완료/.test(message) && motionRatio !== null) {
    return { stage: 'motion', percent: clamp(motionRatio * 100), message };
  }
  const clipDone = message.match(/^shot_\d+\s+Wan2\.2 클립 완료/);
  if (clipDone) {
    return { stage: 'motion', percent: 50, message };
  }
  if (/^자막\s*\d+장/.test(message)) {
    return { stage: 'subtitle', percent: 100, message };
  }
  if (/^무음 영상/.test(message)) {
    return { stage: 'video', percent: 100, message };
  }
  if (/^오디오 믹스 완료|^음성·효과음 없음/.test(message)) {
    return { stage: 'audio', percent: 100, message };
  }
  return null;
}

/** job이 있으면 진행률 서비스에 반영한다. 없으면 순수 파싱 결과만 돌려준다. */
function applyLine(jobId, raw, progressService) {
  const parsed = parseSianLine(raw);
  if (!parsed || !jobId || !progressService) return parsed;
  try {
    const snapshot = progressService.updateStage(jobId, parsed.stage, {
      status: parsed.status === 'done' ? 'done' : 'running',
      percent: parsed.percent,
      message: parsed.message,
    });
    if (parsed.status === 'done') progressService.finishJob(jobId, { status: 'done' });
    return { ...parsed, job: snapshot };
  } catch {
    return parsed;
  }
}

function createSianJob(progressService, { shots = 0, title = 'sian 조립' } = {}) {
  return progressService.startJob({
    kind: 'sian', title,
    stages: [
      { id: 'plan', label: '계획', weight: STAGE_WEIGHTS.plan },
      { id: 'motion', label: '모션 클립', weight: STAGE_WEIGHTS.motion },
      { id: 'subtitle', label: '자막', weight: STAGE_WEIGHTS.subtitle },
      { id: 'video', label: '무음 영상', weight: STAGE_WEIGHTS.video },
      { id: 'audio', label: '오디오 믹스', weight: STAGE_WEIGHTS.audio },
      { id: 'render', label: '최종 완료', weight: STAGE_WEIGHTS.render },
    ],
    shots: Array.from({ length: shots }, (_, i) => ({ index: i, label: '컷 ' + (i + 1), status: 'pending', percent: 0 })),
  });
}

/**
 * sian_to_video.py를 스폰하고 stdout/stderr 줄을 진행률로 넘긴다.
 * 테스트에서는 spawnFn을 주입할 수 있다.
 */
function runSianRender({ command, args = [], options = {}, jobId, progressService, spawnFn = spawn, onLine } = {}) {
  if (!command) throw new Error('command가 필요합니다');
  const child = spawnFn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let tail = '';
  const handle = chunk => {
    const text = String(chunk);
    tail += text;
    const lines = tail.split(/\r?\n/);
    tail = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      if (jobId && progressService) applyLine(jobId, line, progressService);
      onLine?.(line);
    }
  };
  child.stdout?.on?.('data', handle);
  child.stderr?.on?.('data', handle);
  return new Promise((resolve, reject) => {
    child.on?.('error', reject);
    child.on?.('close', code => {
      if (tail.trim()) handle(tail + '\n');
      if (code === 0) resolve({ ok: true, code });
      else reject(new Error('sian_to_video 종료 코드 ' + code));
    });
  });
}

module.exports = { STAGE_WEIGHTS, parseSianLine, applyLine, createSianJob, runSianRender };
