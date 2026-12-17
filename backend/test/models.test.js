const { test } = require('node:test');
const assert = require('node:assert/strict');

for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_|XAI_)/.test(key)) delete process.env[key];
}
const { models } = require('../src/services/models');
const providers = require('../src/services/videoProviders');

test('zero-cost defaults are comfyui image, local video and manual text', () => {
  const current = models();
  assert.equal(current.imageProvider, 'comfyui');
  assert.equal(current.imageAvailable, false);
  assert.equal(current.videoProvider, 'local');
  assert.equal(current.video, 'ffmpeg');
  assert.equal(current.review, null);
  assert.equal(current.llmProvider, 'manual');
  const settings = providers.settings();
  assert.equal(settings.provider, 'local');
  assert.equal(settings.supported, true);
  assert.equal(settings.ready, true);
});

test('paid keys alone never auto-switch image or video providers to MiniMax', () => {
  process.env.MINIMAX_API_KEY = 'mock-minimax';
  process.env.GEMINI_API_KEY = 'mock-gemini';
  try {
    const current = models();
    assert.equal(current.imageProvider, 'comfyui');
    assert.equal(current.videoProvider, 'local');
    assert.equal(providers.settings().provider, 'local');
  } finally {
    delete process.env.MINIMAX_API_KEY;
    delete process.env.GEMINI_API_KEY;
  }
});

test('explicit provider env still selects paid providers when the operator opts in', () => {
  process.env.MINIMAX_API_KEY = 'mock';
  process.env.IMAGE_PROVIDER = 'minimax';
  process.env.VIDEO_PROVIDER = 'minimax';
  try {
    const current = models();
    assert.equal(current.imageProvider, 'minimax');
    assert.equal(current.imageAvailable, true);
    assert.equal(current.videoProvider, 'minimax');
    assert.equal(providers.settings().provider, 'minimax');
  } finally {
    delete process.env.MINIMAX_API_KEY;
    delete process.env.IMAGE_PROVIDER;
    delete process.env.VIDEO_PROVIDER;
  }
});
