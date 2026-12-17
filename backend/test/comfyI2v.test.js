const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-i2v-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.COMFYUI_POLL_MS = '1';
process.env.COMFYUI_MAX_ATTEMPTS = '5';
process.env.COMFYUI_TIMEOUT_MS = '15000';
delete process.env.COMFYUI_I2V_WORKFLOW;
delete process.env.COMFYUI_I2V_WIDTH;
delete process.env.COMFYUI_I2V_HEIGHT;

const undici = require('undici');
const originalFetch = undici.fetch;
let respond;
const requests = [];
undici.fetch = async (url, options) => {
  requests.push({ url: String(url), options });
  return respond(String(url), options);
};
const { generateI2v, substituteTemplate, framesFor, pickVideoOutput } = require('../src/services/comfyI2v');
const { storeImage, videoDir } = require('../src/services/assets');
const root = path.join(__dirname, '../..');
const exampleWorkflow = path.join(root, 'backend/workflows/wan2_2_i2v.example.json');
const image = storeImage(fs.readFileSync(path.join(root, 'frontend/public/images/shot1.jpg')));
const shot = {
  shot: 1, prompt: 'rabbit at bathroom sink', description: 'desc',
  motion: { kind: 'i2v', preset: 'pull_out', i2v_prompt: 'rabbit blinks and looks around' },
};
const videoBytes = Buffer.from('fake-mp4-bytes-for-test');

before(() => { respond = () => { throw new Error('unexpected'); }; });
after(() => {
  undici.fetch = originalFetch;
  fs.rmSync(temp, { recursive: true, force: true });
});

test('example workflow substitutes all i2v placeholders with numeric values', () => {
  const template = fs.readFileSync(exampleWorkflow, 'utf8');
  assert.match(template, /\{\{prompt\}\}/);
  assert.match(template, /\{\{image1\}\}/);
  const wf = substituteTemplate(template, {
    '{{prompt}}': 'motion prompt', '{{negative}}': 'neg', '{{image1}}': 'up.png',
    '{{seed}}': 123, '{{width}}': 480, '{{height}}': 832, '{{length}}': 61, '{{fps}}': 24,
  });
  assert.equal(wf['5'].inputs.text, 'motion prompt');
  assert.equal(wf['6'].inputs.text, 'neg');
  assert.equal(wf['7'].inputs.image, 'up.png');
  assert.equal(wf['8'].inputs.width, 480);
  assert.equal(wf['8'].inputs.height, 832);
  assert.equal(wf['8'].inputs.length, 61);
  assert.equal(wf['9'].inputs.seed, 123);
  assert.equal(wf['11'].inputs.fps, 24);
  assert.equal(framesFor(2.5, 24), 61);
  assert.equal(framesFor(10, 24), 121);
});

test('generateI2v uploads the start image, polls history, stores mp4 and reports progress', async () => {
  process.env.COMFYUI_I2V_WORKFLOW = exampleWorkflow;
  let historyCalls = 0;
  respond = url => {
    if (url.endsWith('/upload/image')) return Response.json({ name: 'up.png', subfolder: '' });
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'v1' });
    if (url.endsWith('/history/v1')) {
      historyCalls++;
      if (historyCalls === 1) return Response.json({});
      return Response.json({ v1: { outputs: { 12: { videos: [{ filename: 'out.mp4', subfolder: '', type: 'output' }] } } } });
    }
    if (url.includes('/view?')) return new Response(videoBytes);
    throw new Error('unexpected url ' + url);
  };
  const progress = [];
  const result = await generateI2v(shot, image, { aspect: '9:16', onProgress: e => progress.push(e) });
  assert.match(result.file, /^i2v_[a-f0-9]{24}\.mp4$/);
  assert.match(result.url, /\/videos\/i2v_/);
  assert.equal(result.bytes, videoBytes.length);
  assert.equal(result.width, 480);
  assert.equal(result.height, 832);
  assert.equal(result.fps, 24);
  assert.equal(result.frames, 61);
  assert.ok(fs.existsSync(path.join(videoDir, result.file)));

  const promptCall = requests.find(r => r.url.endsWith('/prompt'));
  const graph = JSON.parse(promptCall.options.body).prompt;
  assert.match(graph['5'].inputs.text, /rabbit blinks and looks around/);
  assert.match(graph['5'].inputs.text, /camera pull back/);
  assert.equal(graph['7'].inputs.image, 'up.png');
  assert.equal(graph['8'].inputs.width, 480);
  assert.equal(graph['8'].inputs.height, 832);
  assert.equal(graph['8'].inputs.length, 61);
  assert.ok(Number.isInteger(graph['9'].inputs.seed));
  assert.deepEqual(progress.map(p => p.attempt), [1, 2, 2]);
  assert.equal(progress.at(-1).percent, 100);
  assert.ok(pickVideoOutput({ 1: { gifs: [{ filename: 'a.mp4' }] } }));
  assert.equal(pickVideoOutput({ 1: { images: [{ filename: 'a.png' }] } }), null);
});

test('16:9 aspect uses horizontal default dimensions', async () => {
  process.env.COMFYUI_I2V_WORKFLOW = exampleWorkflow;
  respond = url => {
    if (url.endsWith('/upload/image')) return Response.json({ name: 'up.png' });
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'v2' });
    if (url.endsWith('/history/v2')) return Response.json({ v2: { outputs: { 12: { images: [{ filename: 'wide.mp4', type: 'output' }] } } } });
    if (url.includes('/view?')) return new Response(videoBytes);
    throw new Error('unexpected url ' + url);
  };
  const result = await generateI2v(shot, image, { aspect: '16:9' });
  assert.equal(result.width, 832);
  assert.equal(result.height, 480);
});

test('missing workflow, template errors, error status and missing video are rejected', async () => {
  delete process.env.COMFYUI_I2V_WORKFLOW;
  await assert.rejects(() => generateI2v(shot, image, {}), /COMFYUI_I2V_WORKFLOW/);

  const bad = path.join(temp, 'bad-workflow.json');
  fs.writeFileSync(bad, JSON.stringify({ 1: { inputs: { text: '{{prompt}}' } } }));
  await assert.rejects(() => generateI2v(shot, image, { workflow: bad }), /\{\{image1\}\}/);

  process.env.COMFYUI_I2V_WORKFLOW = exampleWorkflow;
  respond = url => {
    if (url.endsWith('/upload/image')) return Response.json({ name: 'up.png' });
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'v3' });
    if (url.endsWith('/history/v3')) return Response.json({ v3: { status: { status_str: 'error' } } });
    throw new Error('unexpected url ' + url);
  };
  await assert.rejects(() => generateI2v(shot, image, { aspect: '9:16' }), /실행에 실패/);

  respond = url => {
    if (url.endsWith('/upload/image')) return Response.json({ name: 'up.png' });
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'v4' });
    if (url.endsWith('/history/v4')) return Response.json({ v4: { outputs: { 12: { images: [{ filename: 'still.png' }] } } } });
    throw new Error('unexpected url ' + url);
  };
  await assert.rejects(() => generateI2v(shot, image, { aspect: '9:16' }), /영상 출력/);
});
