const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-sian-'));
process.env.STORYGEN_DATA_DIR = temp;
process.env.SIAN_EXPORT_DIR = path.join(temp, 'exports');
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_|GROQ_|NVIDIA_|EXAONE_)/.test(key)) delete process.env[key];
}
const candidates = [process.env.SHORT_MAKER_TEST_DIR, path.join(root, '../repo-short-maker'), path.join(root, '../shorts-maker'), path.join(root, '../short-maker')].filter(Boolean);
const shortMaker = candidates.find(dir => fs.existsSync(path.join(dir, 'scripts/sian_to_video.py')));
if (shortMaker) process.env.SHORT_MAKER_DIR = path.resolve(shortMaker);

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/rabbit_bathroom_7.json'), 'utf8'));
const { buildSianExport, writeSianExport, exportRoot } = require('../src/services/sianExport');
const { bridgeToProject } = require('../src/services/bridgeContract');
const app = require('../src/app');
const dbModule = require('../src/services/db');
let server;
let api;

before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  api = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});
const post = (route, data) => fetch(api + route, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

test('fixture bridge exports seven shots, timed overlays, split visual and kit hash paths', () => {
  assert.ok(shortMaker, 'short-maker checkout is required for studio_kit hash resolution');
  const result = buildSianExport({ bridge: fixture });
  const { manifest, shotsDoc, overlaysDoc, visualsDoc } = result;
  assert.equal(shotsDoc.shots.length, 7);
  assert.deepEqual(shotsDoc.shots.map(s => s.id), ['shot_01', 'shot_02', 'shot_03', 'shot_04', 'shot_05', 'shot_06', 'shot_07']);
  assert.deepEqual(shotsDoc.shots.map(s => s.start), [0, 3, 7, 12, 16, 22, 28]);
  assert.deepEqual(shotsDoc.shots.map(s => s.end), [3, 7, 12, 16, 22, 28, 35]);
  assert.equal(shotsDoc.shots[0].beat, 'hook');
  assert.equal(shotsDoc.shots[4].beat, 'proof');
  assert.equal(shotsDoc.shots[6].beat, 'cta');
  assert.equal(shotsDoc.shots[0].framing, 'WS');
  assert.equal(shotsDoc.shots[0].motion, 'push_in');
  assert.equal(shotsDoc.shots[1].motion, 'handheld');
  assert.equal(shotsDoc.shots[0].on_screen_text, 'text_01');
  assert.equal(shotsDoc.project.duration_s, 35);

  assert.equal(overlaysDoc.overlays.length, 7);
  const second = overlaysDoc.overlays[1];
  assert.equal(second.shot_id, 'shot_02');
  assert.equal(second.content, '어…? 여기 또 곰팡이가…');
  assert.equal(second.emphasis, '곰팡이');
  assert.ok(second.enter.at >= 3 && second.enter.at < 7);
  assert.ok(second.exit.at <= 7 && second.exit.at > second.enter.at);
  assert.equal(overlaysDoc.overlays[0].size, 'display');
  assert.equal(overlaysDoc.overlays[0].position, 'center');

  assert.equal(visualsDoc.shots.shot_01.image, 'assets/studio_kit/sets/kr_entrance_curtain_27/plate.png');
  assert.equal(visualsDoc.shots.shot_04.image, 'assets/studio_kit/props/homsuta_mold_gel_26/product.png');
  assert.equal(visualsDoc.shots.shot_05.split.length, 2);
  assert.deepEqual(visualsDoc.shots.shot_05.labels, ['전', '후']);
  assert.equal(visualsDoc.shots.shot_05.split[0], 'assets/studio_kit/sets/kr_bathroom_01/before.png');
  assert.ok(manifest.unresolved.includes('kr_bathroom_01/before.png'));
  assert.equal(manifest.assetPaths['60f7b978a600641ad44b9ce8d013e00c9409d3f9f647593804c6628a5f55a789.png'].source, 'studio_kit');
  assert.equal(manifest.assetPaths['60f7b978a600641ad44b9ce8d013e00c9409d3f9f647593804c6628a5f55a789.png'].exists, true);
  assert.equal(manifest.assetPaths['3ef157ad6be026a3ea65639f4c211df5efd853d38fcb6bc7bd0ed4103c135f1b.png'].path, 'assets/studio_kit/characters/mini_rabbit/sheet.png');

  assert.equal(manifest.files.shots, path.join(manifest.outDir, 'shots.json'));
  assert.ok(manifest.command.script.endsWith(path.join('scripts', 'sian_to_video.py')));
  const args = manifest.command.args;
  for (const [flag, value] of [['--width', '1080'], ['--height', '1920'], ['--fps', '30'], ['--motion', 'still'], ['--max-i2v', '0']]) {
    assert.equal(args[args.indexOf(flag) + 1], value, flag);
  }
  assert.match(manifest.command.shell, /sian_to_video\.py/);
});

test('i2v motion sets camera/i2v_prompt and switches command to auto with max-i2v count', () => {
  const doc = structuredClone(fixture);
  doc.shots[0].motion = { kind: 'i2v', i2v_prompt: 'rabbit slowly turns to the sink' };
  doc.shots[5].motion = { kind: 'i2v', preset: 'pull_out', i2v_prompt: 'water splash' };
  const { manifest, visualsDoc, shotsDoc } = buildSianExport({ bridge: doc });
  assert.equal(visualsDoc.shots.shot_01.i2v_prompt, 'rabbit slowly turns to the sink');
  assert.equal(visualsDoc.shots.shot_06.i2v_prompt, 'water splash');
  assert.equal(shotsDoc.shots[5].motion, 'pull_out');
  const args = manifest.command.args;
  assert.equal(args[args.indexOf('--motion') + 1], 'auto');
  assert.equal(args[args.indexOf('--max-i2v') + 1], '2');
});

test('project input and bridge input produce identical sian documents', () => {
  const project = bridgeToProject(fixture);
  const fromProject = buildSianExport({ project });
  const fromBridge = buildSianExport({ bridge: fixture });
  assert.deepEqual(fromProject.shotsDoc, fromBridge.shotsDoc);
  assert.deepEqual(fromProject.overlaysDoc, fromBridge.overlaysDoc);
  assert.deepEqual(fromProject.visualsDoc, fromBridge.visualsDoc);
  assert.equal(fromProject.manifest.slug, fromBridge.manifest.slug);
});

test('written export passes sian_to_video.py dry-run when split assets are supplied', { skip: !shortMaker }, () => {
  const beforeFile = path.join(temp, 'before.png');
  const afterFile = path.join(temp, 'after.png');
  fs.writeFileSync(beforeFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(afterFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]));
  const outDir = path.join(exportRoot(), 'dryrun-fixture');
  const result = buildSianExport({
    bridge: fixture, outDir,
    assetPaths: { 'kr_bathroom_01/before.png': beforeFile, 'kr_bathroom_01/after.png': afterFile },
  });
  writeSianExport(result);
  for (const [key, file] of Object.entries(result.manifest.files)) {
    if (key === 'report') continue; // report는 렌더가 끝나야 생긴다
    assert.ok(fs.existsSync(file), file);
  }
  assert.equal(result.manifest.files.report, path.join(result.manifest.command.renderDir,
    result.manifest.slug + '_report.json'));
  assert.equal(result.manifest.command.args[result.manifest.command.args.indexOf('--json-out') + 1],
    result.manifest.files.report);
  assert.equal(result.manifest.unresolved.length, 0);
  const script = path.join(shortMaker, 'scripts/sian_to_video.py');
  const run = spawnSync('python3', [script, '--shots', result.manifest.files.shots,
    '--overlays', result.manifest.files.overlays, '--visuals', result.manifest.files.visuals,
    '--dry-run'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const start = run.stdout.indexOf('{');
  const report = JSON.parse(run.stdout.slice(start));
  assert.equal(report.ok, true);
  assert.deepEqual(report.missing, []);
  assert.equal(report.shots.length, 7);
});

test('API export-sian writes files, enforces export root, and rejects invalid input', async () => {
  const imported = await (await post('/bridge/import', { bridge: fixture })).json();
  const res = await post('/bridge/export-sian', { project: imported.project });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.written, true);
  assert.ok(body.manifest.outDir.startsWith(exportRoot()));
  for (const [key, file] of Object.entries(body.manifest.files)) {
    if (key === 'report') continue; // report는 렌더가 끝나야 생긴다
    assert.ok(fs.existsSync(file), file);
  }
  assert.equal(body.shotsDoc.shots.length, 7);

  const outside = await post('/bridge/export-sian', { project: imported.project, outDir: path.join(temp, '..', 'escape') });
  assert.equal(outside.status, 400);
  assert.match((await outside.json()).error, /SIAN_EXPORT_DIR/);

  const invalid = await post('/bridge/export-sian', {});
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /project|bridge/);

  const dry = await post('/bridge/export-sian', { project: imported.project, write: false });
  const dryBody = await dry.json();
  assert.equal(dryBody.written, false);
  assert.equal(dryBody.manifest.outDir.startsWith(exportRoot()), true);
});

test('API export-sian accepts projectId from the gallery', async () => {
  const imported = await (await post('/bridge/import', { bridge: fixture })).json();
  const saved = await (await post('/gallery', {
    title: imported.project.title, storyboard: imported.project.storyboard,
    style: imported.project.style, aspect: imported.project.aspect, videos: [],
  })).json();
  const res = await post('/bridge/export-sian', { projectId: saved.story.id });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.shotsDoc.project.title, '미니토끼 욕실 곰팡이 젤');
  assert.equal(body.overlaysDoc.overlays.length, 7);
  const missing = await post('/bridge/export-sian', { projectId: 'no-such-project' });
  assert.equal(missing.status, 404);
});

test('CLI exportSian.js writes bundle from bridge file and prints manifest', () => {
  const out = path.join(temp, 'cli-out');
  const run = spawnSync(process.execPath, [path.join(root, 'backend/scripts/exportSian.js'),
    path.join(root, 'fixtures/rabbit_bathroom_7.json'), '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const manifest = JSON.parse(run.stdout);
  assert.equal(manifest.schema, 'sian_export_manifest_v1');
  assert.equal(manifest.outDir, out);
  for (const name of ['shots.json', 'text-overlays.json', 'visuals.json', 'export-manifest.json']) {
    assert.ok(fs.existsSync(path.join(out, name)), name);
  }
});
