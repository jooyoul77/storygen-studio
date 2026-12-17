const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-comfy-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.COMFYUI_POLL_MS = '1';
process.env.COMFYUI_MAX_ATTEMPTS = '5';
process.env.COMFYUI_TIMEOUT_MS = '15000';

const undici = require('undici');
const originalFetch = undici.fetch;
let respond;
const requests = [];
undici.fetch = async (url, options) => {
  requests.push({ url: String(url), options });
  return respond(String(url), options);
};
const { comfyImage } = require('../src/services/comfyImage');
const bytes = fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot1.jpg'));
let workflowSeq = 0;
const writeWorkflow = template => {
  const file = path.join(temp, 'workflow_' + (++workflowSeq) + '.json');
  fs.writeFileSync(file, JSON.stringify(template));
  return file;
};

before(() => { respond = () => { throw new Error('unexpected'); }; });
after(() => {
  undici.fetch = originalFetch;
  fs.rmSync(temp, { recursive: true, force: true });
});

function setupHappyPath(promptId = 'job1') {
  let historyCalls = 0;
  respond = (url) => {
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: promptId });
    if (url.endsWith('/history/' + promptId)) {
      historyCalls++;
      if (historyCalls === 1) return Response.json({});
      return Response.json({ [promptId]: { outputs: { 2: { images: [{ filename: 'out.png', type: 'output' }] } } } });
    }
    if (url.includes('/view?')) return new Response(bytes);
    throw new Error('unexpected url ' + url);
  };
}

test('aspect placeholders resolve to 9:16 1080x1920 and poll progress is reported', async () => {
  process.env.COMFYUI_WORKFLOW = writeWorkflow({
    1: { inputs: { text: '{{prompt}}', seed: '{{seed}}', aspect: '{{aspect}}', width: '{{width}}', height: '{{height}}' } },
  });
  setupHappyPath('job1');
  const progress = [];
  const result = await comfyImage('hi {prompt}', [], { aspect: '9:16', onProgress: e => progress.push(e) });
  assert.deepEqual(result, bytes);
  const promptCall = requests.find(r => r.url.endsWith('/prompt'));
  const inputs = JSON.parse(promptCall.options.body).prompt[1].inputs;
  assert.equal(inputs.aspect, '9:16');
  assert.equal(inputs.width, 1080);
  assert.equal(inputs.height, 1920);
  assert.equal(inputs.text, 'hi {prompt}');
  assert.ok(Number.isInteger(inputs.seed));
  assert.deepEqual(progress.map(p => p.attempt), [1, 2, 2]);
  assert.equal(progress[0].maxAttempts, 5);
  assert.equal(progress.at(-1).percent, 100);
  assert.ok(promptCall.options.signal, 'request must use a timeout signal');
});

test('16:9 project fills horizontal workflow dimensions', async () => {
  process.env.COMFYUI_WORKFLOW = writeWorkflow({
    1: { inputs: { text: '{{prompt}}', aspect: '{{aspect}}', width: '{{width}}', height: '{{height}}' } },
  });
  setupHappyPath('job2');
  await comfyImage('wide', [], { aspect: '16:9' });
  const promptCall = requests.filter(r => r.url.endsWith('/prompt')).at(-1);
  const inputs = JSON.parse(promptCall.options.body).prompt[1].inputs;
  assert.equal(inputs.aspect, '16:9');
  assert.equal(inputs.width, 1920);
  assert.equal(inputs.height, 1080);
});

test('templates without aspect placeholders keep working', async () => {
  process.env.COMFYUI_WORKFLOW = writeWorkflow({
    1: { inputs: { text: '{{prompt}}', seed: '{{seed}}' } },
  });
  setupHappyPath('job3');
  const result = await comfyImage('plain prompt', [], { aspect: '9:16' });
  assert.deepEqual(result, bytes);
  const promptCall = requests.filter(r => r.url.endsWith('/prompt')).at(-1);
  const inputs = JSON.parse(promptCall.options.body).prompt[1].inputs;
  assert.equal(inputs.text, 'plain prompt');
  assert.equal(inputs.width, undefined);
});
