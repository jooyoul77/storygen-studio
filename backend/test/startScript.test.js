const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('start_studio.ps1 checks Node 22, installs deps, verifies ffmpeg, starts 3005/5180, tails logs', () => {
  const ps1 = read('start_studio.ps1');
  assert.match(ps1, /node --version/i);
  assert.match(ps1, /-lt 22/);
  assert.match(ps1, /npm ci/);
  assert.match(ps1, /FFMPEG_PATH/);
  assert.match(ps1, /127\.0\.0\.1:3005/);
  assert.match(ps1, /127\.0\.0\.1:5180/);
  assert.match(ps1, /STORYGEN_DATA_DIR/);
  assert.match(ps1, /VITE_API_BASE_URL/);
  assert.match(ps1, /Get-Content[^\n]*-Tail 20/);
  assert.match(ps1, /exit 1/);
  assert.match(ps1, /Start-Process\s+'http:\/\/127\.0\.0\.1:5180'/);
  const bat = read('start_studio.bat');
  assert.match(bat, /start_studio\.ps1/);
  assert.match(bat, /ExecutionPolicy Bypass/);
  assert.match(bat, /exit \/b %ERRORLEVEL%/);
});

test('backend/.env.example ships zero-cost defaults with blank paid keys', () => {
  const env = read('backend/.env.example');
  const map = Object.fromEntries(env.split(/\r?\n/)
    .filter(line => line.trim() && !line.trim().startsWith('#') && line.includes('='))
    .map(line => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }));
  assert.equal(map.LLM_PROVIDER, 'free_chain');
  assert.equal(map.IMAGE_PROVIDER, 'comfyui');
  assert.equal(map.VIDEO_PROVIDER, 'local');
  assert.equal(map.TTS_PROVIDER, 'off');
  assert.equal(map.VIDEO_CONCURRENCY, '1');
  for (const key of ['GEMINI_API_KEY', 'MINIMAX_API_KEY', 'VERTEX_PROJECT_ID', 'XAI_API_KEY', 'GROQ_API_KEY', 'NVIDIA_API_KEY', 'EXAONE_API_KEY']) {
    assert.equal(map[key], '', key + ' must be blank in the example env');
  }
  assert.match(map.VITE_API_BASE_URL, /^http:\/\/127\.0\.0\.1:3005\/api$/);
});
