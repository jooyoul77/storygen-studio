// 원클릭 완제품 굽기: 스킬 레지스트리로 렌더러를 고른 뒤
//   입력 내보내기(스킬 prepare) → 렌더 프로세스 실행(스킬 command) → 진행률(kind: 'bake')
//   → 결과물 판정(스킬 collect) → 최종 MP4를 data/videos/와 프로젝트 결과물(videos)에 등록.
// Phase 4: 렌더러가 남긴 정상 MP4를 게이트 경고 때문에 버리지 않는다(스킬이 판정).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

const progress = require('./progress');
const cancellation = require('./cancellation');
const galleryStore = require('./galleryStore');
const registry = require('./bakeSkills');
const { videoDir, publicUrl } = require('./assets');
const { storeAudio } = require('./media');

const LOG_LIMIT = 40;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const runs = new Map();
const active = new Map();

// 렌더 로그 이정표 → 렌더 단계 퍼센트(근사치). 정확한 프레임 진행은 렌더러 쪽 몫이다.
const MILESTONES = [
  { test: /컷\s*\d+개/, percent: 8 },
  { test: /자막|오버레이/, percent: 35 },
  { test: /모션 클립/, percent: 55 },
  { test: /오디오 믹스|음성·효과음/, percent: 78 },
  { test: /최종 mux|완료:/, percent: 94 },
];

function finishIfRunning(progressService, jobId, options) {
  try {
    if (typeof progressService.getJob === 'function' && progressService.getJob(jobId)?.status !== 'running') return;
  } catch { /* missing job is fine */ }
  try { progressService.finishJob(jobId, options); } catch { /* job may be trimmed */ }
}

/** 기본(카툰) 렌더러 확인. 스킬별 점검은 각 스킬의 check()가 담당한다. */
function checkShortMaker(dir = process.env.SHORT_MAKER_DIR) {
  return registry.cartoon.check({ shortMakerDir: dir });
}

function nextRenderPercent(line, current) {
  let percent = Math.min(94, current + 3);
  for (const milestone of MILESTONES) {
    if (milestone.test.test(line)) percent = Math.max(percent, milestone.percent);
  }
  return Math.min(94, percent);
}

function readLines(stream, onLine) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      if (line.trim()) onLine(line);
    }
  });
  stream.on('end', () => { if (buffer.trim()) onLine(buffer.trim()); });
}

function isAlive(child) {
  return Boolean(child) && child.exitCode === null && !child.signalCode;
}

/** 취소 시 서브프로세스를 끝낸다(win32는 taskkill /T /F, 그 외 SIGTERM → 5초 뒤 SIGKILL). */
function stopProcess(child, deps = {}) {
  if (!isAlive(child)) return Promise.resolve({ killed: false, alreadyExited: true });
  const exited = new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 3000);
    child.once('close', () => { clearTimeout(timer); resolve(true); });
  });
  try {
    if (process.platform === 'win32') {
      (deps.spawn || spawn)('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGTERM');
      const hard = setTimeout(() => { if (isAlive(child)) child.kill('SIGKILL'); }, 5000);
      hard.unref?.();
    }
  } catch { /* already gone */ }
  return exited.then(done => ({ killed: done }));
}

function tailOf(log) {
  const line = Array.isArray(log) && log.length ? log[log.length - 1] : '';
  return typeof line === 'string' ? line.trim() : '';
}

function beginBake(story, options = {}, deps = {}) {
  if (!story || !Array.isArray(story.storyboard) || !story.storyboard.length) {
    throw new Error('프로젝트 storyboard가 필요합니다');
  }
  const progressService = deps.progressService || progress;
  const cancellationService = deps.cancellation || cancellation;
  const template = options.template || story.template || 'cartoon';
  const resolveSkill = deps.resolveSkill || registry.resolveSkill;
  const skill = resolveSkill({ template, skillId: options.skill || options.skillId });
  const shortMakerDir = options.shortMakerDir || deps.shortMakerDir || process.env.SHORT_MAKER_DIR;
  // 시작 전 점검: 여기서 던지는 오류는 컨트롤러가 400으로 돌려준다.
  const checked = skill.check({ shortMakerDir, deps, options }) || {};

  const job = progressService.startJob({
    kind: 'bake',
    title: '완제품 굽기',
    stages: skill.stages.map(stage => ({ ...stage })),
    shots: story.storyboard.map((_shot, index) => ({ index, label: '컷 ' + (index + 1), status: 'pending', percent: 0 })),
  });
  const run = {
    projectId: story.id || null,
    jobId: job.id,
    skill: skill.id,
    skillLabel: skill.label,
    template,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    outDir: null,
    manifest: null,
    result: null,
    gates: null,
    video: null,
    warnings: Array.isArray(checked.warnings) ? [...checked.warnings] : [],
    log: [],
    pid: null,
    error: null,
  };
  const key = story.id || job.id;
  runs.set(key, run);
  const token = cancellationService.create(job.id);
  const promise = new Promise(resolve => {
    const start = () => {
      execute({ story, skill, options, deps, jobId: job.id, progressService, run, token, shortMakerDir })
        .then(resolve)
        .catch(error => {
          const canceled = token.canceled || error.canceled;
          run.status = canceled ? 'canceled' : 'error';
          run.error = error.message;
          run.ready = false;
          run.finishedAt = new Date().toISOString();
          finishIfRunning(progressService, job.id, {
            status: canceled ? 'canceled' : 'error',
            error: error.message,
          });
          resolve(run);
        });
    };
    if (deps.sync) start();
    else setImmediate(start);
  }).finally(() => {
    active.delete(key);
    cancellationService.release(job.id);
  });
  active.set(key, { jobId: job.id, promise });
  return { jobId: job.id, promise, run };
}

async function execute({ story, skill, options = {}, deps = {}, jobId, progressService, run, token, shortMakerDir }) {
  const spawnFn = deps.spawn || spawn;
  const saveStory = deps.saveStory || (updated => galleryStore.saveStory(updated));
  const setStage = (stage, patch) => { if (!token.canceled) progressService.updateStage(jobId, stage, patch); };
  const ctx = {
    project: story,
    bridge: options.bridge,
    template: run.template,
    skillId: skill.id,
    shortMakerDir,
    outDir: options.outDir,
    assetPaths: options.assetPaths,
    options,
    deps,
  };

  setStage('export', { status: 'running', percent: 10, message: '입력 내보내기' });
  const prepared = skill.prepare(ctx);
  if (typeof prepared.write === 'function') prepared.write(ctx);
  const manifest = prepared.manifest;
  run.outDir = manifest.outDir;
  run.manifest = {
    files: manifest.files,
    unresolved: manifest.unresolved || [],
    command: manifest.command?.shellLine || manifest.command?.shell || null,
    renderer: manifest.renderer || null,
  };
  const unresolved = manifest.unresolved || [];
  if (unresolved.length) {
    run.warnings.push('확인되지 않은 자산 ' + unresolved.length + '개: ' + unresolved.slice(0, 5).join(', '));
  }
  for (const warning of manifest.warnings || []) {
    if (!run.warnings.includes(warning)) run.warnings.push(warning);
  }
  setStage('export', { status: 'done', percent: 100, message: '내보내기 완료 · ' + path.basename(manifest.outDir) });
  if (token.canceled) return canceledRun({ run, progressService, jobId });

  const spec = skill.command(manifest, ctx);
  setStage('render', { status: 'running', percent: 2, message: (skill.label || '렌더') + ' 시작' });
  const child = spawnFn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: { ...process.env, ...(spec.env || {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: Boolean(spec.shell),
  });
  run.pid = child.pid || null;
  token.onCancel(() => stopProcess(child, deps));

  let renderPercent = 2;
  const onLine = line => {
    run.log.push(line.slice(0, 400));
    if (run.log.length > LOG_LIMIT) run.log.shift();
    if (line.startsWith('RESULT ')) {
      try { run.result = JSON.parse(line.slice('RESULT '.length)); } catch { /* 남은 로그만 보관 */ }
    }
    renderPercent = nextRenderPercent(line, renderPercent);
    setStage('render', { status: 'running', percent: renderPercent, message: line.slice(0, 160) });
  };
  readLines(child.stdout, onLine);
  readLines(child.stderr, onLine);

  const timeoutMs = Number(options.timeoutMs || process.env.BAKE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const outcome = await new Promise(resolve => {
    const timer = setTimeout(() => {
      stopProcess(child, deps).then(() => resolve({ code: null, signal: null, timeout: true }));
    }, timeoutMs);
    timer.unref?.();
    child.once('error', error => { clearTimeout(timer); resolve({ error }); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
  });
  if (token.canceled) return canceledRun({ run, progressService, jobId });
  if (outcome.timeout) throw new Error('굽기 시간이 초과되었습니다 (' + timeoutMs + 'ms)');

  setStage('render', { status: 'done', percent: 100, message: (skill.label || '렌더') + ' 완료' });
  const collected = skill.collect({
    exitCode: outcome.code, signal: outcome.signal, error: outcome.error,
    manifest, result: run.result, run, deps, ctx,
  });
  for (const warning of collected.warnings || []) {
    if (!run.warnings.includes(warning)) run.warnings.push(warning);
  }
  if (!collected.ok) {
    const tail = tailOf(run.log);
    const base = collected.error || ((skill.label || '렌더러') + '가 실패했습니다 (종료 코드 ' + outcome.code + ')');
    throw new Error(tail && !base.includes(tail) ? base + ' · ' + tail : base);
  }

  const finalPath = collected.videoPath;
  // 음성 스킬(voice_studio 등)은 MP4 대신 WAV 음성 트랙을 낸다.
  if (!finalPath && collected.audioPath) {
    return await registerVoiceTrack({ story, collected, skill, saveStory, setStage, run, progressService, jobId });
  }
  if (!finalPath || !fs.existsSync(finalPath)) {
    throw new Error('렌더 결과 MP4를 찾을 수 없습니다: ' + (finalPath || '(경로 없음)'));
  }
  const bytes = fs.readFileSync(finalPath);
  if (!bytes.length) throw new Error('렌더 결과 MP4가 비어 있습니다: ' + finalPath);

  setStage('register', { status: 'running', percent: 20, message: '결과물 등록' });
  const file = 'bake_' + createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.mp4';
  fs.mkdirSync(videoDir, { recursive: true });
  fs.writeFileSync(path.join(videoDir, file), bytes);
  const duration = collected.duration ?? run.result?.duration ?? null;
  const entry = {
    url: publicUrl('videos', file),
    poster: story.storyboard[0]?.imageUrl,
    createdAt: new Date().toISOString(),
    kind: 'bake',
    skill: skill.id,
    file,
    bytes: bytes.length,
    duration,
  };
  const videos = [...(story.videos || []).filter(video => video.url !== entry.url), entry];
  await saveStory({ ...story, videos });
  Object.assign(run, {
    status: 'done',
    finishedAt: new Date().toISOString(),
    video: { file, url: entry.url, bytes: bytes.length, duration, skill: skill.id },
    gates: collected.gates || run.result?.gates || null,
    ready: true,
    error: null,
  });
  setStage('register', { status: 'done', percent: 100, message: '결과물 등록 완료' });
  finishIfRunning(progressService, jobId, { status: 'done' });
  return run;
}

function registerVoiceTrack({ story, collected, skill, saveStory, setStage, run, progressService, jobId }) {
  const audioPath = collected.audioPath;
  if (!audioPath || !fs.existsSync(audioPath)) throw new Error('음성 결과물을 찾을 수 없습니다: ' + (audioPath || '(경로 없음)'));
  const bytes = fs.readFileSync(audioPath);
  if (!bytes.length) throw new Error('음성 결과물이 비어 있습니다: ' + audioPath);
  return (async () => {
    setStage('register', { status: 'running', percent: 20, message: '음성 트랙 등록' });
    let assetId;
    try {
      assetId = await storeAudio(bytes);
    } catch (error) {
      throw new Error('음성 트랙을 저장하지 못했습니다: ' + error.message);
    }
    const duration = collected.duration ?? null;
    const entry = {
      url: publicUrl('assets', assetId),
      file: assetId,
      createdAt: new Date().toISOString(),
      kind: 'voice',
      skill: skill.id,
      bytes: bytes.length,
      duration_s: duration,
      backend: collected.track?.backend || null,
      shots: collected.track?.shots || [],
      sfx: collected.track?.sfx || { events: [], blocked: [] },
      report: collected.report || null,
    };
    await saveStory({ ...story, voice: entry });
    Object.assign(run, {
      status: 'done',
      finishedAt: new Date().toISOString(),
      voice: {
        file: assetId, url: entry.url, bytes: entry.bytes, duration_s: duration, skill: skill.id,
        backend: entry.backend, shots: entry.shots, sfx: entry.sfx, report: entry.report,
      },
      gates: collected.gates || null,
      ready: true,
      error: null,
    });
    setStage('register', { status: 'done', percent: 100, message: '음성 트랙 등록 완료 (' + (duration ?? '?') + '초)' });
    finishIfRunning(progressService, jobId, { status: 'done' });
    return run;
  })();
}

function canceledRun({ run, progressService, jobId }) {
  run.status = 'canceled';
  run.error = '사용자가 중지했습니다';
  run.ready = false;
  run.finishedAt = new Date().toISOString();
  finishIfRunning(progressService, jobId, { status: 'canceled', error: run.error });
  return run;
}

function getRun(projectId) {
  return projectId ? runs.get(projectId) || null : null;
}

function isRunning(projectId) {
  return Boolean(projectId && active.has(projectId));
}

function activeJobId(projectId) {
  return active.get(projectId)?.jobId || null;
}

function resetRuns() {
  runs.clear();
}

module.exports = {
  checkShortMaker,
  nextRenderPercent,
  beginBake,
  getRun,
  isRunning,
  activeJobId,
  resetRuns,
  stopProcess,
  MILESTONES,
};
