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
const TEMPLATES = ['cartoon', 'news'];
const TONES = ['up', 'down', 'flat'];
const CHART_KINDS = ['line', 'bar'];
const PHOTO_KINDS = ['real', 'graphic'];
const MAX_TICKER = 8;
const MAX_STATS = 4;
const MIN_SERIES = 2;
const MAX_SERIES = 24;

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

// --- news 판(Phase 4) -------------------------------------------------------

function text(value, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function cleanTemplate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!TEMPLATES.includes(value)) throw new Error('지원하지 않는 template: ' + value);
  return value;
}

function cleanStats(stats) {
  if (!Array.isArray(stats) || !stats.length) return null;
  if (stats.length > MAX_STATS) throw new Error('stats는 최대 ' + MAX_STATS + '개입니다');
  const out = [];
  for (const [i, item] of stats.entries()) {
    if (!isObject(item)) throw new Error('stats[' + i + ']는 객체여야 합니다');
    const label = text(item.label, 20);
    const value = text(item.value, 24);
    if (!label) throw new Error('stats[' + i + '].label이 비어 있습니다');
    if (!value) throw new Error('stats[' + i + '].value가 비어 있습니다');
    const entry = { label, value };
    const delta = text(item.delta, 12);
    if (delta) entry.delta = delta;
    if (item.tone !== undefined) {
      if (!TONES.includes(item.tone)) throw new Error('stats[' + i + '].tone: ' + TONES.join(',') + ' 중 하나여야 합니다');
      entry.tone = item.tone;
    }
    out.push(entry);
  }
  return out;
}

function cleanChart(chart) {
  if (!isObject(chart)) return null;
  const kind = chart.kind === undefined ? 'line' : chart.kind;
  if (!CHART_KINDS.includes(kind)) throw new Error('chart.kind는 ' + CHART_KINDS.join(',') + ' 중 하나여야 합니다');
  const title = text(chart.title, 40);
  if (!title) throw new Error('chart.title이 비어 있습니다');
  const series = Array.isArray(chart.series) ? chart.series : [];
  if (series.length < MIN_SERIES || series.length > MAX_SERIES) {
    throw new Error('chart.series는 ' + MIN_SERIES + '~' + MAX_SERIES + '점이어야 합니다');
  }
  const points = series.map((point, i) => {
    if (!isObject(point)) throw new Error('chart.series[' + i + ']는 객체여야 합니다');
    const label = text(point.label, 12);
    const value = Number(point.value);
    if (!label) throw new Error('chart.series[' + i + '].label이 비어 있습니다');
    if (!Number.isFinite(value)) throw new Error('chart.series[' + i + '].value는 숫자여야 합니다');
    return { label, value };
  });
  const out = { kind, title, series: points };
  const unit = text(chart.unit, 12);
  if (unit) out.unit = unit;
  const source = text(chart.source, 80);
  if (source) out.source = source;
  return out;
}

/** 컷별 뉴스 메타(헤드라인·치론·숫자 카드·차트·실사 구분). */
function cleanShotNews(news) {
  if (!isObject(news)) return null;
  const out = {};
  const headline = text(news.headline, 90);
  if (headline) out.headline = headline;
  const chiron = text(news.chiron, 40);
  if (chiron) out.chiron = chiron;
  const stats = cleanStats(news.stats);
  if (stats) out.stats = stats;
  const chart = cleanChart(news.chart);
  if (chart) out.chart = chart;
  if (news.photo !== undefined) {
    if (!PHOTO_KINDS.includes(news.photo)) throw new Error('news.photo는 ' + PHOTO_KINDS.join(',') + ' 중 하나여야 합니다');
    out.photo = news.photo;
  }
  return Object.keys(out).length ? out : null;
}

/** 프로젝트 공통 뉴스판 값(브랜드·킥커·대표 헤드라인·티커·출처). */
function cleanProjectNews(news) {
  if (!isObject(news)) return null;
  const out = {};
  const brand = text(news.brand, 80);
  if (brand) out.brand = brand;
  const kicker = text(news.kicker, 60);
  if (kicker) out.kicker = kicker;
  const headline = text(news.headline, 90);
  if (headline) out.headline = headline;
  const source = text(news.source, 120);
  if (source) out.source = source;
  if (news.ticker !== undefined) {
    if (!Array.isArray(news.ticker) || news.ticker.length > MAX_TICKER) {
      throw new Error('news.ticker는 최대 ' + MAX_TICKER + '개 배열이어야 합니다');
    }
    const items = news.ticker.map(item => text(item, 80)).filter(Boolean);
    if (items.length) out.ticker = items;
  }
  return Object.keys(out).length ? out : null;
}

function hasNewsBlocks(doc) {
  if (isObject(doc.project) && isObject(doc.project.news)) return true;
  return (Array.isArray(doc.shots) ? doc.shots : []).some(shot => isObject(shot) && isObject(shot.news));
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
  let template = null;
  try { template = cleanTemplate(project.template); } catch (e) { errors.push('project.template: ' + e.message); }
  if (template === 'news' && !hasNewsBlocks(doc)) {
    errors.push("project.template: news 템플릿에는 news 블록(project.news 또는 shots[].news)이 하나 이상 필요합니다");
  }
  if (template !== 'news' && hasNewsBlocks(doc)) {
    errors.push("project.template: news 블록은 template이 'news'일 때만 씁니다");
  }
  if (project.news !== undefined) {
    if (!isObject(project.news)) errors.push('project.news는 객체여야 합니다');
    else {
      try {
        if (!cleanProjectNews(project.news)) errors.push('project.news: 최소 한 항목(brand·kicker·headline·ticker·source)이 필요합니다');
      } catch (e) { errors.push('project.news: ' + e.message); }
    }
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
    if (shot.news !== undefined) {
      if (!isObject(shot.news)) errors.push(`${where}.news는 객체여야 합니다`);
      else {
        try {
          if (!cleanShotNews(shot.news)) errors.push(`${where}.news: 최소 한 항목(headline·chiron·stats·chart·photo)이 필요합니다`);
        } catch (e) { errors.push(`${where}.news: ${e.message}`); }
      }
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
  const news = cleanShotNews(shot.news);
  if (news) out.news = news;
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
  const template = cleanTemplate(project.template);
  if (template) out.template = template;
  const news = cleanProjectNews(project.news);
  if (news) out.news = news;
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
  const news = cleanShotNews(shot.news);
  if (news) out.news = news;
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
  const template = cleanTemplate(project.template);
  if (template) meta.template = template;
  const news = cleanProjectNews(project.news);
  if (news) meta.news = news;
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
  SCHEMA_ID, TEMPLATES, validateBridge, bridgeToProject, projectToBridge, canonical,
  cleanMotion, cleanSubtitle, cleanSfx, cleanReferences, cleanStill, cleanVisual, isAssetId,
  cleanTemplate, cleanShotNews, cleanProjectNews, hasNewsBlocks,
};
