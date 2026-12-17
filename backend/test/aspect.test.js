const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ASPECTS, DEFAULT_ASPECT, isValidAspect, normalizeAspect, dimensionsFor, aspectCss } = require('../src/services/aspect');

test('default aspect is 9:16 shorts with 1080x1920 dimensions', () => {
  assert.equal(DEFAULT_ASPECT, '9:16');
  assert.deepEqual(dimensionsFor(), { width: 1080, height: 1920 });
  assert.deepEqual(dimensionsFor('9:16'), { width: 1080, height: 1920 });
  assert.equal(isValidAspect('9:16'), true);
  assert.equal(aspectCss('9:16'), '9 / 16');
});

test('16:9 longform aspect resolves to 1920x1080', () => {
  assert.deepEqual(dimensionsFor('16:9'), { width: 1920, height: 1080 });
  assert.equal(isValidAspect('16:9'), true);
  assert.equal(aspectCss('16:9'), '16 / 9');
  assert.equal(ASPECTS['16:9'].width, 1920);
});

test('unsupported aspect is rejected', () => {
  assert.equal(isValidAspect('4:3'), false);
  assert.equal(normalizeAspect(''), '9:16');
  assert.equal(normalizeAspect(null), '9:16');
  assert.throws(() => normalizeAspect('4:3'), /화면 비율/);
  assert.throws(() => dimensionsFor('1:1'), /화면 비율/);
});
