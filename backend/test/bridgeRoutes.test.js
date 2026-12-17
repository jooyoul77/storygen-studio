const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-bridge-'));
process.env.STORYGEN_DATA_DIR = temp;
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_)/.test(key)) delete process.env[key];
}
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../../fixtures/rabbit_bathroom_7.json'), 'utf8'));
const app = require('../src/app');
const dbModule = require('../src/services/db');
let server;
let origin;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port + '/api/bridge/';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
const post = (route, data) => fetch(origin + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

test('import fixture returns a compatible project and export reproduces the fixture', async () => {
  const imported = await post('import', { bridge: fixture });
  assert.equal(imported.status, 200);
  const { project } = await imported.json();
  assert.equal(project.version, 2);
  assert.equal(project.aspect, '9:16');
  assert.equal(project.width, 1080);
  assert.equal(project.height, 1920);
  assert.equal(project.storyboard.length, 7);
  assert.equal(project.storyboard[4].visual.kind, 'split');
  assert.deepEqual(project.storyboard[4].visual.labels, ['전', '후']);
  assert.equal(project.storyboard[0].subtitle.text, '휴… 오늘도 힘들다');
  assert.equal(project.storyboard[0].references[0].slot, 'S1');

  const exported = await post('export', { project });
  assert.equal(exported.status, 200);
  const { bridge } = await exported.json();
  assert.deepEqual(bridge, fixture);
});

test('invalid bridge contract is rejected with 400 and a Korean error message', async () => {
  const badAspect = structuredClone(fixture);
  badAspect.project.aspect = '4:3';
  const res1 = await post('import', { bridge: badAspect });
  assert.equal(res1.status, 400);
  const body1 = await res1.json();
  assert.match(body1.error, /브리지|비율|aspect/);

  const badDims = structuredClone(fixture);
  badDims.project.width = 1920;
  badDims.project.height = 1080;
  const res2 = await post('import', { bridge: badDims });
  assert.equal(res2.status, 400);

  const badExport = await post('export', { project: { aspect: '9:16', storyboard: [{ duration: 3.3 }] } });
  assert.equal(badExport.status, 400);
});

test('asset import stores a data URI image and de-duplicates by hash', async () => {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('storygen-test-png')]);
  const expected = crypto.createHash('sha256').update(bytes).digest('hex') + '.png';
  const image = 'data:image/png;base64,' + bytes.toString('base64');
  const first = await post('asset/import', { image });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.assetId, expected);
  assert.match(body.imageUrl, /\/assets\//);
  const second = await post('asset/import', { image });
  assert.equal((await second.json()).assetId, expected);
});
