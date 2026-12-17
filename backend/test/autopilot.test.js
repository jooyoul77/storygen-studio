const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-autopilot-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
const candidates = [process.env.SHORT_MAKER_TEST_DIR, path.join(root, '../repo-short-maker'), path.join(root, '../shorts-maker')].filter(Boolean);
const shortMaker = candidates.find(dir => fs.existsSync(path.join(dir, 'scripts/sian_to_video.py')));
if (shortMaker) process.env.SHORT_MAKER_DIR = path.resolve(shortMaker);
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';
process.env.LLM_PROVIDER = 'manual';
process.env.COMFYUI_POLL_MS = '1';
process.env.COMFYUI_MAX_ATTEMPTS = '10';
process.env.COMFYUI_TIMEOUT_MS = '15000';
const imageWorkflow = path.join(temp, 'image-workflow.json');
fs.writeFileSync(imageWorkflow, JSON.stringify({
  1: { class_type: 'SaveImage', inputs: { text: '{{prompt}}', seed: '{{seed}}', aspect: '{{aspect}}', width: '{{width}}', height: '{{height}}' } },
}));
process.env.COMFYUI_WORKFLOW = imageWorkflow;
process.env.COMFYUI_I2V_WORKFLOW = path.join(root, 'backend/workflows/wan2_2_i2v.example.json');

const imageBytes = fs.readFileSync(path.join(root, 'frontend/public/images/shot1.jpg'));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/rabbit_bathroom_7.json'), 'utf8'));

// ── mock ComfyUI HTTP 서버 ────────────────────────────────────────────────
const mock = { jobs: new Map(), seq: 0, uploads: 0, requests: [], delayMs: 4 };
const readBody = req => new Promise(resolve => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => resolve(Buffer.concat(chunks)));
});
const mockServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  mock.requests.push({ method: req.method, path: url.pathname, query: url.search });
  const body = await readBody(req);
  const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (url.pathname === '/upload/image') {
    mock.uploads++;
    return json(200, { name: 'upload_' + mock.uploads + '.jpeg', subfolder: '', type: 'input' });
  }
  if (url.pathname === '/prompt') {
    await new Promise(resolve => setTimeout(resolve, mock.delayMs));
    const graphText = body.toString('utf8');
    if (graphText.includes('FAIL_IMAGE')) return json(500, { error: 'mock image failure' });
    const type = graphText.includes('SaveVideo') ? 'i2v' : 'image';
    const id = 'job' + (++mock.seq);
    mock.jobs.set(id, { type, polls: 0 });
    return json(200, { prompt_id: id });
  }
  const history = url.pathname.match(/^\/history\/(.+)$/);
  if (history) {
    const id = decodeURIComponent(history[1]);
    const job = mock.jobs.get(id);
    if (!job) return json(200, {});
    job.polls++;
    if (job.polls === 1) return json(200, {});
    const outputs = job.type === 'i2v'
      ? { 12: { videos: [{ filename: id + '.mp4', subfolder: '', type: 'output' }] } }
      : { 1: { images: [{ filename: id + '.png', subfolder: '', type: 'output' }] } };
    return json(200, { [id]: { status: { status_str: 'success' }, outputs } });
  }
  if (url.pathname === '/view') {
    const filename = url.searchParams.get('filename') || 'out';
    if (filename.endsWith('.mp4')) {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(Buffer.from('mock-mp4-' + filename));
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(Buffer.concat([imageBytes, Buffer.from('\n' + filename)]));
  }
  json(404, { error: 'not found' });
});

const app = require('../src/app');
const dbModule = require('../src/services/db');
const progress = require('../src/services/progress');
const autopilot = require('../src/services/autopilot');
const { storeImage, assetDir, videoDir } = require('../src/services/assets');
let server;
let api;

before(async () => {
  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  process.env.COMFYUI_URL = 'http://127.0.0.1:' + mockServer.address().port;
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  api = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => mockServer.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
const requestJson = async (method, route, data) => {
  const res = await fetch(api + route, data === undefined ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitJob = async (jobId, timeoutMs = 10000) => {
  const seen = [];
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { status, body } = await requestJson('GET', '/progress/' + encodeURIComponent(jobId));
    assert.equal(status, 200);
    seen.push(body.job);
    if (body.job.status !== 'running') return { job: body.job, seen };
    await sleep(2);
  }
  throw new Error('autopilot job did not finish in time');
};

function withI2v(base = fixture, indexes = [0, 5]) {
  const doc = structuredClone(base);
  for (const i of indexes) {
    doc.shots[i].motion = { kind: 'i2v', preset: i === 0 ? 'push_in' : 'pull_out', i2v_prompt: 'shot ' + (i + 1) + ' gentle motion' };
  }
  return doc;
}

test('fixture completes full mock-ComfyUI autopilot: images, i2v, progress, saved ready state', async () => {
  mock.jobs.clear(); mock.seq = 0; mock.uploads = 0; mock.requests.length = 0;
  const bridge = withI2v();
  const imported = await requestJson('POST', '/bridge/import', { bridge });
  assert.equal(imported.status, 200);
  const saved = await requestJson('POST', '/gallery', {
    title: imported.body.project.title, storyboard: imported.body.project.storyboard,
    style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
  });
  assert.equal(saved.status, 200);
  const projectId = saved.body.story.id;

  const started = await requestJson('POST', '/projects/' + projectId + '/autopilot', { maxI2v: 2 });
  assert.equal(started.status, 202);
  assert.equal(started.body.jobId, started.body.progressJobId);
  const duplicate = await requestJson('POST', '/projects/' + projectId + '/autopilot', {});
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.jobId, started.body.jobId);

  const { job, seen } = await waitJob(started.body.jobId);
  assert.equal(job.kind, 'autopilot');
  assert.equal(job.status, 'done');
  assert.equal(job.percent, 100);
  assert.equal(job.shots.length, 7);
  assert.ok(job.shots.every(shot => shot.status === 'completed' && shot.percent === 100));
  for (const stage of ['images', 'i2v', 'save']) {
    assert.equal(job.stages.find(s => s.id === stage).status, 'done', stage);
  }
  assert.ok(seen.some(snapshot => snapshot.status === 'running' && snapshot.percent > 0 && snapshot.percent < 100));

  const prompts = mock.requests.filter(r => r.path === '/prompt');
  assert.equal(prompts.length, 9, '7 image prompts + 2 i2v prompts');
  assert.equal(mock.uploads, 2, 'each i2v uploads its start image');
  const i2vJobs = [...mock.jobs.values()].filter(j => j.type === 'i2v');
  assert.equal(i2vJobs.length, 2);
  const firstI2v = mock.requests.findIndex(r => r.path === '/upload/image');
  const lastPrompt = mock.requests.map(r => r.path).lastIndexOf('/prompt');
  assert.ok(firstI2v >= 0 && firstI2v < lastPrompt);
  // 모든 이미지(/prompt 7회)가 끝난 뒤에만 i2v 업로드가 시작됐는지: 8번째 요청이 첫 업로드
  const promptPositions = mock.requests.map((r, i) => (r.path === '/prompt' ? i : -1)).filter(i => i >= 0);
  assert.ok(promptPositions[6] < firstI2v, 'all seven image prompts must finish before i2v upload');

  const fetched = await requestJson('GET', '/projects/' + projectId);
  assert.equal(fetched.status, 200);
  const board = fetched.body.story.storyboard;
  assert.equal(board.length, 7);
  board.forEach((shot, i) => {
    assert.equal(shot.status, 'ready', 'shot ' + (i + 1));
    assert.match(shot.assetId, /^[a-f0-9]{64}\.jpeg$/);
    assert.ok(fs.existsSync(path.join(assetDir, shot.assetId)), 'stored image ' + shot.assetId);
    assert.equal(shot.still.assetId, shot.assetId);
    assert.equal(shot.still.source, 'comfyui');
    assert.equal(shot.autopilot.image, 'generated');
  });
  for (const i of [0, 5]) {
    assert.equal(board[i].i2vClip.status, 'completed');
    assert.match(board[i].i2vClip.url, /\/videos\/i2v_/);
    assert.ok(fs.existsSync(path.join(videoDir, board[i].i2vClip.file)));
    assert.equal(board[i].autopilot.i2v, 'completed');
  }
  assert.equal(board[1].i2vClip, undefined);

  const run = await requestJson('GET', '/projects/' + projectId + '/autopilot');
  assert.equal(run.body.run.status, 'done');
  assert.equal(run.body.run.images.generated, 7);
  assert.equal(run.body.run.i2v.completed, 2);
  assert.equal(run.body.run.ready, true);
  assert.equal(run.body.run.storyboard, undefined);
  const active = await requestJson('GET', '/progress?active=1');
  assert.equal(active.body.jobs.some(j => j.id === started.body.jobId), false);
});

test('autopilot image failure marks run error, skips its i2v, and saves the other shots', async () => {
  mock.jobs.clear(); mock.seq = 0; mock.uploads = 0; mock.requests.length = 0;
  const bridge = withI2v(fixture, [1, 2]);
  bridge.shots[2].prompt = 'FAIL_IMAGE ' + bridge.shots[2].prompt;
  const imported = await requestJson('POST', '/bridge/import', { bridge });
  const saved = await requestJson('POST', '/gallery', {
    title: '실패 테스트', storyboard: imported.body.project.storyboard,
    style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
  });
  const projectId = saved.body.story.id;
  const started = await requestJson('POST', '/projects/' + projectId + '/autopilot', {});
  assert.equal(started.status, 202);
  const { job } = await waitJob(started.body.jobId);
  assert.equal(job.status, 'error');
  assert.ok(job.percent < 100);
  assert.match(job.error, /이미지 1컷 생성 실패/);
  assert.equal(job.stages.find(s => s.id === 'images').status, 'error');

  const fetched = await requestJson('GET', '/projects/' + projectId);
  const board = fetched.body.story.storyboard;
  assert.equal(board[2].status, 'failed');
  assert.match(board[2].error, /500/);
  assert.equal(board[2].i2vClip.status, 'skipped');
  assert.equal(board[2].autopilot.image, 'failed');
  assert.equal(board[1].status, 'ready');
  assert.equal(board[1].i2vClip.status, 'completed');
  assert.equal(board.filter(shot => shot.status === 'ready').length, 6);
  assert.equal(mock.requests.filter(r => r.path === '/prompt').length, 8, '7 image prompts + 1 i2v prompt (failed shot i2v skipped)');
  assert.equal(mock.jobs.size, 7, '6 successful image jobs + 1 i2v job (the failed image prompt returned 500)');

  const run = await requestJson('GET', '/projects/' + projectId + '/autopilot');
  assert.equal(run.body.run.status, 'error');
  assert.equal(run.body.run.images.failed, 1);
  assert.equal(run.body.run.failures[0].shot, 3);
  assert.equal(run.body.run.ready, false);
});

test('locked shot is preserved, maxI2v caps i2v, and i2v failure falls back to zoompan', async () => {
  progress.reset();
  const existing = storeImage(imageBytes);
  const story = {
    id: 'direct-test',
    title: '직접 실행',
    aspect: '9:16',
    style: 'cartoon',
    storyboard: [
      { shot: 1, duration: 3, prompt: 'locked prompt', description: 'locked', mode: 'hold', locked: true, ...existing, status: 'ready' },
      { shot: 2, duration: 3, prompt: 'second', description: 'second', mode: 'hold', motion: { kind: 'i2v', i2v_prompt: 'move 2' } },
      { shot: 3, duration: 4, prompt: 'third', description: 'third', mode: 'hold', motion: { kind: 'i2v', i2v_prompt: 'move 3' } },
    ],
  };
  const calls = { image: [], i2v: [], saved: null };
  const { jobId, promise } = autopilot.beginAutopilot(story, { maxI2v: 1 }, {
    sync: true,
    progressService: progress,
    generateImage: async opts => { calls.image.push(opts.prompt); return storeImage(imageBytes); },
    generateI2v: async (shot, asset) => { calls.i2v.push(shot.shot); throw new Error('CUDA out of memory'); },
    saveStory: async updated => { calls.saved = updated; return updated; },
  });
  const run = await promise;
  const job = progress.getJob(jobId);
  assert.equal(job.status, 'done');
  assert.equal(job.percent, 100);
  assert.equal(run.status, 'done');
  assert.equal(run.i2v.configured, 1);
  assert.equal(run.i2v.fallback, 1);
  assert.deepEqual(calls.image, ['second', 'third']);
  assert.deepEqual(calls.i2v, [2], 'only the first i2v shot within maxI2v is attempted');
  const board = calls.saved.storyboard;
  assert.equal(board[0].autopilot.image, 'locked');
  assert.equal(board[0].assetId, existing.assetId);
  assert.equal(board[1].i2vClip.status, 'fallback');
  assert.equal(board[1].i2vClip.fallback, 'zoompan');
  assert.match(board[1].i2vClip.error, /out of memory/);
  assert.equal(board[2].i2vClip, undefined);
  assert.equal(board[1].status, 'ready');
  autopilot.resetRuns();
});

test('unknown project and missing autopilot run are reported', async () => {
  const missingProject = await requestJson('GET', '/projects/does-not-exist');
  assert.equal(missingProject.status, 404);
  const missingStart = await requestJson('POST', '/projects/does-not-exist/autopilot', {});
  assert.equal(missingStart.status, 404);
  const missingRun = await requestJson('GET', '/projects/does-not-exist/autopilot');
  assert.equal(missingRun.status, 200);
  assert.equal(missingRun.body.run, null);
});
