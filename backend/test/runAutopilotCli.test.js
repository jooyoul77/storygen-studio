const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '../..');
const script = path.join(root, 'scripts/run_autopilot.py');
const fixturePath = path.join(root, 'fixtures/rabbit_bathroom_7.json');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-cli-'));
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
  1: { class_type: 'SaveImage', inputs: { text: '{{prompt}}', seed: '{{seed}}', width: '{{width}}', height: '{{height}}' } },
}));
process.env.COMFYUI_WORKFLOW = imageWorkflow;
const imageBytes = fs.readFileSync(path.join(root, 'frontend/public/images/shot1.jpg'));
const python = process.env.PYTHON || 'python3';

const mock = { seq: 0, requests: [], failImageOnce: false, jobs: new Map() };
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
  if (url.pathname === '/upload/image') return json(200, { name: 'u.png', subfolder: '' });
  if (url.pathname === '/prompt') {
    await new Promise(resolve => setTimeout(resolve, 2));
    if (mock.failImageOnce) { mock.failImageOnce = false; return json(500, { error: 'mock fail' }); }
    const id = 'c' + (++mock.seq);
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
    return res.end(Buffer.concat([imageBytes, Buffer.from('\n' + (url.searchParams.get('filename') || 'x'))]));
  }
  json(404, { error: 'not found' });
});

const app = require('../src/app');
const dbModule = require('../src/services/db');
const { assetDir } = require('../src/services/assets');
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

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', status => resolve({ status, stdout, stderr }));
  });
}

test('run_autopilot.py --self-test passes', async () => {
  const run = await runCli(['--self-test']);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /self-test ok/);
});

test('invalid bridge file exits with code 2 and Korean validation error', async () => {
  const doc = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  doc.shots[0].duration = 3.3;
  doc.project.duration_s = 35.3;
  const bad = path.join(temp, 'bad-bridge.json');
  fs.writeFileSync(bad, JSON.stringify(doc));
  const run = await runCli([bad, '--api', api]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /브리지|검증|duration/);
});

test('CLI imports fixture with kit assets, runs mock-ComfyUI autopilot, and exports sian files', { skip: !shortMaker }, async () => {
  mock.requests.length = 0;
  mock.seq = 0;
  const kit = path.join(shortMaker, 'assets/studio_kit');
  const run = await runCli([fixturePath, '--api', api, '--kit', kit, '--poll', '0.05', '--timeout', '30', '--export-sian', '--json']);
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.status, 'done');
  assert.ok(summary.projectId);
  assert.ok(summary.jobId);
  assert.ok(summary.kitAssets >= 5, 'studio_kit hash assets are attached');
  assert.equal(summary.progress.percent, 100);
  assert.match(summary.sian.outDir, /exports/);
  for (const [key, file] of Object.entries(summary.sian.files)) {
    if (key === 'report') continue; // report는 렌더가 끝나야 생긴다
    assert.ok(fs.existsSync(file), file);
  }
  assert.match(summary.sian.files.report, /_report\.json$/);
  assert.match(summary.sian.command.shell, /sian_to_video\.py/);
  assert.equal(mock.requests.filter(r => r.path === '/prompt').length, 7);

  const storyResponse = await fetch(api + '/projects/' + summary.projectId);
  const { story } = await storyResponse.json();
  assert.equal(story.storyboard.length, 7);
  for (const shot of story.storyboard) {
    assert.equal(shot.status, 'ready');
    assert.ok(fs.existsSync(path.join(assetDir, shot.assetId)));
  }
  const runResponse = await (await fetch(api + '/projects/' + summary.projectId + '/autopilot')).json();
  assert.equal(runResponse.run.status, 'done');
  assert.equal(runResponse.run.images.generated, 7);
  const assetFiles = fs.readdirSync(assetDir).filter(name => /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(name));
  assert.ok(assetFiles.length >= 12, '5 kit assets + 7 generated images');
});

test('autopilot error yields non-zero exit and JSON error summary', async () => {
  mock.failImageOnce = true;
  const run = await runCli([fixturePath, '--api', api, '--poll', '0.05', '--timeout', '30', '--json']);
  mock.failImageOnce = false;
  assert.equal(run.status, 1, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.ok, false);
  assert.equal(summary.status, 'error');
  assert.match(String(summary.error), /이미지 1컷 생성 실패/);
  assert.match(run.stderr, /이미지 1컷 생성 실패/);
});
