const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-free-llm-'));
process.env.STORYGEN_DATA_DIR = temp;
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_|OPENROUTER_)/.test(key)) delete process.env[key];
}
process.env.LLM_PROVIDER = 'free_chain';
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';

const freeTextService = require('../src/services/freeTextService');
const llm = require('../src/services/llmService');
const app = require('../src/app');
const dbModule = require('../src/services/db');
let server;
let origin;
const python = process.env.PYTHON || 'python3';

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port + '/api/storyboard/';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
const post = (route, data) => fetch(origin + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

test('generateStructured parses JSON stdout, reports metadata, and rejects bad output/timeouts', async () => {
  const run = async ({ input }) => {
    const payload = JSON.parse(input);
    assert.equal(payload.prompt, 'make shots');
    assert.equal(payload.schemaVersion, '1');
    return {
      stdout: JSON.stringify({
        ok: true, provider: 'groq', model: 'openai/gpt-oss-120b', schemaVersion: '1',
        prompt: payload.prompt, text: '{"shots":[1]}', parsed: { shots: [1] },
        attempts: [{ provider: 'groq', ok: true }], errors: [],
      }),
      stderr: '[free-llm] log only', code: 0,
    };
  };
  const result = await freeTextService.generateStructured({ prompt: 'make shots', schema: { type: 'object' }, run });
  assert.deepEqual(result.parsed, { shots: [1] });
  assert.equal(result.provider, 'groq');
  assert.equal(result.model, 'openai/gpt-oss-120b');
  assert.equal(result.schemaVersion, '1');
  assert.equal(result.prompt, 'make shots');
  assert.equal(result.stderr, '[free-llm] log only');

  await assert.rejects(
    freeTextService.generateStructured({ prompt: 'p', run: async () => ({ stdout: 'not json', stderr: '' }) }),
    /JSON이 아닙니다/,
  );
  await assert.rejects(
    freeTextService.generateStructured({ prompt: 'p', run: async () => ({ stdout: '', stderr: '[free-llm] boom' }) }),
    /빈 출력/,
  );
  await assert.rejects(
    freeTextService.generateStructured({ prompt: 'p', run: async () => ({ stdout: '{}', timedOut: true }) }),
    /타임아웃/,
  );
  await assert.rejects(
    freeTextService.generateStructured({
      prompt: 'p', run: async () => ({ stdout: JSON.stringify({ ok: false, errors: ['groq: HTTP 429', 'nvidia: no key'] }) }),
    }),
    /무료 텍스트 체인 실패/,
  );
});

test('free_llm_chain.py self-test covers regex extraction and response_format retry', () => {
  const result = spawnSync(python, [path.join(root, 'scripts/free_llm_chain.py'), '--self-test'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /self-test ok/);
});

test('successful chain result feeds storyboard validation and records metadata', async t => {
  const parsed = { shots: [
    { scene: '욕실', scale: 'medium', description: '토끼가 문을 연다', prompt: 'rabbit opens door', motion: 'Dolly in slowly', duration: 3.5, mode: 'cut', speaker: 'narrator', line: '안녕' },
    { scene: '욕실', scale: 'close', description: '곰팡이를 본다', prompt: 'rabbit sees mold', motion: 'Hold still', duration: 4.5, mode: 'cut', speaker: 'narrator', line: '어?' },
  ] };
  t.mock.method(freeTextService, 'generateStructured', async () => ({
    parsed, text: JSON.stringify(parsed), provider: 'groq', model: 'openai/gpt-120b', schemaVersion: '1',
    prompt: 'prompt', attempts: [{ provider: 'groq', ok: true }], errors: [], stderr: '',
  }));
  const res = await post('generate', { sentence: '토끼가 욕실에 갔다.', shotCount: 2, planOnly: true });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'draft');
  assert.equal(body.storyboard.length, 2);
  assert.equal(body.storyboard[0].duration, 3.5);
  assert.equal(body.llmMeta.provider, 'groq');
  assert.equal(body.llmMeta.model, 'openai/gpt-120b');
  assert.equal(body.llmMeta.schemaVersion, '1');
});

test('chain failure falls back to manual when line count matches, otherwise 502, and manual never calls chain', async t => {
  const chain = t.mock.method(freeTextService, 'generateStructured', async () => {
    throw new Error('무료 텍스트 체인 실패: groq: HTTP 429');
  });
  const script = '현관으로 들어옴|narrator|휴 오늘도 힘들다\n욕실에서 곰팡이 발견|narrator|어? 또 곰팡이';
  const ok = await post('generate', { sentence: script, shotCount: 2, planOnly: true });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.fallback, 'manual');
  assert.equal(body.status, 'draft');
  assert.equal(body.storyboard[0].line, '휴 오늘도 힘들다');
  assert.equal(body.storyboard[1].line, '어? 또 곰팡이');
  assert.equal(chain.mock.callCount(), 1);

  const prose = await post('generate', { sentence: '짧은 이야기 하나', shotCount: 2, planOnly: true });
  assert.equal(prose.status, 502);
  assert.match((await prose.json()).error, /무료 텍스트 체인 실패/);
  assert.equal(chain.mock.callCount(), 2);

  const manual = await post('generate', { sentence: script, shotCount: 2, planOnly: true, manual: true });
  assert.equal(manual.status, 200);
  assert.equal((await manual.json()).storyboard.length, 2);
  assert.equal(chain.mock.callCount(), 2, 'manual request must not invoke the free chain');
  assert.equal(llm.getConfiguredTextModel('fallback'), 'free_chain');
});
