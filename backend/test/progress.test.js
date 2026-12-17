const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-progress-'));
process.env.STORYGEN_DATA_DIR = temp;
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
const progress = require('../src/services/progress');
const { parseSianLine, createSianJob, runSianRender } = require('../src/services/sianProgress');
const { storeImage, videoDir } = require('../src/services/assets');
const media = require('../src/services/media');
const video = require('../src/services/videoService');
const app = require('../src/app');
const dbModule = require('../src/services/db');
const frame = () => storeImage(fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot1.jpg')));
let server;
let base;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port + '/api/progress';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

test('weighted stages compute overall percent and finishing reaches 100', () => {
  progress.reset();
  const job = progress.startJob({
    kind: 'video', title: '렌더',
    stages: [
      { id: 'plan', label: '계획', weight: 10 },
      { id: 'clips', label: '컷 렌더', weight: 80 },
      { id: 'stitch', label: '합치기', weight: 10 },
    ],
    shots: [{ index: 0, label: '컷 1' }],
  });
  progress.updateStage(job.id, 'clips', { status: 'running', percent: 50 });
  let snapshot = progress.getJob(job.id);
  assert.equal(snapshot.percent, 40);
  assert.equal(snapshot.stage, 'clips');
  assert.equal(snapshot.stages.find(s => s.id === 'clips').status, 'running');
  snapshot = progress.finishJob(job.id, { status: 'done' });
  assert.equal(snapshot.status, 'done');
  assert.equal(snapshot.percent, 100);
  assert.ok(snapshot.stages.every(s => s.percent === 100));
  assert.notEqual(snapshot.updatedAt, job.startedAt);
});

test('canceled jobs keep partial percent and mark only the running stage', () => {
  progress.reset();
  const job = progress.startJob({
    kind: 'bake', title: '굽기',
    stages: [{ id: 'export', label: '내보내기', weight: 5 }, { id: 'render', label: '렌더', weight: 95 }],
    shots: [{ index: 0, label: '컷 1' }],
  });
  progress.updateStage(job.id, 'export', { status: 'done' });
  progress.updateStage(job.id, 'render', { status: 'running', percent: 40 });
  progress.updateShot(job.id, 0, { status: 'rendering', percent: 50 });
  const snapshot = progress.finishJob(job.id, { status: 'canceled', error: '사용자가 중지했습니다' });
  assert.equal(snapshot.status, 'canceled');
  assert.equal(snapshot.message, '중지됨');
  assert.equal(snapshot.error, '사용자가 중지했습니다');
  assert.ok(snapshot.percent > 0 && snapshot.percent < 100);
  assert.equal(snapshot.stages.find(s => s.id === 'export').status, 'done');
  assert.equal(snapshot.stages.find(s => s.id === 'render').status, 'canceled');
  assert.equal(snapshot.shots[0].status, 'pending');
  assert.equal(progress.listJobs({ active: true }).length, 0);
});

test('progress API returns snapshots, active jobs, and 404 for unknown ids', async () => {
  progress.reset();
  const job = progress.startJob({ kind: 'sian', title: '조립', stages: [{ id: 'plan', label: '계획', weight: 1 }] });
  const ok = await fetch(base + '/' + job.id);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.job.id, job.id);
  assert.equal(body.job.status, 'running');
  assert.ok(Array.isArray(body.job.stages));
  assert.ok(Array.isArray(body.job.shots));

  const missing = await fetch(base + '/does-not-exist');
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).error, /찾을 수 없/);

  const active = await (await fetch(base + '?active=1')).json();
  assert.equal(active.jobs.length, 1);
  assert.equal(active.jobs[0].id, job.id);
  progress.reset();
});

test('videoService.render reports stage and per-shot progress for seven local shots', async t => {
  progress.reset();
  const image = frame();
  const makeBoard = take => Array.from({ length: 7 }, (_, i) => ({
    shot: i + 1, prompt: 'prompt ' + i, description: 'shot ' + i, shotStory: 'shot ' + i,
    motion: { kind: i % 2 ? 'kenburns' : 'still', preset: 'push_in' }, duration: 3 + (i % 2),
    mode: 'hold', speaker: 'narrator', line: 'line ' + i, take, ...image, status: 'ready',
  }));
  const seen = [];
  const plans = [];
  let failIndex = -1;
  t.mock.method(media, 'renderClip', async plan => {
    plans.push(plan);
    const active = progress.listJobs({ active: true });
    if (active.length) seen.push(active[0]);
    if (plan.index === failIndex) throw new Error('boom');
    const file = 'clip_' + plan.key + '.mp4';
    fs.writeFileSync(path.join(videoDir, file), 'synthetic');
    return file;
  });
  t.mock.method(media, 'stitchVideos', async urls => {
    assert.equal(urls.length, 7);
    return 'http://127.0.0.1:3005/videos/preview.mp4';
  });

  const result = await video.render(makeBoard(0), { aspect: '9:16' });
  assert.ok(result.progressJobId);
  assert.equal(plans[0].aspect, '9:16');
  assert.ok(seen.length > 0, 'progress job must be active during clip rendering');
  assert.ok(seen.some(job => job.percent > 0 && job.percent < 100));
  assert.ok(seen.some(job => job.shots.some(s => s.status === 'rendering')));
  const job = progress.getJob(result.progressJobId);
  assert.equal(job.status, 'done');
  assert.equal(job.percent, 100);
  assert.equal(job.shots.length, 7);
  assert.ok(job.shots.every(s => s.status === 'completed' && s.percent === 100));
  assert.ok(job.stages.every(s => s.status === 'done'));

  failIndex = 1;
  await assert.rejects(video.render(makeBoard(42), { aspect: '9:16' }), /boom|2번째 구간/);
  failIndex = -1;
  const failed = progress.listJobs()[0];
  assert.equal(failed.status, 'error');
  assert.ok(failed.percent < 100);
  assert.equal(failed.shots.find(s => s.index === 1).status, 'error');
  assert.match(failed.error, /boom/);
  progress.reset();
});

test('sian_to_video log parser maps stages and percents', () => {
  assert.deepEqual(parseSianLine('[sian] 컷 7개 · 총 35.0초 · 폰트 Jua · 출력 out'), {
    stage: 'plan', percent: 100, message: '컷 7개 · 총 35.0초 · 폰트 Jua · 출력 out', status: 'running',
  });
  const motion = parseSianLine('[sian] 모션 클립 3/7개 완료 (Wan2.2 구간 1개, 켄번즈 7개)');
  assert.equal(motion.stage, 'motion');
  assert.equal(motion.percent, 43);
  assert.equal(parseSianLine('[sian] 자막 7장').stage, 'subtitle');
  assert.equal(parseSianLine('[sian] 무음 영상 35.00초').stage, 'video');
  assert.equal(parseSianLine('[sian] 오디오 믹스 완료').stage, 'audio');
  assert.equal(parseSianLine('[sian] 음성·효과음 없음(무음)').stage, 'audio');
  const done = parseSianLine('[sian] 완료: out/final.mp4 (35.00초, 12.3MB)');
  assert.equal(done.stage, 'render');
  assert.equal(done.percent, 100);
  assert.equal(done.status, 'done');
  assert.equal(parseSianLine('[sian] 알 수 없는 줄'), null);
  assert.equal(parseSianLine('not a sian log'), null);
  assert.equal(parseSianLine(''), null);
});

test('runSianRender streams log lines into a progress job', async () => {
  progress.reset();
  const job = createSianJob(progress, { shots: 2 });
  const lines = [];
  const spawnFn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    process.nextTick(() => {
      const chunk = [
        '[sian] 컷 2개 · 총 6.0초 · 폰트 Jua · 출력 out',
        '[sian] 모션 클립 1/2개 완료 (Wan2.2 구간 0개, 켄번즈 2개)',
        '[sian] 자막 2장',
        '[sian] 무음 영상 6.00초',
        '[sian] 음성·효과음 없음(무음)',
        '[sian] 완료: out/final.mp4 (6.00초, 1.0MB)',
      ].join('\n') + '\n';
      child.stdout.emit('data', Buffer.from(chunk));
      child.emit('close', 0);
    });
    return child;
  };
  const midSnapshots = [];
  const result = await runSianRender({
    command: 'python', args: ['sian_to_video.py'], jobId: job.id, progressService: progress,
    spawnFn, onLine: line => { lines.push(line); midSnapshots.push(progress.getJob(job.id)); },
  });
  assert.equal(result.ok, true);
  assert.equal(lines.length, 6);
  assert.equal(midSnapshots[1].stages.find(s => s.id === 'motion').percent, 50);
  assert.equal(midSnapshots[2].stages.find(s => s.id === 'subtitle').percent, 100);
  const snapshot = progress.getJob(job.id);
  assert.equal(snapshot.status, 'done');
  assert.equal(snapshot.percent, 100);
  assert.ok(snapshot.stages.every(s => s.status === 'done' && s.percent === 100));
  progress.reset();
});
