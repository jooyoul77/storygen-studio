const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  validateBridge, bridgeToProject, projectToBridge, canonical,
} = require('../src/services/bridgeContract');

const root = path.join(__dirname, '../..');
const fixturePath = path.join(root, 'fixtures/rabbit_bathroom_7.json');
const fixture = () => JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

test('7-shot fixture converts to project and back with canonical diff 0', () => {
  const doc = fixture();
  assert.deepEqual(validateBridge(doc), []);
  const project = bridgeToProject(doc);
  assert.equal(project.version, 2);
  assert.equal(project.aspect, '9:16');
  assert.equal(project.width, 1080);
  assert.equal(project.height, 1920);
  assert.equal(project.storyboard.length, 7);
  assert.deepEqual(project.storyboard.map(s => s.duration), [3, 4, 5, 4, 6, 6, 7]);
  assert.equal(project.storyboard[3].still.source, 'studio_kit');
  assert.equal(project.storyboard[4].visual.kind, 'split');
  assert.equal(project.storyboard[0].motion.kind, 'kenburns');
  const back = projectToBridge(project);
  assert.equal(canonical(back), canonical(doc));
});

test('JS bridge conversion matches sg_bridge.py project output', () => {
  const doc = fixture();
  const script = path.join(root, 'scripts/sg_bridge.py');
  const result = spawnSync(process.env.PYTHON || 'python3', [script, 'to-project', fixturePath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(bridgeToProject(doc), JSON.parse(result.stdout));
});

test('16:9 longform project round-trips', () => {
  const doc = fixture();
  doc.project.aspect = '16:9';
  doc.project.width = 1920;
  doc.project.height = 1080;
  assert.deepEqual(validateBridge(doc), []);
  const back = projectToBridge(bridgeToProject(doc));
  assert.equal(canonical(back), canonical(doc));
  const project = bridgeToProject(doc);
  assert.equal(project.width, 1920);
  assert.equal(project.height, 1080);
});

test('invalid aspect, dimensions, duration sum, duration step and mode are rejected', () => {
  const wrongDims = fixture();
  wrongDims.project.width = 1920;
  wrongDims.project.height = 1080;
  assert.ok(validateBridge(wrongDims).some(e => /1080x1920|1920|치수|aspect|여야/.test(e)));

  const badAspect = fixture();
  badAspect.project.aspect = '4:3';
  assert.ok(validateBridge(badAspect).some(e => /aspect/.test(e)));

  const badSum = fixture();
  badSum.project.duration_s = 34.5;
  assert.ok(validateBridge(badSum).some(e => /duration_s/.test(e)));

  const badStep = fixture();
  badStep.shots[0].duration = 3.3;
  assert.ok(validateBridge(badStep).some(e => /duration/.test(e)));

  const badMode = fixture();
  badMode.shots[0].mode = 'flow';
  assert.ok(validateBridge(badMode).some(e => /mode/.test(e)));

  const tooManyRefs = fixture();
  tooManyRefs.shots[0].references = Array.from({ length: 5 }, (_, i) => ({
    slot: 'S1', kind: 'prop', id: 'p' + i, assetId: 'a'.repeat(64) + '.png',
  }));
  assert.ok(validateBridge(tooManyRefs).some(e => /references/.test(e)));
});

// ---------------------------------------------------------- Phase 4: news

const newsFixturePath = path.join(root, 'fixtures/nasdaq_20261218.bridge.json');
const newsFixture = () => JSON.parse(fs.readFileSync(newsFixturePath, 'utf8'));

test('news fixture declares template/news blocks and round-trips with diff 0', () => {
  const doc = newsFixture();
  assert.deepEqual(validateBridge(doc), []);
  assert.equal(doc.project.template, 'news');
  const project = bridgeToProject(doc);
  assert.equal(project.template, 'news');
  assert.equal(project.news.kicker, '미국증시 마감');
  assert.equal(project.storyboard[0].news.stats[0].value, '24,384.68');
  assert.equal(project.storyboard[2].news.chart.kind, 'bar');
  assert.equal(project.storyboard[3].news.photo, 'real');
  assert.equal(canonical(projectToBridge(project)), canonical(doc));
});

test('JS news conversion matches sg_bridge.py output', () => {
  const script = path.join(root, 'scripts/sg_bridge.py');
  const result = spawnSync(process.env.PYTHON || 'python3', [script, 'to-project', newsFixturePath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(bridgeToProject(newsFixture()), JSON.parse(result.stdout));
});

test('news blocks are rejected without the news template and news template needs news blocks', () => {
  const wrongTemplate = newsFixture();
  delete wrongTemplate.project.template;
  assert.ok(validateBridge(wrongTemplate).some(e => /template/.test(e) && /news/.test(e)));

  const emptyNews = newsFixture();
  delete emptyNews.project.news;
  for (const shot of emptyNews.shots) delete shot.news;
  assert.ok(validateBridge(emptyNews).some(e => /news 블록|news block/.test(e)));
});

test('news stat count, chart points, tone and photo values are validated', () => {
  const tooManyStats = newsFixture();
  tooManyStats.shots[0].news.stats = Array.from({ length: 5 }, (_v, i) => ({ label: 'L' + i, value: 'V' + i }));
  assert.ok(validateBridge(tooManyStats).some(e => /stats/.test(e)));

  const onePoint = newsFixture();
  onePoint.shots[2].news.chart.series = [{ label: '하루', value: 20.41 }];
  assert.ok(validateBridge(onePoint).some(e => /series/.test(e)));

  const badTone = newsFixture();
  badTone.shots[0].news.stats[0].tone = 'sideways';
  assert.ok(validateBridge(badTone).some(e => /tone/.test(e)));

  const badPhoto = newsFixture();
  badPhoto.shots[3].news.photo = 'video';
  assert.ok(validateBridge(badPhoto).some(e => /photo/.test(e)));
});
