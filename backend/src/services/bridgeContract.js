// shots.bridge.json v1 계약의 JS 측 검증·변환. scripts/sg_bridge.py와 같은 규칙을 쓴다.
const { ASPECTS, DEFAULT_ASPECT } = require('./aspect');

const SCHEMA_ID = 'shots_bridge_v1';
const ASSET_PATTERN = /^[a-f0-9]{64}\.(png|jpeg|webp)$/;
const SCALES = ['wide', 'medium', 'close', 'detail'];
const MOTION_KINDS = ['still', 'kenburns', 'i2v'];
const MOTION_PRESETS = ['push_in', 'pull_out', 'pan_lr', 'shake'];
const VISUAL_KINDS = ['still', 'split', 'clip'];
const SOURCES = ['studio_kit', 'upload', 'comfyui'];
const REF_KINDS = ['character', 'scene', 'prop'];
const SLOTS = ['S1', 'S2', 'S3', 'S4'];

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const tenth = value => Math.round((Number(value) + 1e-9) * 10) / 10;
const isHalfStep = value => typeof value === 'number' && Number.isFinite(value)
  && value >= 1 && value <= 15 && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
const isAssetId = value => typeof value === 'string' && ASSET_PATTERN.test(value);
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;

function cleanMotion(motion) {
  if (isObject(motion)) {
    const kind = motion.kind || 'still';
    if (!MOTION_KINDS.includes(kind)) throw new Error('지원하지 않는 motion.kind: ' + kind);
    const out = { kind };
    if (motion.preset) {
      if (!MOTION_PRESETS.includes(motion.preset)) throw new Error('지원하지 않는 motion.preset: ' + motion.preset);
      out.preset = motion.preset;
    }
    if (kind === 'kenburns' && !out.preset) out.preset = 'push_in';
    if (motion.i2v_prompt) out.i2v_prompt = String(motion.i2v_prompt).slice(0, 2000);
    return out;
  }
  return { kind: 'still' };
}

function cleanSubtitle(subtitle) {
  if (!isObject(subtitle) || !nonEmpty(subtitle.text)) return null;
  const out = { text: String(subtitle.text).slice(0, 120) };
  if (Array.isArray(subtitle.emphasis) && subtitle.emphasis.length) {
    out.emphasis = subtitle.emphasis.slice(0, 8).map(x => String(x).slice(0, 40));
  }
  return out;
}

function cleanSfx(sfx) {
  if (!Array.isArray(sfx)) return null;
  const items = sfx.filter(x => typeof x === 'string' && x.trim()).slice(0, 8).map(x => x.slice(0, 80));
  return items.length ? items : null;
}

function cleanReferences(refs) {
  if (!Array.isArray(refs)) return null;
  const out = [];
  for (const [i, ref] of refs.slice(0, 4).entries()) {
    if (!isObject(ref) || !nonEmpty(ref.assetId)) continue;
    const slot = SLOTS.includes(ref.slot) ? ref.slot : 'S' + (i + 1);
    const kind = REF_KINDS.includes(ref.kind) ? ref.kind : 'character';
    const id = String(ref.id || ref.name || kind).slice(0, 80);
    out.push({ slot, kind, id, assetId: String(ref.assetId) });
  }
  return out.length ? out : null;
}

function cleanStill(still) {
  if (!isObject(still) || !nonEmpty(still.assetId)) return null;
  return {
    assetId: String(still.assetId),
    source: SOURCES.includes(still.source) ? still.source : 'upload',
  };
}

function cleanVisual(visual) {
  if (!isObject(visual)) return { kind: 'still' };
  if (visual.kind === 'split') {
    if (!Array.isArray(visual.files) || visual.files.length !== 2
        || !Array.isArray(visual.labels) || visual.labels.length !== 2) {
      throw new Error('split visual에는 파일 2개와 라벨 2개가 필요합니다');
    }
    return { kind: 'split', files: visual.files.map(String), labels: visual.labels.map(String) };
  }
  if (visual.kind === 'clip') {
    if (!nonEmpty(visual.file)) throw new Error('clip visual에는 file이 필요합니다');
    return { kind: 'clip', file: String(visual.file) };
  }
  if (!VISUAL_KINDS.includes(visual.kind)) throw new Error('지원하지 않는 visual.kind: ' + visual.kind);
  return { kind: 'still' };
}

function validateBridge(doc) {
  const errors = [];
  if (!isObject(doc)) return ['브리지 문서는 JSON 객체여야 합니다'];
  if (doc.schema !== SCHEMA_ID) errors.push('schema는 shots_bridge_v1이어야 합니다');
  const project = doc.project;
  if (!isObject(project)) return errors.concat('project가 없습니다');
  for (const key of ['slug', 'title']) {
    if (!nonEmpty(project[key])) errors.push('project.' + key + '가 비어 있습니다');
  }
  const aspect = project.aspect;
  if (!Object.hasOwn(ASPECTS, aspect)) {
    errors.push('project.aspect는 9:16 또는 16:9여야 합니다');
  } else {
    const preset = ASPECTS[aspect];
    if (project.width !== preset.width || project.height !== preset.height) {
      errors.push(`project: ${aspect}는 ${preset.width}x${preset.height}여야 합니다 (현재 ${project.width}x${project.height})`);
    }
  }
  if (!Number.isInteger(project.fps) || project.fps < 1 || project.fps > 120) {
    errors.push('project.fps는 1~120 정수여야 합니다');
  }
  const shots = doc.shots;
  if (!Array.isArray(shots) || shots.length < 1 || shots.length > 12) {
    return errors.concat('shots는 1~12개여야 합니다');
  }
  let total = 0;
  shots.forEach((shot, i) => {
    const where = 'shots[' + i + ']';
    if (!isObject(shot)) { errors.push(where + ': 객체가 아닙니다'); return; }
    if (shot.shot !== i + 1) errors.push(`${where}.shot: ${i + 1}이어야 합니다`);
    if (!isHalfStep(shot.duration)) {
      errors.push(`${where}.duration: 1~15초, 0.5초 스텝 숫자여야 합니다`);
    } else {
      const start = tenth(total);
      const end = tenth(total + shot.duration);
      if (shot.start !== undefined && Math.abs(Number(shot.start) - start) > 1e-6) {
        errors.push(`${where}.start: ${start}이어야 합니다`);
      }
      if (shot.end !== undefined && Math.abs(Number(shot.end) - end) > 1e-6) {
        errors.push(`${where}.end: ${end}이어야 합니다`);
      }
      total = end;
    }
    for (const key of ['scene', 'description', 'prompt', 'speaker']) {
      if (!nonEmpty(shot[key])) errors.push(`${where}.${key}가 비어 있습니다`);
    }
    if (typeof shot.line !== 'string') errors.push(`${where}.line은 문자열이어야 합니다`);
    if (!SCALES.includes(shot.scale)) errors.push(`${where}.scale이 올바르지 않습니다`);
    if (shot.mode !== 'hold') errors.push(`${where}.mode는 hold만 허용합니다 (0원 로컬 원칙)`);
    try { cleanMotion(shot.motion); } catch (e) { errors.push(`${where}.motion: ${e.message}`); }
    try { cleanVisual(shot.visual); } catch (e) { errors.push(`${where}.visual: ${e.message}`); }
    if (shot.subtitle !== undefined) {
      if (!isObject(shot.subtitle) || !nonEmpty(shot.subtitle.text)) errors.push(`${where}.subtitle.text가 비어 있습니다`);
    }
    if (shot.sfx !== undefined && (!Array.isArray(shot.sfx) || shot.sfx.length > 8)) {
      errors.push(`${where}.sfx는 최대 8개 문자열 배열이어야 합니다`);
    }
    if (shot.references !== undefined) {
      if (!Array.isArray(shot.references) || shot.references.length > 4) {
        errors.push(`${where}.references는 최대 4개여야 합니다`);
      } else {
        shot.references.forEach((ref, r) => {
          if (!isObject(ref) || !SLOTS.includes(ref.slot) || !REF_KINDS.includes(ref.kind)
              || !nonEmpty(ref.id) || !isAssetId(ref.assetId)) {
            errors.push(`${where}.references[${r}] 형식이 올바르지 않습니다`);
          }
        });
      }
    }
    if (shot.still !== undefined && (!isObject(shot.still) || !isAssetId(shot.still.assetId)
        || !SOURCES.includes(shot.still.source))) {
      errors.push(`${where}.still 형식이 올바르지 않습니다`);
    }
  });
  if (!(Math.abs(Number(project.duration_s) - tenth(total)) <= 1e-6)) {
    errors.push(`project.duration_s: 컷 합 ${tenth(total)}과 달라야 합니다`);
  }
  return errors;
}

function bridgeShotToProject(shot, index) {
  if (!isHalfStep(shot.duration)) throw new Error('duration은 1~15초, 0.5초 스텝이어야 합니다');
  const out = {
    shot: index + 1,
    mode: 'hold',
    duration: tenth(shot.duration),
    description: shot.description || '',
    shotStory: shot.description || '',
    prompt: shot.prompt || shot.description || '',
    scene: shot.scene || '',
    scale: SCALES.includes(shot.scale) ? shot.scale : 'medium',
    speaker: shot.speaker || 'narrator',
    line: shot.line || '',
    motion: cleanMotion(shot.motion),
    visual: cleanVisual(shot.visual),
  };
  const subtitle = cleanSubtitle(shot.subtitle);
  if (subtitle) out.subtitle = subtitle;
  const sfx = cleanSfx(shot.sfx);
  if (sfx) out.sfx = sfx;
  const refs = cleanReferences(shot.references);
  if (refs) out.references = refs;
  const still = cleanStill(shot.still);
  if (still) { out.still = still; out.assetId = still.assetId; }
  return out;
}

function bridgeToProject(bridge) {
  const errors = validateBridge(bridge);
  if (errors.length) throw new Error('브리지 계약 검증 실패: ' + errors.join('; '));
  const project = bridge.project;
  const aspect = project.aspect || DEFAULT_ASPECT;
  const preset = ASPECTS[aspect];
  const out = {
    version: 2,
    title: project.title || 'Untitled',
    style: project.style_lock || '',
    aspect,
    width: preset.width,
    height: preset.height,
    fps: Number(project.fps) || 30,
    slug: project.slug || 'storygen_project',
    storyboard: bridge.shots.map((shot, i) => bridgeShotToProject(shot, i)),
    duration_s: project.duration_s,
  };
  for (const key of ['brand', 'style_lock', 'character_lock']) {
    if (project[key]) out[key] = project[key];
  }
  return out;
}

function projectShotToBridge(shot, index, start) {
  if (!isHalfStep(shot.duration)) {
    throw new Error(`shots[${index}].duration: 1~15초, 0.5초 스텝 숫자여야 합니다`);
  }
  const duration = tenth(shot.duration);
  const description = shot.description || shot.shotStory || '';
  const out = {
    shot: index + 1,
    duration,
    start: tenth(start),
    end: tenth(start + duration),
    scene: shot.scene || '1',
    scale: SCALES.includes(shot.scale) ? shot.scale : 'medium',
    description,
    prompt: shot.prompt || description,
    motion: cleanMotion(shot.motion),
    mode: 'hold',
    speaker: shot.speaker || 'narrator',
    line: shot.line || '',
    visual: cleanVisual(shot.visual),
  };
  const subtitle = cleanSubtitle(shot.subtitle);
  if (subtitle) out.subtitle = subtitle;
  const sfx = cleanSfx(shot.sfx);
  if (sfx) out.sfx = sfx;
  const refs = cleanReferences(shot.references);
  if (refs) out.references = refs;
  let still = cleanStill(shot.still);
  if (!still && isAssetId(shot.assetId)) still = { assetId: shot.assetId, source: 'upload' };
  if (still) out.still = still;
  return out;
}

function projectToBridge(project) {
  if (Array.isArray(project)) project = { storyboard: project };
  if (!isObject(project) || !Array.isArray(project.storyboard) || !project.storyboard.length) {
    throw new Error('project.storyboard가 필요합니다');
  }
  if (project.storyboard.length > 12) throw new Error('브리지 문서는 최대 12컷을 지원합니다');
  const aspect = project.aspect || DEFAULT_ASPECT;
  if (!Object.hasOwn(ASPECTS, aspect)) throw new Error('project.aspect: 지원하지 않는 화면 비율입니다');
  const preset = ASPECTS[aspect];
  const shots = [];
  let cursor = 0;
  project.storyboard.forEach((shot, i) => {
    const item = projectShotToBridge(shot, i, cursor);
    cursor = item.end;
    shots.push(item);
  });
  const meta = {
    slug: project.slug || 'storygen_project',
    title: project.title || 'Untitled',
    aspect,
    width: preset.width,
    height: preset.height,
    fps: Number(project.fps) || 30,
    duration_s: tenth(cursor),
  };
  for (const key of ['brand', 'style_lock', 'character_lock']) {
    const value = project[key] || (key === 'style_lock' ? project.style : undefined);
    if (value) meta[key] = value;
  }
  const doc = { schema: SCHEMA_ID, project: meta, shots };
  const errors = validateBridge(doc);
  if (errors.length) throw new Error('브리지 계약 검증 실패: ' + errors.join('; '));
  return doc;
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isObject(value)) {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

module.exports = {
  SCHEMA_ID, validateBridge, bridgeToProject, projectToBridge, canonical,
  cleanMotion, cleanSubtitle, cleanSfx, cleanReferences, cleanStill, cleanVisual, isAssetId,
};
