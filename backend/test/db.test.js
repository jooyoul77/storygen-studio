const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'storygen-db-'));
process.env.STORYGEN_DATA_DIR = temp;
const dbModule = require('../src/services/db');
const gallery = require('../src/services/galleryStore');
const clips = require('../src/services/clipStore');
const videoLogs = require('../src/services/videoLogStore');
const storyboardLogs = require('../src/services/storyboardLogStore');

after(() => {
  dbModule.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

test('four stores share the single db.js connection with WAL enabled', () => {
  const db = dbModule.db;
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  assert.ok(db.pragma('busy_timeout', { simple: true }) >= 5000);
  assert.equal(require('../src/services/db').db, db);
  for (const file of ['galleryStore.js', 'clipStore.js', 'videoLogStore.js', 'storyboardLogStore.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../src/services', file), 'utf8');
    assert.doesNotMatch(source, /new\s+Database\s*\(/, file + ' must not open its own Database');
    assert.match(source, /require\(['"]\.\/db['"]\)/, file + ' must use ./db');
  }
  assert.ok(fs.existsSync(dbModule.dbPath));
});

test('all four stores read and write through the shared connection (CRUD smoke)', async () => {
  const now = new Date().toISOString();
  await gallery.saveStory({
    id: 'story_1', title: '곰팡이 젤', createdAt: now, shotCount: 1,
    storyboard: [{ shot: 1, description: '현관', duration: 3, visual: { kind: 'still' } }],
    style: 'living', videos: [], aspect: '16:9',
  });
  const stories = await gallery.getStories();
  assert.equal(stories[0].id, 'story_1');
  assert.equal(stories[0].aspect, '16:9');
  assert.equal(stories[0].storyboard[0].visual.kind, 'still');

  clips.save({ key: 'clip_key_1', prompt: 'pixel' });
  assert.equal(clips.get('clip_key_1').prompt, 'pixel');

  const videoLogId = videoLogs.createLog([{ shot: 1, description: 'x', prompt: 'y', duration: 3 }]);
  videoLogs.updateLog(videoLogId, { status: 'completed', finalVideoUrl: 'http://x/v.mp4' });
  assert.equal(videoLogs.getLogById(videoLogId).status, 'completed');

  const boardLogId = storyboardLogs.createLog({ sentence: 's', requestedShots: 1, style: 'living', model: 'manual' });
  storyboardLogs.updateLog(boardLogId, { status: 'completed', generatedShots: 1 });
  assert.equal(storyboardLogs.getLogById(boardLogId).generatedShots, 1);
  await gallery.deleteStory('story_1');
  assert.equal((await gallery.getStories()).length, 0);
});
