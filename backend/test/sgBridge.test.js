const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const script = path.join(root, 'scripts/sg_bridge.py');
const fixture = path.join(root, 'fixtures/rabbit_bathroom_7.json');
const python = process.env.PYTHON || 'python3';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-sgbridge-'));
const after = () => fs.rmSync(temp, { recursive: true, force: true });
process.on('exit', after);

const run = args => spawnSync(python, [script, ...args], { encoding: 'utf8' });

test('7-shot fixture validates and round-trips through a StoryGen project with diff 0', () => {
  const valid = run(['validate', fixture]);
  assert.equal(valid.status, 0, valid.stderr || valid.stdout);
  assert.match(valid.stdout, /valid/);
  const trip = run(['roundtrip', fixture]);
  assert.equal(trip.status, 0, trip.stderr || trip.stdout);
  assert.match(trip.stdout, /diff 0/);
  const projectOut = path.join(temp, 'project.json');
  const toProject = run(['to-project', fixture, '-o', projectOut]);
  assert.equal(toProject.status, 0, toProject.stderr);
  const project = JSON.parse(fs.readFileSync(projectOut, 'utf8'));
  assert.equal(project.version, 2);
  assert.equal(project.aspect, '9:16');
  assert.equal(project.storyboard.length, 7);
  assert.equal(project.storyboard[4].visual.kind, 'split');
  const back = run(['to-bridge', projectOut]);
  assert.equal(back.status, 0, back.stderr);
  assert.deepEqual(JSON.parse(back.stdout), JSON.parse(fs.readFileSync(fixture, 'utf8')));
});

test('16:9 longform bridge round-trips and derived start/end are recomputed', () => {
  const fixtureDoc = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const wide = structuredClone(fixtureDoc);
  wide.project.aspect = '16:9';
  wide.project.width = 1920;
  wide.project.height = 1080;
  const widePath = path.join(temp, 'wide.json');
  fs.writeFileSync(widePath, JSON.stringify(wide));
  const trip = run(['roundtrip', widePath]);
  assert.equal(trip.status, 0, trip.stderr || trip.stdout);
  assert.match(trip.stdout, /diff 0/);
});

test('invalid dimensions, durations and non-hold modes are rejected', () => {
  const fixtureDoc = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const badDims = structuredClone(fixtureDoc);
  badDims.project.width = 1920;
  badDims.project.height = 1080;
  const badDimsPath = path.join(temp, 'bad_dims.json');
  fs.writeFileSync(badDimsPath, JSON.stringify(badDims));
  assert.notEqual(run(['validate', badDimsPath]).status, 0);
  assert.notEqual(run(['to-project', badDimsPath]).status, 0);

  const badDuration = structuredClone(fixtureDoc);
  badDuration.shots[0].duration = 3.3;
  badDuration.project.duration_s = 35.3;
  const badDurationPath = path.join(temp, 'bad_duration.json');
  fs.writeFileSync(badDurationPath, JSON.stringify(badDuration));
  assert.notEqual(run(['validate', badDurationPath]).status, 0);

  const badMode = structuredClone(fixtureDoc);
  badMode.shots[0].mode = 'flow';
  const badModePath = path.join(temp, 'bad_mode.json');
  fs.writeFileSync(badModePath, JSON.stringify(badMode));
  assert.notEqual(run(['validate', badModePath]).status, 0);
});

// ---------------------------------------------------------- Phase 4: news

const newsFixture = path.join(root, 'fixtures/nasdaq_20261218.bridge.json');

test('nasdaq news fixture validates and round-trips in the Python bridge', () => {
  const valid = run(['validate', newsFixture]);
  assert.equal(valid.status, 0, valid.stderr || valid.stdout);
  const trip = run(['roundtrip', newsFixture]);
  assert.equal(trip.status, 0, trip.stderr || trip.stdout);
  assert.match(trip.stdout, /diff 0/);
  const out = path.join(temp, 'nasdaq_project.json');
  const toProject = run(['to-project', newsFixture, '-o', out]);
  assert.equal(toProject.status, 0, toProject.stderr);
  const project = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(project.template, 'news');
  assert.equal(project.news.brand, '숫자로 읽는 세상');
  assert.equal(project.storyboard[3].news.photo, 'real');
  const back = run(['to-bridge', out]);
  assert.equal(back.status, 0, back.stderr);
  assert.deepEqual(JSON.parse(back.stdout), JSON.parse(fs.readFileSync(newsFixture, 'utf8')));
});

test('the Python bridge rejects news blocks under the cartoon template', () => {
  const doc = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  doc.shots[0].news = { headline: '카툰에는 뉴스판이 없다' };
  const badPath = path.join(temp, 'cartoon_with_news.json');
  fs.writeFileSync(badPath, JSON.stringify(doc));
  const result = run(['validate', badPath]);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /template/);
});
