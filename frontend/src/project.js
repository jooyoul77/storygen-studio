import { assetUrl, importImage } from './api.js';

const limit = 128 * 1024 * 1024;
const ASPECTS = { '9:16': { width: 1080, height: 1920 }, '16:9': { width: 1920, height: 1080 } };
const MODES = ['cut', 'flow', 'hold', 'reference'];
const SCALES = ['wide', 'medium', 'close', 'detail'];
const text = (value, length = 4000) => typeof value === 'string' ? value.slice(0, length) : '';
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' && /^[a-f0-9]{64}\.(png|jpeg|webp)$/.test(id);

export const isValidDuration = value => typeof value === 'number' && Number.isFinite(value)
  && value >= 1 && value <= 15 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;

export function normalizeAspect(value) {
  if (value === undefined || value === null || value === '') return '9:16';
  if (!Object.hasOwn(ASPECTS, value)) throw new Error('지원하지 않는 화면 비율입니다: ' + value);
  return value;
}

export function cleanMotion(motion) {
  if (isObject(motion)) {
    const kind = ['still', 'kenburns', 'i2v'].includes(motion.kind) ? motion.kind : 'still';
    const out = { kind };
    if (['push_in', 'pull_out', 'pan_lr', 'shake'].includes(motion.preset)) out.preset = motion.preset;
    if (kind === 'kenburns' && !out.preset) out.preset = 'push_in';
    if (typeof motion.i2v_prompt === 'string' && motion.i2v_prompt.trim()) out.i2v_prompt = text(motion.i2v_prompt, 2000);
    return out;
  }
  return text(motion, 4000);
}

function cleanSubtitle(subtitle) {
  if (!isObject(subtitle) || !text(subtitle.text).trim()) return undefined;
  const out = { text: text(subtitle.text, 120) };
  if (Array.isArray(subtitle.emphasis) && subtitle.emphasis.length) {
    out.emphasis = subtitle.emphasis.slice(0, 8).map(x => text(x, 40)).filter(Boolean);
  }
  return out;
}

function cleanSfx(sfx) {
  if (!Array.isArray(sfx)) return undefined;
  const items = sfx.filter(x => typeof x === 'string' && x.trim()).slice(0, 8).map(x => text(x, 80));
  return items.length ? items : undefined;
}

function cleanVisual(visual) {
  if (!isObject(visual)) return undefined;
  if (visual.kind === 'split') {
    if (!Array.isArray(visual.files) || visual.files.length !== 2
        || !Array.isArray(visual.labels) || visual.labels.length !== 2) return undefined;
    return { kind: 'split', files: visual.files.map(f => text(f, 300)), labels: visual.labels.map(l => text(l, 20)) };
  }
  if (visual.kind === 'clip' && text(visual.file).trim()) return { kind: 'clip', file: text(visual.file, 300) };
  if (visual.kind === 'still') return { kind: 'still' };
  return undefined;
}

function cleanStill(still) {
  if (!isObject(still) || !validId(still.assetId)) return undefined;
  return { assetId: still.assetId, source: ['studio_kit', 'upload', 'comfyui'].includes(still.source) ? still.source : 'upload' };
}

// Only copy editable fields. Never request imported URLs or trust imported renders or voice files.
export function cleanShot(shot, index, board) {
  if (!shot || !MODES.includes(shot.mode) ||
      (shot.mode === 'flow' && index === board.length - 1) || !isValidDuration(Number(shot.duration)) ||
      !Array.isArray(shot.references ?? []) || shot.references?.length > 4) {
    throw new Error((index + 1) + '번째 컷의 길이(1~15초, 0.5초 단위), 편집 방식 또는 소재를 확인하세요');
  }
  const description = text(shot.description);
  const out = {
    shot: index + 1, mode: shot.mode, duration: Number(shot.duration), description,
    shotStory: text(shot.shotStory) || description, motion: cleanMotion(shot.motion), prompt: text(shot.prompt) || description,
    scene: text(shot.scene, 80), scale: SCALES.includes(shot.scale) ? shot.scale : 'medium',
    speaker: text(shot.speaker, 80) || 'narrator', line: text(shot.line ?? description, 120),
    heroSubject: text(shot.heroSubject), cutReason: text(shot.cutReason, 120), assetId: shot.assetId || undefined,
    autoReference: shot.autoReference === true, locked: Boolean(shot.assetId && shot.locked),
    references: (shot.references || []).map(ref => ({
      name: text(ref?.name, 80), traits: text(ref?.traits, 180), assetId: ref?.assetId,
      kind: ['character', 'prop', 'scene'].includes(ref?.kind) ? ref.kind : 'character',
      ...(/^S[1-4]$/.test(ref?.slot) ? { slot: ref.slot } : {}),
      ...(text(ref?.id, 80).trim() ? { id: text(ref.id, 80) } : {}),
    })),
  };
  const subtitle = cleanSubtitle(shot.subtitle);
  if (subtitle) out.subtitle = subtitle;
  const sfx = cleanSfx(shot.sfx);
  if (sfx) out.sfx = sfx;
  const visual = cleanVisual(shot.visual);
  if (visual) out.visual = visual;
  const still = cleanStill(shot.still);
  if (still) out.still = still;
  return out;
}

export function cleanProjectMeta(project = {}) {
  const aspect = normalizeAspect(project.aspect);
  const out = { aspect, width: ASPECTS[aspect].width, height: ASPECTS[aspect].height };
  if (Number.isInteger(project.fps) && project.fps >= 1 && project.fps <= 120) out.fps = project.fps;
  for (const key of ['slug', 'brand', 'style_lock', 'character_lock']) {
    const value = text(project[key], 4000);
    if (value.trim()) out[key] = value;
  }
  return out;
}

function collect(board) {
  const ids = new Set();
  for (const shot of board) {
    if (shot.assetId) ids.add(shot.assetId);
    for (const ref of shot.references) ids.add(ref.assetId);
    if (shot.still?.assetId) ids.add(shot.still.assetId);
  }
  if (![...ids].every(validId)) throw new Error('소재 번호가 올바르지 않습니다');
  return ids;
}

const readData = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('소재를 읽지 못했습니다'));
  reader.readAsDataURL(blob);
});

export async function exportProject(title, style, board, meta = {}) {
  const storyboard = board.map(cleanShot);
  const assets = {};
  let sum = 0;
  for (const id of collect(storyboard)) {
    const response = await fetch(assetUrl(id));
    if (!response.ok) throw new Error('소재가 없습니다. 다시 업로드하세요');
    assets[id] = await readData(await response.blob());
    sum += assets[id].length;
    if (sum > limit) throw new Error('프로젝트 파일이 128 MiB를 넘습니다');
  }
  const project = { version: 2, title, style, ...cleanProjectMeta(meta), storyboard, assets };
  const file = new Blob([JSON.stringify(project)], { type: 'application/json' });
  if (file.size > limit) throw new Error('프로젝트 파일이 128 MiB를 넘습니다');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'storygen-project.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function importProject(file) {
  if (file.size > limit) throw new Error('프로젝트 파일이 128 MiB를 넘습니다');
  const project = JSON.parse(await file.text());
  const input = project?.storyboard;
  if (project?.version !== 2 || !Array.isArray(input) || input.length < 2 || input.length > 12) {
    throw new Error('StoryGen v2 프로젝트 파일을 선택하세요 (2~12컷)');
  }
  const board = input.map(cleanShot);
  const assets = new Map();
  for (const id of collect(board)) {
    const image = project.assets?.[id];
    if (typeof image !== 'string' || !image.startsWith('data:image/')) {
      // extended fields may reference studio_kit assets not embedded as data URIs; keep reference only.
      if (board.some(shot => shot.still?.assetId === id && shot.still.source === 'studio_kit')) continue;
      throw new Error('프로젝트에 이미지가 없습니다');
    }
    const asset = await importImage(image);
    if (asset.assetId !== id) throw new Error('이미지 검증에 실패했습니다');
    assets.set(id, asset);
  }
  return {
    title: text(project.title) || '가져온 스토리보드', style: text(project.style),
    ...cleanProjectMeta(project),
    storyboard: board.map(shot => ({
      ...shot, ...assets.get(shot.assetId), status: shot.assetId && assets.has(shot.assetId) ? 'ready' : 'draft',
      references: shot.references.map(ref => ({ ...ref, ...assets.get(ref.assetId) })),
    })),
  };
}
