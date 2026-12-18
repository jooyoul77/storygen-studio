// Phase 5: voice_studio 스킬 — 스크립트 계약·TTS 백엔드(edge/gptsovits/command)·컷별 실측 싱크 게이트·
// 효과음 라이선스·음성 트랙 등록·news 사전 음성 연동을 mock TTS·mock ffmpeg·mock GPT-SoVITS로 검증한다.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-voice-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_|VOICE_)/.test(key)) delete process.env[key];
}
process.env.LLM_PROVIDER = 'manual';
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';

const voiceStudio = require('../src/services/bakeSkills/voiceStudio');
const bakeSkills = require('../src/services/bakeSkills');
const registry = require('../src/services/bakeSkills/registry');
const newsProps = require('../src/services/bakeSkills/newsProps');
const app = require('../src/app');
const dbModule = require('../src/services/db');

const nasdaqPath = path.join(root, 'fixtures/nasdaq_20261218.bridge.json');
const nasdaq = () => JSON.parse(fs.readFileSync(nasdaqPath, 'utf8'));

// ---------------------------------------------------------------- fixtures

/** 44바이트 헤더 + 16bit mono PCM 사인파. */
function wavBytes(seconds, sampleRate = 48000, amplitude = 6000) {
  const samples = Math.max(1, Math.round(seconds * sampleRate));
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate)), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function pcmDuration(buf) {
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') return size / 2 / 48000;
    offset += 8 + size + (size % 2);
  }
  return 0;
}

function shot(n, duration, line, extra = {}) {
  return {
    shot: n,
    mode: 'hold',
    duration,
    description: '설명 ' + n,
    scene: '1',
    scale: 'medium',
    speaker: 'narrator',
    line,
    motion: { kind: 'still' },
    ...extra,
  };
}

function makeProject(overrides = {}) {
  const storyboard = overrides.storyboard || [
    shot(1, 3, '첫 번째 문장입니다.'),
    shot(2, 2, '두 번째 문장입니다.'),
    shot(3, 1.5, '세 번째 문장입니다.'),
  ];
  return {
    id: overrides.id || 'p_voice',
    title: overrides.title || '음성 테스트',
    createdAt: overrides.createdAt || new Date().toISOString(),
    shotCount: storyboard.length,
    aspect: '9:16',
    template: 'cartoon',
    videos: [],
    storyboard,
    ...overrides,
    storyboard,
  };
}

// ---------------------------------------------------------------- mock 실행 파일

const mocks = path.join(temp, 'mocks');
fs.mkdirSync(mocks, { recursive: true });

const MOCK_TTS = path.join(mocks, 'mock-tts.js');
fs.writeFileSync(MOCK_TTS, String.raw`
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const get = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const out = get('--out');
const index = get('--index');
const plan = JSON.parse(process.env.MOCK_TTS_PLAN || '{}');
const seconds = Number(plan[index] !== undefined ? plan[index] : (plan['*'] || 3));
const sampleRate = 48000;
const samples = Math.max(1, Math.round(seconds * sampleRate));
const data = Buffer.alloc(samples * 2);
for (let i = 0; i < samples; i += 1) data.writeInt16LE(Math.round(5000 * Math.sin(2 * Math.PI * 200 * i / sampleRate)), i * 2);
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([header, data]));
const log = process.env.MOCK_TTS_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ argv, index, out, seconds }) + '\n');
`, 'utf8');

const MOCK_FFMPEG = path.join(mocks, 'mock-ffmpeg.js');
fs.writeFileSync(MOCK_FFMPEG, String.raw`
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const inputAt = argv.indexOf('-i');
const input = inputAt >= 0 ? argv[inputAt + 1] : null;
const nullAt = argv.indexOf('-f');
const measuring = nullAt >= 0 && argv[nullAt + 1] === 'null';
if (measuring) {
  const buf = fs.readFileSync(input);
  let offset = 12; let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') { dataSize = size; break; }
    offset += 8 + size + (size % 2);
  }
  const seconds = dataSize / 2 / 48000;
  const stamp = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), (seconds % 60).toFixed(2)]
    .map((part, i) => i < 2 ? String(part).padStart(2, '0') : String(part).padStart(5, '0')).join(':');
  process.stderr.write('  Duration: ' + stamp + ', bitrate: 768 kb/s\n');
  process.exit(0);
}
const out = argv[argv.length - 1];
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(input, out);
const log = process.env.MOCK_FFMPEG_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ argv }) + '\n');
`, 'utf8');

function launcher(name, script) {
  const file = path.join(mocks, name);
  fs.writeFileSync(file, '#!/bin/sh\nexec "' + process.execPath + '" "' + script + '" "$@"\n', 'utf8');
  fs.chmodSync(file, 0o755);
  return file;
}

const FFMPEG_SH = launcher('mock-ffmpeg.sh', MOCK_FFMPEG);

const MOCK_EDGE = path.join(mocks, 'mock-edge.js');
fs.writeFileSync(MOCK_EDGE, String.raw`
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const get = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const out = get('--write-media');
const text = get('--text') || '';
const plan = JSON.parse(process.env.MOCK_EDGE_PLAN || '{}');
const seconds = Number(plan[text] !== undefined ? plan[text] : (process.env.MOCK_EDGE_SECONDS || 3));
const sampleRate = 48000;
const samples = Math.max(1, Math.round(seconds * sampleRate));
const data = Buffer.alloc(samples * 2);
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32);
header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([header, data]));
const log = process.env.MOCK_EDGE_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ argv, text, seconds }) + '\n');
`, 'utf8');
const EDGE_SH = launcher('mock-edge.sh', MOCK_EDGE);

function ttsCommand() {
  return '"' + process.execPath + '" "' + MOCK_TTS + '" --out {out} --index {index}';
}

async function withEnv(patch, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(patch)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function prepareVoice(project, tag, env = {}) {
  return withEnv(env, () => {
    const prepared = voiceStudio.prepare({
      project,
      outDir: path.join(temp, 'voice-' + tag),
      env: { ...process.env, ...env },
    });
    prepared.write();
    const script = JSON.parse(fs.readFileSync(prepared.manifest.files.script, 'utf8'));
    return { prepared, script };
  });
}

async function runWorker(script, tag, env = {}) {
  const log = [];
  const result = await voiceStudio.runVoice(script, {
    env: { ...process.env, ...env },
    log: line => log.push(String(line)),
  });
  return { result, log, report: JSON.parse(fs.readFileSync(script.output.report, 'utf8')) };
}

// ---------------------------------------------------------------- 스킬 계약

test('voice_studio satisfies the skill contract and resolves by template', () => {
  const local = registry.createRegistry();
  const registered = local.registerSkill(voiceStudio);
  assert.equal(registered.id, 'voice_studio');
  assert.deepEqual(registered.templates, ['voice_studio']);
  assert.equal(local.resolveSkill({ template: 'voice_studio' }).id, 'voice_studio');
  assert.equal(bakeSkills.resolveSkill({ skillId: 'voice_studio' }).id, 'voice_studio');
  assert.deepEqual(bakeSkills.listSkills().map(skill => skill.id), ['cartoon', 'news', 'voice_studio']);
  assert.throws(() => local.registerSkill(voiceStudio), /이미 등록/);
});

test('a news bridge becomes a voice script with cut rows and sfx ids', () => {
  const bridge = nasdaq();
  const prepared = voiceStudio.prepare({ bridge, outDir: path.join(temp, 'voice-nasdaq'), env: { ...process.env } });
  prepared.write();
  const script = JSON.parse(fs.readFileSync(prepared.manifest.files.script, 'utf8'));
  assert.equal(script.schema, 'voice_script_v1');
  assert.equal(script.shots.length, 7);
  assert.equal(script.project.template, 'news');
  assert.equal(script.shots[0].cut_s, bridge.shots[0].duration);
  assert.equal(script.shots[0].text, bridge.shots[0].line);
  assert.equal(script.shots[0].start_s, 0);
  assert.equal(script.shots[0].at_s, 0.15);
  assert.ok(script.shots.some(row => row.sfx.length > 0));
  assert.equal(script.output.dialogue, path.join(temp, 'voice-nasdaq', 'voice', 'dialogue.wav'));
  assert.equal(prepared.manifest.files.report, path.join(temp, 'voice-nasdaq', 'voice_report.json'));
  assert.equal(prepared.manifest.command.args[1], '--run');
  assert.match(prepared.manifest.command.shellLine, /voiceStudio\.js/);
  assert.equal(script.sync_band.min, -0.5);
  assert.equal(script.sync_band.max, 0.3);
});

test('an invalid bridge is rejected before any file is written', () => {
  const bridge = nasdaq();
  bridge.shots[0].duration = 16;
  assert.throws(() => voiceStudio.prepare({ bridge, outDir: path.join(temp, 'voice-bad') }), /duration/);
});

// ---------------------------------------------------------------- 싱크 게이트

test('in-band deltas pass and the dialogue WAV is assembled at cut offsets', async () => {
  const project = makeProject();
  const { script, prepared } = await prepareVoice(project, 'ok', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });
  const { result, log, report } = await runWorker(script, 'ok', {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 3.1, 2: 1.8, 3: 1.6 }),
  });
  assert.equal(result.ok, true, report.shots.map(row => row.message).join(' / '));
  assert.deepEqual(report.shots.map(row => row.measured_s), [3.1, 1.8, 1.6]);
  assert.deepEqual(report.shots.map(row => row.delta_s), [0.1, -0.2, 0.1]);
  assert.equal(report.gates.V2_sync.ok, true);
  assert.equal(report.gates.V1_synth.ok, true);
  assert.equal(report.gates.V5_format.ok, true);
  assert.equal(report.gates.V6_asr.ok, null);
  assert.ok(fs.existsSync(script.output.dialogue));
  const dialogue = fs.readFileSync(script.output.dialogue);
  assert.equal(dialogue.toString('ascii', 0, 4), 'RIFF');
  assert.ok(Math.abs(pcmDuration(dialogue) - 6.5) < 0.01);
  assert.ok(result.duration > 6.4 && result.duration < 6.6);
  assert.ok(log.some(line => line.startsWith('RESULT ')));
  // collect()가 보고서를 읽어 음성 트랙을 돌려준다.
  const collected = voiceStudio.collect({ exitCode: 0, manifest: prepared.manifest });
  assert.equal(collected.ok, true);
  assert.equal(collected.audioPath, script.output.dialogue);
  assert.equal(collected.track.shots.length, 3);
  assert.equal(collected.track.backend, 'command');
});

test('audio longer than the cut fails with a sentence-split instruction and no dialogue', async () => {
  const storyboard = [shot(1, 3, '넘치는 문장입니다.'), shot(2, 2, '두 번째 문장입니다.')];
  const project = makeProject({ storyboard });
  const { script } = await prepareVoice(project, 'long', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });
  const { result, report } = await runWorker(script, 'long', {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 3.5, 2: 2.0 }),
  });
  assert.equal(result.ok, false);
  assert.equal(report.gates.V2_sync.ok, false);
  assert.equal(report.gates.V2_sync.failed.length, 1);
  assert.equal(report.gates.V2_sync.failed[0].resolution, 'split_sentence');
  assert.match(report.gates.V2_sync.failed[0].message, /컷 1/);
  assert.match(report.gates.V2_sync.failed[0].message, /3\.5초 \/ 컷 3초/);
  assert.match(report.gates.V2_sync.failed[0].message, /문장을 2개로 나눠/);
  assert.match(report.gates.V2_sync.failed[0].message, /배속 압축 금지/);
  assert.equal(fs.existsSync(script.output.dialogue), false);
  // 모든 컷을 끝까지 합성해 한 번에 고칠 수 있게 한다.
  assert.equal(report.shots.filter(row => row.status === 'ok').length, 1);
});

test('audio shorter than the cut fails with a tighten instruction', async () => {
  const project = makeProject({ storyboard: [shot(1, 3, '짧은 문장입니다.')] });
  const { script } = await prepareVoice(project, 'short', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });
  const { result, report } = await runWorker(script, 'short', {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 2.3 }),
  });
  assert.equal(result.ok, false);
  assert.equal(report.gates.V2_sync.failed[0].resolution, 'tighten_cut');
  assert.match(report.gates.V2_sync.failed[0].message, /짧습니다/);
  assert.match(report.gates.V2_sync.failed[0].message, /대사를 보강하거나 컷을 줄이세요/);
});

test('no spawned TTS or ffmpeg argument uses atempo or asetrate', async () => {
  const logFile = path.join(temp, 'speed-tts.log');
  const ffmpegLog = path.join(temp, 'speed-ffmpeg.log');
  const project = makeProject({ storyboard: [shot(1, 3, '길이를 맞춥니다.')] });
  const { script } = await prepareVoice(project, 'speedcheck', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });
  await runWorker(script, 'speedcheck', {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 4.1 }),
    MOCK_TTS_LOG: logFile,
    MOCK_FFMPEG_LOG: ffmpegLog,
  });
  const ttsCalls = fs.readFileSync(logFile, 'utf8');
  const ffmpegCalls = fs.readFileSync(ffmpegLog, 'utf8');
  for (const text of [ttsCalls, ffmpegCalls]) {
    assert.doesNotMatch(text, /atempo/);
    assert.doesNotMatch(text, /asetrate/);
  }
});

// ---------------------------------------------------------------- 효과음 라이선스

test('sfx ids resolve to licensed events and non-commercial or unrecorded assets are blocked', async () => {
  const libraryDir = path.join(temp, 'sfx');
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.writeFileSync(path.join(libraryDir, 'whoosh.wav'), wavBytes(0.4));
  fs.writeFileSync(path.join(libraryDir, 'pop.wav'), wavBytes(0.3));
  fs.writeFileSync(path.join(libraryDir, 'bed.wav'), wavBytes(1));
  fs.writeFileSync(path.join(libraryDir, 'unknown.wav'), wavBytes(0.5));
  const libraryFile = path.join(libraryDir, 'sfx_library.json');
  fs.writeFileSync(libraryFile, JSON.stringify({
    schema: 'sfx_library_v1',
    items: [
      { id: 'whoosh', file: 'whoosh.wav', license: 'cc0', source_url: 'https://example.org/whoosh' },
      { id: 'pop', file: 'pop.wav', license: 'local', source_url: 'self-recorded' },
      { id: 'music_bed', file: 'bed.wav', license: 'cc-by-nc', source_url: 'https://example.org/bed' },
      { id: 'unlicensed', file: 'unknown.wav' },
      { id: 'cc_by_no_attr', file: 'unknown.wav', license: 'cc-by' },
    ],
  }, null, 2));
  const project = makeProject({
    storyboard: [shot(1, 3, '효과음 테스트입니다.', { sfx: ['whoosh', 'pop', 'music_bed', 'unlicensed', 'cc_by_no_attr', 'missing_id'] })],
  });
  project.voice = { sfx_library: libraryFile };
  const { script } = await prepareVoice(project, 'sfx', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });

  const ids = script.sfx.planned.map(event => event.id);
  assert.deepEqual(ids, ['whoosh', 'pop']);
  assert.equal(script.sfx.planned[0].license, 'cc0');
  assert.equal(script.sfx.planned[0].at_s, 0.4);
  assert.equal(script.sfx.planned[0].mix_at_s, 0.55);
  assert.equal(script.sfx.planned[1].license, 'local');
  const blockedIds = script.sfx.blocked.map(item => item.id).sort();
  assert.deepEqual(blockedIds, ['cc_by_no_attr', 'missing_id', 'music_bed', 'unlicensed']);
  const reasons = script.sfx.blocked.map(item => item.reason).join(' | ');
  assert.match(reasons, /상업 이용이 금지된 라이선스/);
  assert.match(reasons, /라이선스가 기록되지 않았습니다/);
  assert.match(reasons, /저작자 표시\(attribution\)/);
  assert.match(reasons, /라이브러리에 없는 id/);
});

test('the report carries sfx events, blocked assets and a mix hint', async () => {
  const libraryDir = path.join(temp, 'sfx2');
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.writeFileSync(path.join(libraryDir, 'whoosh.wav'), wavBytes(0.4));
  const libraryFile = path.join(libraryDir, 'sfx_library.json');
  fs.writeFileSync(libraryFile, JSON.stringify({ items: [
    { id: 'whoosh', file: 'whoosh.wav', license: 'cc0' },
    { id: 'bed', file: 'whoosh.wav', license: 'cc-by-nc' },
  ] }));
  const project = makeProject({ storyboard: [shot(1, 3, '효과음 보고서입니다.', { sfx: ['whoosh', 'bed'] })] });
  project.voice = { sfx_library: libraryFile };
  const { script } = await prepareVoice(project, 'sfx-report', { VOICE_TTS_BACKEND: 'command', VOICE_TTS_CMD: ttsCommand() });
  const { result, report } = await runWorker(script, 'sfx-report', {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 3.0 }),
  });
  assert.equal(result.ok, true);
  assert.equal(report.sfx.events.length, 1);
  assert.equal(report.sfx.blocked.length, 1);
  assert.match(report.sfx.mix_hint, /adelay=550\|550/);
  assert.match(report.sfx.mix_hint, /amix=inputs=2/);
  assert.equal(report.gates.V3_sfx_license.ok, true);
  assert.equal(report.gates.V3_sfx_license.blocked, 1);
});

// ---------------------------------------------------------------- 백엔드

test('the edge backend writes through the configured edge-tts binary', async () => {
  const project = makeProject({
    storyboard: [shot(1, 3, '엣지 첫 문장.'), shot(2, 3, '엣지 두 번째.')],
  });
  const env = { VOICE_TTS_BACKEND: 'edge', VOICE_EDGE_TTS_BIN: EDGE_SH };
  const { script, prepared } = await prepareVoice(project, 'edge', env);
  assert.equal(script.backend, 'edge');
  assert.equal(script.shots[0].backend, 'edge');
  const edgeLog = path.join(temp, 'edge.log');
  const { result, report } = await runWorker(script, 'edge', {
    ...env,
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_EDGE_SECONDS: '2.9',
    MOCK_EDGE_LOG: edgeLog,
  });
  assert.equal(result.ok, true, report.shots.map(row => row.message).join(' / '));
  const calls = fs.readFileSync(edgeLog, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].argv[calls[0].argv.indexOf('--voice') + 1], 'ko-KR-SunHiNeural');
  assert.equal(calls[0].argv[calls[0].argv.indexOf('--text') + 1], '엣지 첫 문장.');
  assert.equal(result.ok, true);
  assert.equal(voiceStudio.collect({ exitCode: 0, manifest: prepared.manifest }).ok, true);
});

test('the gptsovits backend posts to the local API with the reference audio', async () => {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      received.push(JSON.parse(body || '{}'));
      const bytes = wavBytes(2.9);
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': String(bytes.length) });
      res.end(bytes);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/tts';
  const refWav = path.join(temp, 'sovits-ref.wav');
  fs.writeFileSync(refWav, wavBytes(5));
  try {
    const project = makeProject({ storyboard: [shot(1, 3, '소비츠 문장입니다.')] });
    project.voice = { profiles: { narrator: { engine: 'gptsovits', ref_wav: refWav, ref_text: '참조 문장', license: 'self' } } };
    const env = { VOICE_GPTSOVITS_URL: url };
    const { script } = await prepareVoice(project, 'sovits', env);
    assert.equal(script.backend, 'gptsovits');
    const { result, report } = await runWorker(script, 'sovits', { ...env, VOICE_FFMPEG_BIN: FFMPEG_SH });
    assert.equal(result.ok, true, report.shots.map(row => row.message).join(' / '));
    assert.equal(received.length, 1);
    assert.equal(received[0].text, '소비츠 문장입니다.');
    assert.equal(received[0].text_lang, 'ko');
    assert.equal(received[0].ref_audio_path, refWav);
    assert.equal(report.backend, 'gptsovits');
    assert.equal(report.shots[0].measured_s, 2.9);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('a gptsovits profile without reference audio stops at check', () => {
  const project = makeProject();
  project.voice = { profiles: { narrator: { engine: 'gptsovits', ref_wav: path.join(temp, 'missing-ref.wav') } } };
  assert.throws(
    () => voiceStudio.check({ project, env: { VOICE_TTS_BACKEND: 'gptsovits' } }),
    /참조 음성을 찾지 못했습니다/,
  );
});

test('command backend without VOICE_TTS_CMD fails with a Korean error', () => {
  assert.throws(
    () => voiceStudio.check({ env: { VOICE_TTS_BACKEND: 'command' } }),
    /VOICE_TTS_CMD/,
  );
  assert.throws(() => voiceStudio.normalizeBackend('whisper'), /지원하지 않는 TTS 백엔드/);
});

// ---------------------------------------------------------------- 보고서·수집

test('collect fails clearly when the voice report is missing', () => {
  const collected = voiceStudio.collect({
    exitCode: 0,
    manifest: { files: { report: path.join(temp, 'no-such-report.json') }, warnings: [] },
  });
  assert.equal(collected.ok, false);
  assert.match(collected.error, /음성 보고서를 찾을 수 없습니다/);
});

test('collect surfaces a missing dialogue file as a failure', () => {
  const reportFile = path.join(temp, 'voice-empty-report.json');
  fs.writeFileSync(reportFile, JSON.stringify({
    schema: 'voice_report_v1',
    dialogue: { file: path.join(temp, 'no-such-dialogue.wav'), duration_s: 3 },
    gates: { V1_synth: { ok: true }, V2_sync: { ok: true }, V5_format: { ok: true } },
    shots: [],
    warnings: [],
  }));
  const collected = voiceStudio.collect({ exitCode: 0, manifest: { files: { report: reportFile }, warnings: [] } });
  assert.equal(collected.ok, false);
  assert.match(collected.error, /음성 결과물을 찾을 수 없습니다/);
});

// ---------------------------------------------------------------- news 사전 음성 연동

test('news props take the registered voice track and stage it under remotion public', () => {
  const shortMaker = path.join(temp, 'news-short-maker');
  const remotion = path.join(shortMaker, 'studio', 'fusion', 'remotion');
  fs.mkdirSync(path.join(remotion, 'public'), { recursive: true });
  const voiceFile = 'a'.repeat(64) + '.wav';
  fs.mkdirSync(path.join(temp, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(temp, 'assets', voiceFile), wavBytes(2));
  const project = {
    id: 'p_news_voice',
    title: '뉴스 음성',
    storyboard: [{ shot: 1, mode: 'hold', duration: 2, description: '뉴스 컷', scene: '1', scale: 'medium',
      speaker: 'narrator', line: '뉴스 문장입니다.', motion: { kind: 'still' }, template: 'news', news: { headline: '헤드라인' } }],
    template: 'news',
    news: { brand: '숫자로 읽는 세상', headline: '헤드라인' },
    voice: { file: voiceFile, url: 'http://localhost:3005/assets/' + voiceFile, duration_s: 2, shots: [], sfx: { events: [], blocked: [] } },
  };
  const built = newsProps.build({ project, shortMakerDir: shortMaker, outDir: path.join(temp, 'news-voice-out') });
  assert.equal(built.props.audio.muted, false);
  assert.equal(built.props.audio.file, 'voice_뉴스_음성/dialogue.wav'.replace('뉴스_음성', built.props.slug));
  assert.equal(built.props.audio.duration_s, 2);
  const stagedVoice = built.staged.find(item => item.kind === 'voice');
  assert.ok(stagedVoice, 'voice staging entry');
  newsProps.stageAssets({ built, shortMakerDir: shortMaker });
  assert.ok(fs.existsSync(path.join(remotion, 'public', built.props.audio.file)));
});

test('news props stay muted when the project has no voice track', () => {
  const built = newsProps.build({ bridge: nasdaq(), shortMakerDir: temp, outDir: path.join(temp, 'news-muted') });
  assert.deepEqual(built.props.audio, { file: null, muted: true });
});

test('the news render command drops --muted when a voice track is attached', () => {
  const newsSkill = require('../src/services/bakeSkills/news');
  const base = {
    renderer: { entry: 'src/index.ts', composition: 'StoryGenNews', cwd: temp },
    files: { props: path.join(temp, 'props.json'), video: path.join(temp, 'out.mp4') },
  };
  const muted = newsSkill.buildCommand({ ...base, props: { audio: { file: null, muted: true } } });
  assert.ok(muted.args.includes('--muted'));
  const voiced = newsSkill.buildCommand({ ...base, props: { audio: { file: 'voice_x/dialogue.wav', muted: false } } });
  assert.ok(!voiced.args.includes('--muted'));
});

// ---------------------------------------------------------------- 굽기 API

let server;
let api;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  api = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const requestJson = async (method, route, data) => {
  const res = await fetch(api + '/api' + route, data === undefined ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitRun(projectId, timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { body } = await requestJson('GET', '/projects/' + projectId + '/bake');
    if (body.run && body.run.status !== 'running') return body.run;
    await sleep(20);
  }
  throw new Error('bake run did not finish in time');
}

async function saveVoiceProject(storyboard, title) {
  const imported = await requestJson('POST', '/bridge/import', { bridge: voiceBridge(storyboard) });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  const saved = await requestJson('POST', '/gallery', {
    title,
    storyboard: imported.body.project.storyboard,
    style: imported.body.project.style,
    aspect: '9:16',
    videos: [],
    template: 'cartoon',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.story.id;
}

/** 3컷 브리지(각 3초) — 음성 굽기 API 검증용. */
function voiceBridge(storyboard) {
  const durations = storyboard.map(row => row.duration);
  const meta = {
    slug: 'voice_api', title: '음성 API 검증', aspect: '9:16', width: 1080, height: 1920, fps: 30,
    duration_s: durations.reduce((sum, value) => sum + value, 0),
  };
  let cursor = 0;
  const shots = storyboard.map((row, index) => {
    const start = cursor;
    cursor = Math.round((cursor + row.duration) * 10) / 10;
    return {
      shot: index + 1,
      duration: row.duration,
      start,
      end: cursor,
      scene: '1',
      scale: 'medium',
      description: row.description || '컷 ' + (index + 1),
      prompt: row.prompt || '테스트 그림',
      motion: { kind: 'still' },
      mode: 'hold',
      speaker: 'narrator',
      line: row.line,
    };
  });
  return { schema: 'shots_bridge_v1', project: meta, shots };
}

test('a voice_studio bake registers a voice track instead of a video', async () => {
  const storyboard = [shot(1, 3, '첫 문장입니다.'), shot(2, 3, '둘째 문장입니다.'), shot(3, 3, '셋째 문장입니다.')];
  const projectId = await saveVoiceProject(storyboard, '음성 굽기 성공');
  const previous = { ...process.env };
  Object.assign(process.env, {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 3.0, 2: 2.8, 3: 3.1 }),
  });
  try {
    const started = await requestJson('POST', '/projects/' + projectId + '/bake', { template: 'voice_studio' });
    assert.equal(started.status, 202, JSON.stringify(started.body));
    const run = await waitRun(projectId);
    assert.equal(run.status, 'done', run.error || '');
    assert.equal(run.skill, 'voice_studio');
    assert.equal(run.voice.skill, 'voice_studio');
    assert.match(run.voice.file, /^[a-f0-9]{64}\.wav$/);
    assert.equal(run.gates.V2_sync.ok, true);

    const fetched = await requestJson('GET', '/projects/' + projectId);
    assert.equal(fetched.body.story.videos.length, 0);
    assert.equal(fetched.body.story.voice.file, run.voice.file);
    assert.equal(fetched.body.story.voice.kind, 'voice');
    assert.equal(fetched.body.story.voice.shots.length, 3);
    assert.ok(fs.existsSync(path.join(temp, 'assets', run.voice.file)));
  } finally {
    for (const key of ['VOICE_TTS_BACKEND', 'VOICE_TTS_CMD', 'VOICE_FFMPEG_BIN', 'MOCK_TTS_PLAN']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('a voice bake that breaks the sync band registers nothing', async () => {
  const storyboard = [shot(1, 3, '너무 긴 문장입니다.'), shot(2, 3, '둘째 문장입니다.')];
  const projectId = await saveVoiceProject(storyboard, '음성 굽기 실패');
  const previous = { ...process.env };
  Object.assign(process.env, {
    VOICE_TTS_BACKEND: 'command',
    VOICE_TTS_CMD: ttsCommand(),
    VOICE_FFMPEG_BIN: FFMPEG_SH,
    MOCK_TTS_PLAN: JSON.stringify({ 1: 3.9, 2: 3.0 }),
  });
  try {
    const started = await requestJson('POST', '/projects/' + projectId + '/bake', { template: 'voice_studio' });
    assert.equal(started.status, 202, JSON.stringify(started.body));
    const run = await waitRun(projectId);
    assert.equal(run.status, 'error');
    assert.match(run.error, /문장을 2개로 나눠/);
    const fetched = await requestJson('GET', '/projects/' + projectId);
    assert.equal(fetched.body.story.video, undefined);
    assert.equal(fetched.body.story.voice, null);
  } finally {
    for (const key of ['VOICE_TTS_BACKEND', 'VOICE_TTS_CMD', 'VOICE_FFMPEG_BIN', 'MOCK_TTS_PLAN']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('GET /api/bake/skills lists voice_studio with its template', async () => {
  await withEnv({ VOICE_TTS_BACKEND: undefined, VOICE_TTS_CMD: undefined }, async () => {
    const listed = await requestJson('GET', '/bake/skills');
    assert.equal(listed.status, 200);
    const voice = listed.body.skills.find(skill => skill.id === 'voice_studio');
    assert.ok(voice, 'voice_studio in catalog');
    assert.deepEqual(voice.templates, ['voice_studio']);
    assert.equal(voice.ready, true);
    assert.ok(voice.warnings.some(warning => /edge-tts/.test(warning)));
  });
});
