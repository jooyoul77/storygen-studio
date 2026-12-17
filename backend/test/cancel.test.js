// 실행 중 취소 API 검증: 오토파일럿 즉시 중지, ComfyUI interrupt/큐 정리, 취소 상태·멱등·404/409.
// mock ComfyUI HTTP 서버와 임시 data dir만 사용한다(실 GPU·실모델 없음).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-cancel-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';
process.env.LLM_PROVIDER = 'manual';
process.env.COMFYUI_POLL_MS = '1';
process.env.COMFYUI_MAX_ATTEMPTS = '20';
process.env.COMFYUI_TIMEOUT_MS = '15000';
const imageWorkflow = path.join(temp, 'image-workflow.json');
fs.writeFileSync(imageWorkflow, JSON.stringify({
  1: { class_type: 'SaveImage', inputs: { text: '{{prompt}}', seed: '{{seed}}', width: '{{width}}', height: '{{height}}' } },
}));
process.env.COMFYUI_WORKFLOW = imageWorkflow;

const imageBytes = fs.readFileSync(path.join(root, 'frontend/public/images/shot1.jpg'));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/rabbit_bathroom_7.json'), 'utf8'));

const mock = { jobs: new Map(), seq: 0, requests: [], queueBodies: [], delayMs: 60 };
const readBody = req => new Promise(resolve => {
  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => resolve(Buffer.concat(chunks)));
});
const mockServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  mock.requests.push({ method: req.method, path: url.pathname });
  const body = await readBody(req);
  const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (url.pathname === '/upload/image') return json(200, { name: 'upload.png', subfolder: '', type: 'input' });
  if (url.pathname === '/interrupt') return json(200, {});
  if (url.pathname === '/queue') {
    mock.queueBodies.push(body.toString('utf8'));
    return json(200, {});
  }
  if (url.pathname === '/prompt') {
    await new Promise(resolve => setTimeout(resolve, mock.delayMs));
    const id = 'job' + (++mock.seq);
    mock.jobs.set(id, { polls: 0 });
    return json(200, { prompt_id: id });
  }
  const history = url.pathname.match(/^\/history\/(.+)$/);
  if (history) {
    const id = decodeURIComponent(history[1]);
    const job = mock.jobs.get(id);
    if (!job) return json(200, {});
    job.polls++;
    if (job.polls === 1) return json(200, {});
    return json(200, { [id]: { status: { status_str: 'success' }, outputs: { 1: { images: [{ filename: id + '.png', subfolder: '', type: 'output' }] } } } });
  }
  if (url.pathname === '/view') {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(imageBytes);
  }
  json(404, { error: 'not found' });
});

const app = require('../src/app');
const dbModule = require('../src/services/db');
const progress = require('../src/services/progress');
const autopilot = require('../src/services/autopilot');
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
const waitFor = async (check, timeoutMs = 8000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await sleep(10);
  }
  throw new Error('condition was not met in time');
};

test('cancel stops the autopilot run, interrupts ComfyUI, and leaves the project unsaved', async () => {
  mock.jobs.clear(); mock.seq = 0; mock.requests.length = 0; mock.queueBodies.length = 0; mock.delayMs = 60;
  progress.reset();
  autopilot.resetRuns();

  const imported = await requestJson('POST', '/bridge/import', { bridge: fixture });
  assert.equal(imported.status, 200);
  const saved = await requestJson('POST', '/gallery', {
    title: '취소 테스트', storyboard: imported.body.project.storyboard,
    style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
  });
  const projectId = saved.body.story.id;
  const started = await requestJson('POST', '/projects/' + projectId + '/autopilot', {});
  assert.equal(started.status, 202);

  await waitFor(() => mock.requests.some(r => r.path === '/prompt'));
  const canceled = await requestJson('POST', '/progress/' + started.body.jobId + '/cancel');
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.canceled, true);
  assert.equal(canceled.body.job.status, 'canceled');
  assert.ok(canceled.body.job.percent < 100);

  const run = await waitFor(async () => {
    const res = await requestJson('GET', '/projects/' + projectId + '/autopilot');
    return res.body.run && res.body.run.status !== 'running' ? res.body.run : null;
  });
  assert.equal(run.status, 'canceled');
  assert.match(run.error, /중지/);
  assert.equal(run.ready, false);

  assert.ok(mock.requests.some(r => r.path === '/interrupt'), 'ComfyUI /interrupt must be called');
  assert.ok(mock.requests.some(r => r.path === '/queue'), 'ComfyUI /queue must be called');
  assert.ok(mock.queueBodies.some(body => body.includes('"clear":true')));
  const prompts = mock.requests.filter(r => r.path === '/prompt').length;
  assert.ok(prompts < 7, 'remaining shots must not start after cancel (prompts=' + prompts + ')');

  const fetched = await requestJson('GET', '/projects/' + projectId);
  assert.ok(fetched.body.story.storyboard.every(shot => !shot.autopilot), 'canceled run must not save the storyboard');

  const active = await requestJson('GET', '/progress?active=1');
  assert.equal(active.body.jobs.some(job => job.id === started.body.jobId), false);

  const again = await requestJson('POST', '/progress/' + started.body.jobId + '/cancel');
  assert.equal(again.status, 200);
  assert.equal(again.body.canceled, false);
  assert.equal(again.body.job.status, 'canceled');
});

test('cancel reports unknown jobs and rejects jobs without a cancel token', async () => {
  const missing = await requestJson('POST', '/progress/does-not-exist/cancel');
  assert.equal(missing.status, 404);

  progress.reset();
  const job = progress.startJob({ kind: 'video', title: '렌더', stages: [{ id: 'clips', label: '컷', weight: 1 }] });
  const rejected = await requestJson('POST', '/progress/' + job.id + '/cancel');
  assert.equal(rejected.status, 409);
  assert.match(rejected.body.error, /중지할 수 없습니다/);
  assert.equal((await requestJson('GET', '/progress/' + job.id)).body.job.status, 'running');
});
