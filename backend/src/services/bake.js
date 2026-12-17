// 원클릭 완제품 굽기: sian 번들 내보내기 → SHORT_MAKER_DIR/scripts/sian_to_video.py 직접 실행 →
// 진행률(kind: 'bake') → 최종 MP4를 data/videos/와 프로젝트 결과물(videos)에 등록한다.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

const progress = require('./progress');
const cancellation = require('./cancellation');
const galleryStore = require('./galleryStore');
const sianExport = require('./sianExport');
const { videoDir, publicUrl } = require('./assets');

const STAGE_WEIGHTS = { export: 5, render: 85, register: 10 };
const LOG_LIMIT = 40;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const runs = new Map();
const active = new Map();

// sian 로그 이정표 → 렌더 단계 퍼센트(근사치). 정확한 프레임 진행은 sian 쪽 몫이다.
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

/** SHORT_MAKER_DIR과 sian_to_video.py를 확인한다. 없으면 한국어 안내 오류를 던진다. */
function checkShortMaker(dir = process.env.SHORT_MAKER_DIR) {
  const raw = typeof dir === 'string' ? dir.trim() : '';
  if (!raw) throw new Error('SHORT_MAKER_DIR 환경 변수를 설정하세요. (short-maker 저장소 폴더 경로)');
  const root = path.resolve(raw);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('SHORT_MAKER_DIR 폴더를 찾을 수 없습니다: ' + root);
  }
  const script = path.join(root, 'scripts', 'sian_to_video.py');
  if (!fs.existsSync(script)) {
    throw new Error('sian_to_video.py를 찾을 수 없습니다: ' + script + ' (SHORT_MAKER_DIR를 확인하세요)');
  }
  return { root, script };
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

function failureMessage(outcome, log) {
  const tail = log.at(-1) || '';
  if (outcome.error) return 'sian_to_video.py를 실행하지 못했습니다: ' + outcome.error.message;
  if (outcome.signal) return 'sian_to_video.py가 중단되었습니다 (신호 ' + outcome.signal + ')';
  return 'sian_to_video.py가 실패했습니다 (종료 코드 ' + outcome.code + ')' + (tail ? ' · ' + tail : '');
}

function beginBake(story, options = {}, deps = {}) {
  if (!story || !Array.isArray(story.storyboard) || !story.storyboard.length) {
    throw new Error('프로젝트 storyboard가 필요합니다');
  }
  const progressService = deps.progressService || progress;
  const cancellationService = deps.cancellation || cancellation;
  const { root, script } = checkShortMaker(options.shortMakerDir || deps.shortMakerDir);
  const job = progressService.startJob({
    kind: 'bake',
    title: '완제품 굽기',
    stages: [
      { id: 'export', label: '내보내기', weight: STAGE_WEIGHTS.export },
      { id: 'render', label: 'sian 렌더', weight: STAGE_WEIGHTS.render },
      { id: 'register', label: '결과물 등록', weight: STAGE_WEIGHTS.register },
    ],
    shots: story.storyboard.map((_shot, index) => ({ index, label: '컷 ' + (index + 1), status: 'pending', percent: 0 })),
  });
  const run = {
    projectId: story.id || null,
    jobId: job.id,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    outDir: null,
    manifest: null,
    result: null,
    gates: null,
    video: null,
    warnings: [],
    log: [],
    pid: null,
    error: null,
  };
  const key = story.id || job.id;
  runs.set(key, run);
  const token = cancellationService.create(job.id);
  const promise = new Promise(resolve => {
    const start = () => {
      execute({ story, options, deps, jobId: job.id, progressService, run, token, root, script })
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

async function execute({ story, options = {}, deps = {}, jobId, progressService, run, token, root, script }) {
  const python = options.python || deps.python || process.env.SIAN_PYTHON || 'python';
  const spawnFn = deps.spawn || spawn;
  const buildExport = deps.buildExport || sianExport.buildSianExport;
  const writeExport = deps.writeExport || sianExport.writeSianExport;
  const saveStory = deps.saveStory || (updated => galleryStore.saveStory(updated));
  const setStage = (stage, patch) => { if (!token.canceled) progressService.updateStage(jobId, stage, patch); };

  setStage('export', { status: 'running', percent: 10, message: 'sian 파일 내보내기' });
  const bundle = buildExport({
    project: story,
    shortMakerDir: root,
    outDir: options.outDir,
    assetPaths: options.assetPaths,
  });
  writeExport(bundle);
  const manifest = bundle.manifest;
  run.outDir = manifest.outDir;
  run.manifest = { files: manifest.files, unresolved: manifest.unresolved, command: manifest.command.shell };
  if (manifest.unresolved.length) {
    run.warnings.push('확인되지 않은 자산 ' + manifest.unresolved.length + '개: ' +
      manifest.unresolved.slice(0, 5).join(', '));
  }
  setStage('export', { status: 'done', percent: 100, message: '내보내기 완료 · ' + path.basename(manifest.outDir) });
  if (token.canceled) return canceledRun({ run, progressService, jobId });

  setStage('render', { status: 'running', percent: 2, message: 'sian_to_video.py 실행' });
  const renderScript = manifest.command.script || script;
  const child = spawnFn(python, [renderScript, ...(manifest.command.args || [])], {
    cwd: root,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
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

  const outcome = await new Promise(resolve => {
    child.once('error', error => resolve({ error }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  if (token.canceled) return canceledRun({ run, progressService, jobId });

  if (outcome.error || outcome.code !== 0) throw new Error(failureMessage(outcome, run.log));
  if (run.result && run.result.ok === false) {
    const failed = Object.entries(run.result.gates || {}).filter(([, ok]) => !ok).map(([gate]) => gate);
    throw new Error('sian 게이트를 통과하지 못했습니다' + (failed.length ? ': ' + failed.join(', ') : ''));
  }

  const finalPath = run.result?.video || path.join(manifest.command.renderDir, manifest.slug + '.mp4');
  if (!fs.existsSync(finalPath)) throw new Error('sian 렌더 결과 MP4를 찾을 수 없습니다: ' + finalPath);
  const bytes = fs.readFileSync(finalPath);
  if (!bytes.length) throw new Error('sian 렌더 결과 MP4가 비어 있습니다: ' + finalPath);

  setStage('render', { status: 'done', percent: 100, message: 'sian 렌더 완료' });
  setStage('register', { status: 'running', percent: 20, message: '결과물 등록' });
  const file = 'bake_' + createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.mp4';
  fs.mkdirSync(videoDir, { recursive: true });
  fs.writeFileSync(path.join(videoDir, file), bytes);
  const entry = {
    url: publicUrl('videos', file),
    poster: story.storyboard[0]?.imageUrl,
    createdAt: new Date().toISOString(),
    kind: 'bake',
    file,
    bytes: bytes.length,
    duration: run.result?.duration ?? null,
  };
  const videos = [...(story.videos || []).filter(video => video.url !== entry.url), entry];
  await saveStory({ ...story, videos });
  Object.assign(run, {
    status: 'done',
    finishedAt: new Date().toISOString(),
    video: { file, url: entry.url, bytes: bytes.length, duration: entry.duration },
    gates: run.result?.gates || null,
    ready: true,
    error: null,
  });
  setStage('register', { status: 'done', percent: 100, message: '결과물 등록 완료' });
  finishIfRunning(progressService, jobId, { status: 'done' });
  return run;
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
  STAGE_WEIGHTS,
  checkShortMaker,
  nextRenderPercent,
  beginBake,
  getRun,
  isRunning,
  activeJobId,
  resetRuns,
  stopProcess,
};
