const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixturePath = path.join(__dirname, '../../fixtures/rabbit_bathroom_7.json');
const projectModule = path.join(__dirname, '../../frontend/src/project.js');

test('cleanShot preserves bridge extension fields from the 7-shot fixture', async () => {
  const { cleanShot, cleanProjectMeta } = await import('file://' + projectModule);
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const board = fixture.shots.map((shot, i) => cleanShot(shot, i, fixture.shots));
  assert.equal(board.length, 7);
  assert.deepEqual(board.map(s => s.duration), [3, 4, 5, 4, 6, 6, 7]);
  const first = board[0];
  assert.deepEqual(first.motion, { kind: 'kenburns', preset: 'push_in' });
  assert.deepEqual(first.subtitle, { text: '휴… 오늘도 힘들다', emphasis: ['힘들다'] });
  assert.deepEqual(first.sfx, ['door_close', 'sigh']);
  assert.deepEqual(first.visual, { kind: 'still' });
  assert.equal(first.still.assetId, fixture.shots[0].still.assetId);
  assert.equal(first.still.source, 'studio_kit');
  assert.equal(first.references[0].slot, 'S1');
  assert.equal(first.references[0].id, 'mini_rabbit');
  assert.equal(first.references[1].kind, 'scene');
  const split = board[4];
  assert.equal(split.visual.kind, 'split');
  assert.deepEqual(split.visual.labels, ['전', '후']);
  assert.deepEqual(split.visual.files, ['kr_bathroom_01/before.png', 'kr_bathroom_01/after.png']);
  const meta = cleanProjectMeta(fixture.project);
  assert.equal(meta.aspect, '9:16');
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  assert.equal(meta.fps, 30);
  assert.equal(meta.slug, 'rabbit_bathroom_mold_v1');
  assert.equal(meta.brand, 'living');
});

test('cleanShot accepts float durations and drops untrusted fields', async () => {
  const { cleanShot, cleanProjectMeta, isValidDuration } = await import('file://' + projectModule);
  const base = {
    mode: 'hold', duration: 3.5, description: 'd', prompt: 'p', scene: 's', scale: 'wide',
    speaker: 'narrator', line: 'l', references: [], imageUrl: 'https://evil.invalid/x.png', unknownKey: 'x',
  };
  const cleaned = cleanShot(base, 0, [base]);
  assert.equal(cleaned.duration, 3.5);
  assert.equal(cleaned.imageUrl, undefined);
  assert.equal(cleaned.unknownKey, undefined);
  assert.equal(isValidDuration(3.5), true);
  assert.equal(isValidDuration(3.3), false);
  assert.equal(isValidDuration(16), false);
  assert.equal(isValidDuration(0.5), false);
  for (const bad of [3.3, 16, 0.5]) {
    assert.throws(() => cleanShot({ ...base, duration: bad }, 0, [base]), /时长|길이|1~15/);
  }
  assert.throws(() => cleanShot({
    ...base, references: Array.from({ length: 5 }, () => ({ assetId: 'a'.repeat(64) + '.png', kind: 'prop' })),
  }, 0, [base]));
  assert.equal(cleanProjectMeta({ aspect: '16:9' }).width, 1920);
  assert.throws(() => cleanProjectMeta({ aspect: '4:3' }), /화면 비율/);
});
