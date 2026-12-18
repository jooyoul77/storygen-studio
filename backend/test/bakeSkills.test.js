// Phase 4: 굽기 스킬 레지스트리·뉴스 props·관대한 등록·스킬 카탈로그 검증.
// 실제 Remotion/GPU 없이 mock `remotion` 실행 파일과 임시 폴더만 쓴다.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-skills-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
process.env.LLM_PROVIDER = 'manual';
process.env.IMAGE_PROVIDER = 'comfyui';
process.env.VIDEO_PROVIDER = 'local';

const registry = require('../src/services/bakeSkills/registry');
const bakeSkills = require('../src/services/bakeSkills');
const bakeReport = require('../src/services/bakeReport');
const newsProps = require('../src/services/bakeSkills/newsProps');
const news = require('../src/services/bakeSkills/news');
const bake = require('../src/services/bake');
const app = require('../src/app');
const dbModule = require('../src/services/db');
const progress = require('../src/services/progress');

const nasdaqPath = path.join(root, 'fixtures/nasdaq_20261218.bridge.json');
const nasdaq = () => JSON.parse(fs.readFileSync(nasdaqPath, 'utf8'));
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

function makeNewsShortMaker() {
  const dir = path.join(temp, 'news-short-maker');
  const remotion = path.join(dir, 'studio/fusion/remotion');
  fs.mkdirSync(path.join(remotion, 'src'), { recursive: true });
  fs.writeFileSync(path.join(remotion, 'package.json'), JSON.stringify({ name: 'mock-remotion', private: true }));
  fs.writeFileSync(path.join(remotion, 'src/index.ts'), '// mock entry\n');
  fs.writeFileSync(path.join(remotion, 'src/Root.tsx'), '<Composition id="StoryGenNews" />\n');
  // mock remotion: `remotion render <entry> <composition> <out> ...` → out 경로에 MP4를 쓴다.
  const bin = path.join(temp, 'mock-remotion.sh');
  fs.writeFileSync(bin, [
    '#!/bin/sh',
    'OUT="$5"',
    'mkdir -p "$(dirname "$OUT")"',
    'printf "렌더 시작 %s\\n" "$4"',
    'printf "프레임 100/1800\\n"',
    'printf "mock-news-mp4" > "$OUT"',
    'printf "최종 완료: %s\\n" "$OUT"',
    'exit 0',
    '',
  ].join('\n'));
  fs.chmodSync(bin, 0o755);
  return { dir, remotion, bin };
}

// ---------------------------------------------------------------- registry

test('registry resolves the default cartoon skill and the news skill by template', () => {
  assert.equal(bakeSkills.resolveSkill({}).id, 'cartoon');
  assert.equal(bakeSkills.resolveSkill({ template: 'cartoon' }).id, 'cartoon');
  assert.equal(bakeSkills.resolveSkill({ template: 'news' }).id, 'news');
  assert.equal(bakeSkills.resolveSkill({ skillId: 'news' }).id, 'news');
  assert.throws(() => bakeSkills.resolveSkill({ template: '3d' }), /3d/);
  assert.deepEqual(bakeSkills.listSkills().map(skill => skill.id), ['cartoon', 'news', 'voice_studio']);
});

test('registry rejects invalid, duplicate and incomplete skills', () => {
  const local = registry.createRegistry();
  assert.throws(() => local.registerSkill({ ...bakeSkills.cartoon, id: 'Bad Id' }), /id/);
  assert.throws(() => local.registerSkill({ ...bakeSkills.cartoon, id: 'no_collect', collect: undefined }), /collect/);
  assert.throws(() => local.registerSkill({ ...bakeSkills.cartoon, id: 'no_tpl', templates: [] }), /templates/);
  local.registerSkill({ ...bakeSkills.cartoon, id: 'dummy' });
  assert.throws(() => local.registerSkill({ ...bakeSkills.cartoon, id: 'dummy' }), /이미 등록/);
});

test('a future skill only needs a module, a registration and a template value', () => {
  const local = registry.createRegistry();
  const stub = {
    id: 'three_d',
    label: '3D(스텁)',
    templates: ['3d'],
    aspects: ['16:9'],
    check: () => ({ ok: true }),
    prepare: () => ({ manifest: { outDir: temp, files: {} } }),
    command: () => ({ command: 'true', args: [], cwd: temp }),
    collect: () => ({ ok: true, videoPath: null }),
  };
  local.registerSkill(stub);
  assert.equal(local.resolveSkill({ template: '3d' }).id, 'three_d');
  assert.throws(() => local.resolveSkill({ template: 'news' }), /news/);
});

// ------------------------------------------------------- tolerant registration

test('duration-only gate failure keeps the finished mp4 and warns with the measured seconds', () => {
  const video = path.join(temp, 'partial', 'partial.mp4');
  fs.mkdirSync(path.dirname(video), { recursive: true });
  fs.writeFileSync(video, Buffer.from('finished-mp4'));
  const report = {
    schema: 'sian_report_v1',
    project: { duration_s: 65.0 },
    files: { video, report: path.join(temp, 'partial', 'partial_report.json') },
    gates: {
      G1_plan: { ok: true },
      G2_duration: { ok: false, actual: 59.93, expect: 65.0 },
      G3_audio: { ok: true, codec: 'aac' },
      G4_format: { ok: true, size: '1080x1920' },
      G5_overlays: { ok: true },
      G6_grid: { ok: true },
    },
  };
  const decision = bakeReport.decideSianRegistration({ exitCode: 3, report });
  assert.equal(decision.ok, true);
  assert.equal(decision.videoPath, video);
  assert.equal(decision.bytes, 'finished-mp4'.length);
  assert.ok(decision.warnings.some(line => line.includes('59.93') && line.includes('65')));
});

test('missing or empty video, broken audio/format and G0-only reports are not registered', () => {
  const dir = path.join(temp, 'nogvideo');
  fs.mkdirSync(dir, { recursive: true });
  const gates = { G2_duration: { ok: false, actual: 10, expect: 12 }, G3_audio: { ok: true }, G4_format: { ok: true } };

  const missing = bakeReport.decideSianRegistration({ exitCode: 3,
    report: { files: { video: path.join(dir, 'none.mp4') }, gates } });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /MP4를 찾을 수 없습니다/);

  const empty = path.join(dir, 'empty.mp4');
  fs.writeFileSync(empty, '');
  assert.equal(bakeReport.decideSianRegistration({ exitCode: 3, report: { files: { video: empty }, gates } }).ok, false);

  const video = path.join(dir, 'ok.mp4');
  fs.writeFileSync(video, 'x');
  const noAudio = bakeReport.decideSianRegistration({ exitCode: 3,
    report: { files: { video }, gates: { ...gates, G3_audio: { ok: false } } } });
  assert.equal(noAudio.ok, false);
  assert.match(noAudio.error, /G3_audio/);

  const noFormat = bakeReport.decideSianRegistration({ exitCode: 3,
    report: { files: { video }, gates: { ...gates, G4_format: { ok: false } } } });
  assert.equal(noFormat.ok, false);
  assert.match(noFormat.error, /G4_format/);

  const renderOnly = bakeReport.decideSianRegistration({ exitCode: 1,
    report: { files: { video }, gates: { G0_render: { ok: false, error: 'ffmpeg 실패' } } } });
  assert.equal(renderOnly.ok, false);
  assert.match(renderOnly.error, /ffmpeg 실패/);

  assert.equal(bakeReport.read(path.join(dir, 'missing.json')), null);
  fs.writeFileSync(path.join(dir, 'broken.json'), '{not json');
  assert.equal(bakeReport.read(path.join(dir, 'broken.json')), null);
});

// --------------------------------------------------------------- news props

test('nasdaq bridge becomes a complete news props document', () => {
  const shortMaker = makeNewsShortMaker();
  const { props, staged } = newsProps.build({ bridge: nasdaq(), shortMakerDir: shortMaker.dir, outDir: path.join(temp, 'news-out') });
  assert.equal(props.schema, 'storygen_news_props_v1');
  assert.equal(props.template, 'news');
  assert.equal(props.format.aspect, '9:16');
  assert.equal(props.format.width, 1080);
  assert.equal(props.format.height, 1920);
  assert.equal(props.format.duration_s, 65);
  assert.equal(props.format.frames, Math.round(65 * 30));
  assert.equal(props.shots.length, 7);
  // 컷 프레임이 타임라인을 빈틈없이 채운다
  assert.deepEqual(props.shots[0].frames, [0, 390]);
  assert.deepEqual(props.shots[6].frames, [1785, 1950]);
  for (let i = 1; i < props.shots.length; i += 1) {
    assert.equal(props.shots[i].frames[0], props.shots[i - 1].frames[1]);
  }
  const hook = props.shots[0];
  assert.equal(hook.headline, '간밤 뉴욕증시 대반등');
  assert.equal(hook.stats.length, 3);
  assert.equal(hook.stats[0].value, '24,384.68');
  assert.equal(hook.chart.kind, 'bar');
  assert.equal(props.shots[2].chart.series.length, 2);
  assert.equal(props.shots[3].photo, 'real');
  assert.equal(props.shots[6].headline, '간밤 대반등, 오늘도 이어질까요?');
  assert.equal(props.brand, '숫자로 읽는 세상');
  assert.ok(props.ticker.length >= 3);
  assert.equal(props.audio.muted, true);
  assert.equal(Array.isArray(staged), true);
  // 레이아웃은 화면 안에 들어온다
  for (const rect of Object.values(props.layout)) {
    if (!Array.isArray(rect)) continue;
    assert.equal(rect.length, 4);
    assert.ok(rect[0] >= 0 && rect[1] >= 0);
    assert.ok(rect[0] + rect[2] <= props.format.width);
    assert.ok(rect[1] + rect[3] <= props.format.height);
  }
});

test('news props validate against docs/specs/news_props_v1.schema.json', { skip: !hasJsonschema() }, () => {
  const shortMaker = makeNewsShortMaker();
  const prepared = news.prepare({ bridge: nasdaq(), shortMakerDir: shortMaker.dir, outDir: path.join(temp, 'news-schema') });
  prepared.write();
  const propsFile = prepared.manifest.files.props;
  assert.ok(fs.existsSync(propsFile));
  const code = [
    'import json, sys',
    'from jsonschema import Draft202012Validator',
    `schema = json.load(open(${JSON.stringify(path.join(root, 'docs/specs/news_props_v1.schema.json'))}, encoding="utf-8"))`,
    `doc = json.load(open(${JSON.stringify(propsFile)}, encoding="utf-8"))`,
    'errors = list(Draft202012Validator(schema).iter_errors(doc))',
    'print("; ".join(sorted(e.message for e in errors)))',
    'sys.exit(1 if errors else 0)',
  ].join('\n');
  const run = spawnSync(process.env.PYTHON || 'python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('news skill refuses cartoon projects and requires a remotion project', () => {
  const shortMaker = makeNewsShortMaker();
  assert.throws(() => newsProps.build({ bridge: JSON.parse(fs.readFileSync(path.join(root, 'fixtures/rabbit_bathroom_7.json'), 'utf8')), shortMakerDir: shortMaker.dir }),
    /news/);
  assert.throws(() => news.check({ shortMakerDir: temp }), /studio\/fusion\/remotion/);
  assert.throws(() => news.check({}), /SHORT_MAKER_DIR/);
  const checked = news.check({ shortMakerDir: shortMaker.dir });
  assert.equal(checked.composition, 'StoryGenNews');
  assert.deepEqual(checked.warnings, []);
});

test('news render command targets the remotion project and props file', () => {
  const shortMaker = makeNewsShortMaker();
  const prepared = news.prepare({ bridge: nasdaq(), shortMakerDir: shortMaker.dir, outDir: path.join(temp, 'news-cmd') });
  const spec = news.command(prepared.manifest, { options: { concurrency: '25%' } });
  assert.equal(spec.cwd, shortMaker.remotion);
  assert.equal(spec.args[0], 'remotion');
  assert.equal(spec.args[1], 'render');
  assert.equal(spec.args[2], 'src/index.ts');
  assert.equal(spec.args[3], 'StoryGenNews');
  assert.match(spec.args[4], /render\/sian_20261218_nasdaq\.mp4$/);
  assert.ok(spec.args.some(arg => arg === '--props=' + prepared.manifest.files.props));
  assert.ok(spec.args.includes('--concurrency=25%'));
  assert.ok(spec.args.includes('--muted'));
  prepared.write();
  assert.ok(fs.existsSync(prepared.manifest.files.props));
  const written = JSON.parse(fs.readFileSync(prepared.manifest.files.props, 'utf8'));
  assert.equal(written.renderer.composition, 'StoryGenNews');
});

// ----------------------------------------------------- end-to-end news bake

test('a news project bakes through the news skill and registers the mp4 with skill news', async () => {
  const shortMaker = makeNewsShortMaker();
  const previous = {
    shortMaker: process.env.SHORT_MAKER_DIR,
    bin: process.env.REMOTION_BIN,
    composition: process.env.NEWS_COMPOSITION,
  };
  process.env.SHORT_MAKER_DIR = shortMaker.dir;
  process.env.REMOTION_BIN = shortMaker.bin;
  delete process.env.NEWS_COMPOSITION;
  progress.reset();
  bake.resetRuns();
  try {
    const imported = await requestJson('POST', '/bridge/import', { bridge: nasdaq() });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.equal(imported.body.project.template, 'news');
    const saved = await requestJson('POST', '/gallery', {
      title: '나스닥 뉴스 굽기', storyboard: imported.body.project.storyboard,
      style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
      template: imported.body.project.template, news: imported.body.project.news,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.story.template, 'news');
    assert.equal(saved.body.story.news.kicker, '미국증시 마감');

    const started = await requestJson('POST', '/projects/' + saved.body.story.id + '/bake', {});
    assert.equal(started.status, 202, JSON.stringify(started.body));
    const run = await waitRun(saved.body.story.id);
    assert.equal(run.status, 'done', run.error || '');
    assert.equal(run.skill, 'news');
    assert.match(run.video.url, /\/videos\/bake_[a-f0-9]{24}\.mp4$/);
    assert.equal(run.video.skill, 'news');
    assert.ok(fs.existsSync(run.manifest.files.props));
    assert.equal(run.manifest.renderer.composition, 'StoryGenNews');
    const props = JSON.parse(fs.readFileSync(run.manifest.files.props, 'utf8'));
    assert.equal(props.shots.length, 7);
    assert.ok(fs.existsSync(run.manifest.files.report));
    const report = JSON.parse(fs.readFileSync(run.manifest.files.report, 'utf8'));
    assert.equal(report.gates.N1_render.ok, true);
    assert.equal(report.gates.N2_file.ok, true);

    const fetched = await requestJson('GET', '/projects/' + saved.body.story.id);
    assert.equal(fetched.body.story.videos.length, 1);
    assert.equal(fetched.body.story.videos[0].skill, 'news');
    assert.equal(fetched.body.story.videos[0].kind, 'bake');
    assert.ok(fs.existsSync(path.join(temp, 'videos', fetched.body.story.videos[0].file)));
  } finally {
    if (previous.shortMaker === undefined) delete process.env.SHORT_MAKER_DIR;
    else process.env.SHORT_MAKER_DIR = previous.shortMaker;
    if (previous.bin === undefined) delete process.env.REMOTION_BIN;
    else process.env.REMOTION_BIN = previous.bin;
    if (previous.composition === undefined) delete process.env.NEWS_COMPOSITION;
    else process.env.NEWS_COMPOSITION = previous.composition;
  }
});

test('bake with an unknown template is rejected with the available skills', async () => {
  const imported = await requestJson('POST', '/bridge/import', { bridge: nasdaq() });
  const saved = await requestJson('POST', '/gallery', {
    title: '알 수 없는 템플릿', storyboard: imported.body.project.storyboard,
    style: imported.body.project.style, aspect: imported.body.project.aspect, videos: [],
    template: imported.body.project.template, news: imported.body.project.news,
  });
  const started = await requestJson('POST', '/projects/' + saved.body.story.id + '/bake', { template: '3d' });
  assert.equal(started.status, 400);
  assert.match(started.body.error, /3d/);
});

test('GET /api/bake/skills lists every registered skill with readiness', async () => {
  const listed = await requestJson('GET', '/bake/skills');
  assert.equal(listed.status, 200);
  const ids = listed.body.skills.map(skill => skill.id);
  assert.deepEqual(ids, ['cartoon', 'news', 'voice_studio']);
  for (const skill of listed.body.skills) {
    assert.equal(typeof skill.label, 'string');
    assert.ok(Array.isArray(skill.templates));
    assert.equal(typeof skill.ready, 'boolean');
    if (!skill.ready) assert.ok(skill.reason && skill.reason.length > 0);
  }
});

async function waitRun(projectId, timeoutMs = 20000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const { body } = await requestJson('GET', '/projects/' + projectId + '/bake');
    if (body.run && body.run.status !== 'running') return body.run;
    await sleep(10);
  }
  throw new Error('bake run did not finish in time');
}

function hasJsonschema() {
  const run = spawnSync(process.env.PYTHON || 'python3', ['-c', 'import jsonschema'], { encoding: 'utf8' });
  return run.status === 0;
}

test('news props stage resolved cut images under remotion/public and map them by path', () => {
  const shortMaker = makeNewsShortMaker();
  const image = path.join(temp, 'wall_street.png');
  fs.writeFileSync(image, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const doc = nasdaq();
  const assetId = doc.shots[0].still.assetId;
  const prepared = news.prepare({ bridge: doc, shortMakerDir: shortMaker.dir,
    outDir: path.join(temp, 'news-assets'), assetPaths: { [assetId]: image } });
  prepared.write();
  const props = JSON.parse(fs.readFileSync(prepared.manifest.files.props, 'utf8'));
  const asset = props.shots[0].background.asset;
  assert.match(asset, /^news_sian_20261218_nasdaq\/01_/);
  assert.equal(props.assets[asset], asset);
  assert.ok(fs.existsSync(path.join(shortMaker.remotion, 'public', asset)));
});

test('news skill stops before rendering when Root.tsx lacks the composition', () => {
  const shortMaker = makeNewsShortMaker();
  fs.writeFileSync(path.join(shortMaker.remotion, 'src/Root.tsx'), '<Composition id="FusionVideo" />\n');
  assert.throws(() => news.check({ shortMakerDir: shortMaker.dir }), /StoryGenNews/);
  assert.throws(() => news.prepare({ bridge: nasdaq(), shortMakerDir: shortMaker.dir, outDir: path.join(temp, 'news-nocomp') }),
    /news_composition_contract/);
});
