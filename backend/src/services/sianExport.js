// StoryGen 프로젝트/브리지 → short-maker `sian_to_video.py` 입력 3종 + manifest.
// 계약: sian_to_video.py는 shots.json(컷 목록), text-overlays.json(자막 PNG), visuals.json(컷별 그림)을
// --shots/--overlays/--visuals 로 받는다. 상대 경로는 short-maker 루트 기준, 절대 경로는 그대로 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { validateBridge, projectToBridge } = require('./bridgeContract');
const { ASPECTS, normalizeAspect } = require('./aspect');
const { dataDir, assetDir } = require('./assets');

const MANIFEST_SCHEMA = 'sian_export_manifest_v1';
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const ASSET_ID = /^[a-f0-9]{64}\.(png|jpeg|webp)$/;
const SCALE_FRAMING = { wide: 'WS', medium: 'MS', close: 'CU', detail: 'ECU' };
const CAMERA_BY_PRESET = { push_in: 'push_in', pull_out: 'pull_out', pan_lr: 'pan_right', shake: 'handheld' };
const kitIndexCache = new Map();

function repoRoot() {
  return path.resolve(__dirname, '../../..');
}

function defaultShortMakerDir() {
  return process.env.SHORT_MAKER_DIR
    ? path.resolve(process.env.SHORT_MAKER_DIR)
    : path.resolve(repoRoot(), '..', 'shorts-maker');
}

function exportRoot() {
  return path.resolve(process.env.SIAN_EXPORT_DIR || path.join(dataDir, 'sian-exports'));
}

function toPosix(value) {
  return String(value).split(path.sep).join('/');
}

function slugify(value) {
  const raw = String(value || 'storygen_project').trim();
  const safe = raw.replace(/[^\w.\-가-힣]+/g, '_').replace(/^_+|_+$/g, '');
  return (safe || 'storygen_project').slice(0, 80);
}

function archiveExtension(file) {
  const lower = file.toLowerCase();
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.webp')) return 'webp';
  return 'jpeg';
}

/** studio_kit 폴더의 이미지 SHA-256 → 절대 경로 인덱스. 같은 폴더는 한 번만 스캔한다. */
function buildKitIndex(dir) {
  const key = path.resolve(dir);
  if (kitIndexCache.has(key)) return kitIndexCache.get(key);
  const index = new Map();
  const walk = folder => {
    if (!fs.existsSync(folder)) return;
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile() || !IMAGE_EXT.test(entry.name)) continue;
      const digest = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      const ext = archiveExtension(entry.name);
      index.set(digest + '.' + ext, full);
      index.set(digest + '.jpg', full);
      index.set(digest, full);
    }
  };
  walk(key);
  kitIndexCache.set(key, index);
  return index;
}

function pathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function toSianPath(absFile, shortDir) {
  const resolved = path.resolve(absFile);
  if (pathInside(shortDir, resolved)) return toPosix(path.relative(shortDir, resolved));
  return toPosix(resolved);
}

function makeResolver({ assetPaths = {}, shortDir, kitDir, storygenAssetDir = assetDir }) {
  const kitIndex = buildKitIndex(kitDir);
  const explicit = assetPaths && typeof assetPaths === 'object' ? assetPaths : {};
  const resolveExplicit = value => {
    if (typeof value !== 'string' || !value.trim()) return null;
    const candidate = path.isAbsolute(value) ? value : path.resolve(shortDir, value);
    return path.resolve(candidate);
  };
  return function resolveAssetId(assetId) {
    const given = resolveExplicit(explicit[assetId]);
    if (given) {
      return { input: assetId, path: toSianPath(given, shortDir), absolute: given,
        exists: fs.existsSync(given), source: 'explicit' };
    }
    if (ASSET_ID.test(assetId)) {
      const local = path.join(storygenAssetDir, assetId);
      if (fs.existsSync(local)) {
        return { input: assetId, path: toSianPath(local, shortDir), absolute: local, exists: true, source: 'storygen_assets' };
      }
    }
    const hit = kitIndex.get(assetId);
    if (hit) {
      return { input: assetId, path: toSianPath(hit, shortDir), absolute: hit, exists: true, source: 'studio_kit' };
    }
    return { input: assetId, path: assetId, absolute: null, exists: false, source: 'missing' };
  };
}

function resolveVisualFile(file, resolver, { explicit = {}, shortDir, kitDir }) {
  const key = String(file || '');
  const given = explicit[key];
  if (typeof given === 'string' && given.trim()) {
    const candidate = path.isAbsolute(given) ? given : path.resolve(shortDir, given);
    return { path: toSianPath(candidate, shortDir), absolute: candidate, exists: fs.existsSync(candidate), source: 'explicit' };
  }
  const candidates = [
    path.isAbsolute(key) ? key : null,
    path.join(kitDir, key),
    path.join(kitDir, 'sets', key),
    path.join(shortDir, key),
    path.join(shortDir, 'assets', 'studio_kit', 'sets', key),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { path: toSianPath(candidate, shortDir), absolute: candidate, exists: true, source: 'studio_kit' };
    }
  }
  if (ASSET_ID.test(key)) {
    const hit = resolver(key);
    if (hit.exists) return hit;
  }
  return { path: 'assets/studio_kit/sets/' + toPosix(key), absolute: null, exists: false, source: 'missing' };
}

function inferBeat(index, count, visual) {
  if (index === 0) return 'hook';
  if (index === count - 1) return 'cta';
  if (visual && visual.kind === 'split') return 'proof';
  if (index === 1) return 'pain';
  return index < count / 2 ? 'pain' : 'solution';
}

function cameraFor(motion) {
  if (!motion || typeof motion !== 'object' || motion.kind === 'still') return 'static';
  return CAMERA_BY_PRESET[motion.preset] || 'push_in';
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function quoteArg(value) {
  const text = String(value);
  return /[\s"]/.test(text) ? '"' + text.replaceAll('"', '\\"') + '"' : text;
}

function shellJoin(argv) {
  return argv.map(quoteArg).join(' ');
}

/**
 * project 또는 bridge → sian 입력 문서 4종(메모리).
 * @returns {{manifest:object, shotsDoc:object, overlaysDoc:object, visualsDoc:object}}
 */
function buildSianExport({ project, bridge, outDir, assetPaths, shortMakerDir, studioKitDir } = {}) {
  let docBridge;
  if (bridge) {
    const errors = validateBridge(bridge);
    if (errors.length) throw new Error('브리지 계약 검증 실패: ' + errors.join('; '));
    docBridge = bridge;
  } else if (project) {
    docBridge = projectToBridge(project);
  } else {
    throw new Error('project 또는 bridge가 필요합니다');
  }

  const meta = docBridge.project;
  const aspect = normalizeAspect(meta.aspect);
  const dims = ASPECTS[aspect];
  const fps = Number(meta.fps) || 30;
  const slug = slugify(meta.slug && meta.slug !== 'storygen_project' ? meta.slug : (meta.title || meta.slug));
  const shortDir = path.resolve(shortMakerDir || defaultShortMakerDir());
  const kitDir = path.resolve(studioKitDir || process.env.STUDIO_KIT_DIR || path.join(shortDir, 'assets', 'studio_kit'));
  const explicit = assetPaths && typeof assetPaths === 'object' && !Array.isArray(assetPaths) ? assetPaths : {};
  const resolver = makeResolver({ assetPaths: explicit, shortDir, kitDir });
  const assetManifest = {};
  const unresolved = [];
  const record = (input, resolved) => {
    const key = String(input);
    if (!assetManifest[key]) {
      assetManifest[key] = { path: resolved.path, exists: resolved.exists, source: resolved.source };
      if (!resolved.exists) unresolved.push(key);
    }
    return resolved;
  };

  const targetDir = path.resolve(outDir || path.join(exportRoot(), slug));
  const renderDir = path.join(targetDir, 'render');
  const reportFile = path.join(renderDir, slug + '_report.json');
  const shots = [];
  const overlays = [];
  const visuals = {};
  const count = docBridge.shots.length;
  let cursor = 0;

  docBridge.shots.forEach((shot, index) => {
    const id = 'shot_' + String(index + 1).padStart(2, '0');
    const duration = round2(shot.duration);
    const start = round2(cursor);
    const end = round2(cursor + duration);
    cursor = end;
    const motion = shot.motion && typeof shot.motion === 'object' ? shot.motion : { kind: 'still' };
    const visual = shot.visual && typeof shot.visual === 'object' ? shot.visual : { kind: 'still' };
    const subtitle = shot.subtitle && typeof shot.subtitle.text === 'string' && shot.subtitle.text.trim()
      ? shot.subtitle : null;
    const beat = inferBeat(index, count, visual);
    for (const ref of Array.isArray(shot.references) ? shot.references : []) {
      if (ref && ref.assetId) record(ref.assetId, resolver(String(ref.assetId)));
    }
    const camera = cameraFor(motion);
    const spec = { camera };
    if (motion.kind === 'i2v' || motion.i2v_prompt) {
      spec.i2v_prompt = String(motion.i2v_prompt || shot.prompt || shot.description || '');
    }
    if (visual.kind === 'split') {
      const files = Array.isArray(visual.files) ? visual.files : [];
      spec.split = files.map(file => record(file, resolveVisualFile(file, resolver, { explicit, shortDir, kitDir })).path);
      spec.labels = Array.isArray(visual.labels) ? visual.labels.map(String) : [];
    } else if (visual.kind === 'clip') {
      const file = String(visual.file || '');
      spec.clip = record(file, resolveVisualFile(file, resolver, { explicit, shortDir, kitDir })).path;
    } else {
      const assetId = shot.still?.assetId || shot.assetId;
      if (assetId) {
        spec.image = record(assetId, resolver(String(assetId))).path;
      } else {
        unresolved.push(id + ':still');
      }
    }
    visuals[id] = spec;

    const sianShot = {
      id,
      beat,
      start,
      end,
      duration,
      framing: SCALE_FRAMING[shot.scale] || 'MS',
      angle: 'eye-level',
      motion: camera,
      subject: shot.description || shot.prompt || '',
      vo: shot.line || (subtitle ? subtitle.text : ''),
      sfx: Array.isArray(shot.sfx) ? shot.sfx.join(', ') : '',
      scene: shot.scene || '',
    };

    if (subtitle) {
      const overlayId = 'text_' + String(index + 1).padStart(2, '0');
      sianShot.on_screen_text = overlayId;
      const text = String(subtitle.text).slice(0, 120);
      overlays.push({
        id: overlayId,
        shot_id: id,
        content: text,
        font: 'Jua Regular 400',
        size: index === 0 ? 'display' : text.length > 20 ? 'body' : 'headline',
        weight: index === 0 ? 'black' : 'bold',
        color: index === 0 || index === count - 1 ? '#E1683C' : '#2E2A26',
        position: index === 0 ? 'center' : 'lower-third',
        enter: { at: round2(start + Math.min(0.2, duration * 0.1)), animation: 'hard-cut' },
        exit: { at: round2(end - Math.min(0.1, duration * 0.05)), animation: 'hard-cut' },
        kicker: '',
        emphasis: Array.isArray(subtitle.emphasis) ? subtitle.emphasis.join(' ') : '',
      });
    }
    shots.push(sianShot);
  });

  const shotsDoc = {
    version: '1.2',
    meta: {
      generator: 'storygen-studio/phase2-export-sian',
      slug, title: meta.title, aspect, width: dims.width, height: dims.height, fps,
      brand: meta.brand || '',
    },
    project: { title: meta.title, duration_s: meta.duration_s, aspect, framework: 'storygen-bridge' },
    series_lock: {
      character: meta.character_lock || '',
      environment: meta.style_lock || '',
      lighting: '',
      color_grade: '',
    },
    shots,
  };
  const overlaysDoc = { version: '1.0', overlays };
  const visualsDoc = {
    version: '1.0',
    note: 'StoryGen export-sian: 컷별 그림 경로(short-maker 루트 기준 상대 경로 또는 절대 경로)',
    shots: visuals,
  };

  const i2vCount = docBridge.shots.filter(shot => shot.motion && shot.motion.kind === 'i2v').length;
  const motionMode = i2vCount > 0 ? 'auto' : 'still';
  const files = {
    shots: path.join(targetDir, 'shots.json'),
    overlays: path.join(targetDir, 'text-overlays.json'),
    visuals: path.join(targetDir, 'visuals.json'),
    manifest: path.join(targetDir, 'export-manifest.json'),
    report: reportFile,
  };
  const script = path.join(shortDir, 'scripts', 'sian_to_video.py');
  const python = process.env.SIAN_PYTHON || 'python';
  const args = [
    '--shots', files.shots,
    '--overlays', files.overlays,
    '--visuals', files.visuals,
    '--out-dir', renderDir,
    '--name', slug,
    '--width', String(dims.width),
    '--height', String(dims.height),
    '--fps', String(fps),
    '--motion', motionMode,
    '--max-i2v', String(i2vCount),
    '--json-out', reportFile,
  ];
  const manifest = {
    schema: MANIFEST_SCHEMA,
    createdAt: new Date().toISOString(),
    slug,
    title: meta.title,
    aspect,
    width: dims.width,
    height: dims.height,
    fps,
    duration_s: meta.duration_s,
    outDir: targetDir,
    files,
    shots: shots.length,
    overlays: overlays.length,
    assetPaths: assetManifest,
    unresolved,
    command: {
      python,
      script,
      args,
      renderDir,
      argv: [python, script, ...args],
      shell: [python, script, ...args].map(quoteArg).join(' '),
    },
  };
  return { manifest, shotsDoc, overlaysDoc, visualsDoc };
}

/** 결과를 디스크에 쓴다. 파일 4개(shots/overlays/visuals/manifest). */
function writeSianExport(result) {
  const { manifest, shotsDoc, overlaysDoc, visualsDoc } = result;
  fs.mkdirSync(manifest.outDir, { recursive: true });
  const write = (file, doc) => fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  write(manifest.files.shots, shotsDoc);
  write(manifest.files.overlays, overlaysDoc);
  write(manifest.files.visuals, visualsDoc);
  write(manifest.files.manifest, manifest);
  return result;
}

module.exports = {
  MANIFEST_SCHEMA,
  buildSianExport,
  writeSianExport,
  exportRoot,
  slugify,
  defaultShortMakerDir,
  buildKitIndex,
  toSianPath,
  inferBeat,
  cameraFor,
  pathInside,
  makeResolver,
  resolveVisualFile,
};
