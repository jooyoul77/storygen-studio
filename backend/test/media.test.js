const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-media-'));
process.env.STORYGEN_DATA_DIR = temp;
for (const key of Object.keys(process.env)) {
  if (/^(MINIMAX_|GEMINI_|VERTEX_|LLM_|IMAGE_|VIDEO_|COMFYUI_)/.test(key)) delete process.env[key];
}
const { storeImage, videoDir, publicUrl } = require('../src/services/assets');
const media = require('../src/services/media');
const asset = storeImage(fs.readFileSync(path.join(__dirname, '../../frontend/public/images/shot1.jpg')));

after(() => fs.rmSync(temp, { recursive: true, force: true }));

const framePixelsAt = (file, seconds) => execFileSync(media.ffmpeg, [
  '-nostdin', '-loglevel', 'error', '-ss', String(seconds), '-i', file,
  '-frames:v', '1', '-vf', 'scale=270:480', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
]);
const meanAbsDiff = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
};

test('hold renders 9:16 1080x1920 30fps within duration tolerance', async () => {
  const out = path.join(videoDir, 'clip_hold_9x16.mp4');
  await media.hold(asset.assetId, 3, out, { aspect: '9:16' });
  const info = await media.probe(out);
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  assert.ok(Math.abs(info.duration - 3) <= 0.35, 'duration ' + info.duration);
  assert.match(info.video, /30 fps/);
});

test('hold renders 16:9 1920x1080 when longform aspect is selected', async () => {
  const out = path.join(videoDir, 'clip_hold_16x9.mp4');
  await media.hold(asset.assetId, 2, out, { aspect: '16:9' });
  const info = await media.probe(out);
  assert.equal(info.width, 1920);
  assert.equal(info.height, 1080);
  assert.ok(Math.abs(info.duration - 2) <= 0.35, 'duration ' + info.duration);
});

test('kenburns push_in moves the frame compared with a static hold clip', async () => {
  const still = path.join(videoDir, 'clip_still_cmp.mp4');
  const zoom = path.join(videoDir, 'clip_kenburns_cmp.mp4');
  await media.hold(asset.assetId, 2, still, { aspect: '9:16' });
  await media.hold(asset.assetId, 2, zoom, { aspect: '9:16', motion: { kind: 'kenburns', preset: 'push_in' } });
  const zoomInfo = await media.probe(zoom);
  assert.equal(zoomInfo.width, 1080);
  assert.equal(zoomInfo.height, 1920);
  const staticDiff = meanAbsDiff(framePixelsAt(still, 0.05), framePixelsAt(still, 1.8));
  const zoomDiff = meanAbsDiff(framePixelsAt(zoom, 0.05), framePixelsAt(zoom, 1.8));
  assert.ok(staticDiff < 1, 'static hold should stay almost unchanged: ' + staticDiff);
  assert.ok(zoomDiff > 5, 'kenburns should visibly change frames: ' + zoomDiff);
  assert.ok(zoomDiff > staticDiff * 10);
});

test('stitchVideos combines clip files and normalizes concat list paths', async () => {
  const a = path.join(videoDir, 'clip_stitch_a.mp4');
  const b = path.join(videoDir, 'clip_stitch_b.mp4');
  await media.hold(asset.assetId, 1, a, { aspect: '9:16' });
  await media.hold(asset.assetId, 1, b, { aspect: '9:16' });
  const url = await media.stitchVideos([
    publicUrl('videos', 'clip_stitch_a.mp4'),
    publicUrl('videos', 'clip_stitch_b.mp4'),
  ]);
  const file = path.join(videoDir, path.basename(url));
  const info = await media.probe(file);
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  assert.ok(Math.abs(info.duration - 2) <= 0.5, 'stitched duration ' + info.duration);
});
