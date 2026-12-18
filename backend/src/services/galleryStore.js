const { compactShot } = require('./assets');
const { db } = require('./db');

db.exec(`
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    shotCount INTEGER NOT NULL,
    storyboard TEXT NOT NULL
  );
`);

// Add style column if it does not exist (idempotent)
const hasStyleColumn = db
  .prepare("PRAGMA table_info(stories)")
  .all()
  .some((row) => row.name === 'style');
if (!hasStyleColumn) {
  db.exec('ALTER TABLE stories ADD COLUMN style TEXT;');
}

// Add videos column if it does not exist (idempotent)
const hasVideosColumn = db
  .prepare("PRAGMA table_info(stories)")
  .all()
  .some((row) => row.name === 'videos');
if (!hasVideosColumn) {
  db.exec('ALTER TABLE stories ADD COLUMN videos TEXT;');
}

// Add aspect column if it does not exist (idempotent)
const hasAspectColumn = db
  .prepare("PRAGMA table_info(stories)")
  .all()
  .some((row) => row.name === 'aspect');
if (!hasAspectColumn) {
  db.exec("ALTER TABLE stories ADD COLUMN aspect TEXT DEFAULT '9:16';");
}

// Phase 4: 굽기 스킬/뉴스판 메타 (idempotent)
const columns = new Set(db.prepare('PRAGMA table_info(stories)').all().map((row) => row.name));
if (!columns.has('template')) {
  db.exec("ALTER TABLE stories ADD COLUMN template TEXT DEFAULT 'cartoon';");
}
if (!columns.has('news')) {
  db.exec('ALTER TABLE stories ADD COLUMN news TEXT;');
}
if (!columns.has('voice')) {
  db.exec('ALTER TABLE stories ADD COLUMN voice TEXT;');
}

const toStory = (row) => ({
  id: row.id,
  title: row.title,
  createdAt: row.createdAt,
  shotCount: row.shotCount,
  storyboard: JSON.parse(row.storyboard || '[]').map(compactShot),
  style: row.style || null,
  videos: JSON.parse(row.videos || '[]'),
  aspect: row.aspect || '9:16',
  template: row.template || 'cartoon',
  news: row.news ? JSON.parse(row.news) : null,
  voice: row.voice ? JSON.parse(row.voice) : null,
});

const getStories = async () => {
  const rows = db.prepare('SELECT * FROM stories ORDER BY datetime(createdAt) DESC').all();
  return rows.map(toStory);
};
exports.getStories = getStories;

const getStory = async id => {
  if (typeof id !== 'string' || !id) return null;
  const row = db.prepare('SELECT * FROM stories WHERE id = ?').get(id);
  return row ? toStory(row) : null;
};
exports.getStory = getStory;

exports.saveStory = async (story) => {
  story.storyboard = story.storyboard.map(compactShot);
  db.prepare(
    `INSERT INTO stories (id, title, createdAt, shotCount, storyboard, style, videos, aspect, template, news, voice)
     VALUES (@id, @title, @createdAt, @shotCount, @storyboard, @style, @videos, @aspect, @template, @news, @voice)
     ON CONFLICT(id) DO UPDATE SET
       title=excluded.title,
       createdAt=excluded.createdAt,
       shotCount=excluded.shotCount,
       storyboard=excluded.storyboard,
       style=excluded.style,
       videos=excluded.videos,
       aspect=excluded.aspect,
       template=excluded.template,
       news=excluded.news,
       voice=excluded.voice`
  ).run({
    id: story.id,
    title: story.title,
    createdAt: story.createdAt,
    shotCount: story.shotCount,
    storyboard: JSON.stringify(story.storyboard || []),
    style: story.style || null,
    videos: JSON.stringify(story.videos || []),
    aspect: story.aspect || '9:16',
    template: story.template || 'cartoon',
    news: story.news ? JSON.stringify(story.news) : null,
    voice: story.voice ? JSON.stringify(story.voice) : null,
  });
  return story;
};

exports.deleteStory = async (id) => {
  db.prepare('DELETE FROM stories WHERE id = ?').run(id);
  return await getStories();
};
