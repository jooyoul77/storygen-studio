// 브리지(뉴스 template) → Remotion 뉴스판 입력 `storygen_news_props_v1`.
// 렌더러가 좌표를 계산하지 않도록 화면 비율별 레이아웃(px)을 여기서 확정하고,
// 실사/그래픽 컷 그림을 Remotion public/news_<slug>/ 로 복사해 staticFile 상대 경로로 적는다.
const fs = require('node:fs');
const path = require('node:path');
const { ASPECTS, normalizeAspect } = require('../aspect');
const { validateBridge, projectToBridge } = require('../bridgeContract');
const { slugify, makeResolver, resolveVisualFile, toSianPath } = require('../sianExport');
const voiceStudio = require('./voiceStudio');

const SCHEMA = 'storygen_news_props_v1';
const DEFAULT_WARNINGS_LIMIT = 12;

const PALETTE = {
  bg: '#070b14',
  panel: '#0f1723',
  panel_rgb: '15,23,35',
  ink: '#f2f6fb',
  paper: '#f3ead6',
  sub: '#9fb0c3',
  accent: '#f6cf55',
  alert: '#e0261c',
  up: '#22c55e',
  down: '#e0261c',
  flat: '#9fb0c3',
};

const TYPE_SCALE = {
  headline: 96,
  kicker: 40,
  stat_label: 28,
  stat_value: 56,
  chart_title: 34,
  chiron: 36,
  ticker: 30,
  source: 24,
  line: 34,
};

const LAYOUTS = {
  '9:16': {
    safe: [0, 0, 1080, 1920],
    kicker: [64, 176, 640, 56],
    headline: [64, 246, 952, 250],
    chart: [64, 536, 952, 470],
    stats: [64, 1036, 952, 170],
    statGap: 16,
    source: [64, 1006, 952, 40],
    chiron: [0, 1660, 1080, 90],
    ticker: [0, 1790, 1080, 60],
  },
  '16:9': {
    safe: [0, 0, 1920, 1080],
    kicker: [96, 64, 900, 56],
    headline: [96, 132, 1728, 190],
    chart: [96, 350, 1728, 480],
    stats: [96, 848, 1728, 150],
    statGap: 20,
    source: [96, 818, 1728, 36],
    chiron: [0, 916, 1920, 80],
    ticker: [0, 1002, 1920, 54],
  },
};

function remotionDir(shortMakerDir) {
  return path.join(path.resolve(shortMakerDir), 'studio', 'fusion', 'remotion');
}

/**
 * 브리지 → 뉴스 props. 렌더 자산 복사는 stageAssets()가 따로 한다.
 * @returns {{props:object, staged:Array<{shot:number, from:string, to:string}>}}
 */
function build({ project, bridge, shortMakerDir, assetPaths, outDir } = {}) {
  let doc;
  if (bridge) {
    const errors = validateBridge(bridge);
    if (errors.length) throw new Error('브리지 계약 검증 실패: ' + errors.join('; '));
    doc = bridge;
    if ((doc.project.template || 'cartoon') !== 'news') {
      throw new Error('뉴스 스킬은 project.template: "news" 브리지만 받습니다');
    }
  } else if (project) {
    doc = projectToBridge(project);
    if ((doc.project.template || 'cartoon') !== 'news') {
      throw new Error('뉴스 스킬은 template: "news" 프로젝트만 받습니다 (project.template를 확인하세요)');
    }
  } else {
    throw new Error('project 또는 bridge가 필요합니다');
  }

  const meta = doc.project;
  const aspect = normalizeAspect(meta.aspect);
  const dims = ASPECTS[aspect];
  const fps = Number(meta.fps) || 30;
  const slug = slugify(meta.slug && meta.slug !== 'storygen_project' ? meta.slug : (meta.title || 'news'));
  const shortDir = path.resolve(shortMakerDir);
  const kitDir = path.resolve(process.env.STUDIO_KIT_DIR || path.join(shortDir, 'assets', 'studio_kit'));
  const explicit = assetPaths && typeof assetPaths === 'object' && !Array.isArray(assetPaths) ? assetPaths : {};
  const resolver = makeResolver({ assetPaths: explicit, shortDir, kitDir });
  const layout = LAYOUTS[aspect];
  const projectNews = meta.news && typeof meta.news === 'object' ? meta.news : {};
  const warnings = [];
  const assetMap = {};
  const staged = [];
  // 사전 음성 생성(voice_studio) 계약: 프로젝트에 음성 트랙이 있으면 뉴스판이 그 WAV를 쓴다.
  const voice = project ? voiceStudio.voiceTrackFor(project) : null;
  const audio = { file: null, muted: true };
  if (voice) {
    if (voice.path) {
      audio.file = 'voice_' + slug + '/dialogue.wav';
      audio.url = voice.url;
      audio.muted = false;
      audio.duration_s = voice.duration_s;
      staged.push({ shot: 0, from: voice.path, to: audio.file, kind: 'voice' });
    } else {
      warnings.push('음성 트랙 파일을 찾지 못해 뉴스판을 무음으로 렌더합니다: ' + (voice.file || '(파일 없음)'));
    }
  }
  let cursor = 0;

  const shots = doc.shots.map((shot, index) => {
    const duration = Number(shot.duration) || 0;
    const start = Math.round(cursor * 10) / 10;
    const end = Math.round((cursor + duration) * 10) / 10;
    cursor = end;
    const news = shot.news && typeof shot.news === 'object' ? shot.news : {};
    const id = 'shot_' + String(index + 1).padStart(2, '0');
    let asset = null;

    const takeAsset = resolved => {
      if (!resolved || !resolved.exists || !resolved.absolute) {
        warnings.push('컷 ' + (index + 1) + ': 그림을 찾지 못했습니다 (' + (resolved?.path || '없음') + ')');
        return null;
      }
      const file = String(index + 1).padStart(2, '0') + '_' + path.basename(resolved.absolute)
        .replace(/[^\w.\-]/g, '_').slice(-40);
      const relative = 'news_' + slug + '/' + file;
      staged.push({ shot: index + 1, from: path.resolve(resolved.absolute), to: relative });
      assetMap[relative] = relative;
      return relative;
    };

    if (shot.visual && shot.visual.kind === 'split') {
      const files = Array.isArray(shot.visual.files) ? shot.visual.files : [];
      asset = takeAsset(files.length ? resolveVisualFile(files[0], resolver, { explicit, shortDir, kitDir }) : null);
      warnings.push('컷 ' + (index + 1) + ': split 비주얼은 첫 그림만 뉴스판 배경으로 씁니다');
    } else if (shot.visual && shot.visual.kind === 'clip') {
      warnings.push('컷 ' + (index + 1) + ': clip 비주얼은 뉴스판에서 첫 프레임(정지)으로 씁니다');
      const stillId = shot.still?.assetId;
      asset = stillId ? takeAsset(resolver(String(stillId))) : null;
    } else {
      const assetId = shot.still?.assetId || shot.assetId;
      if (assetId) asset = takeAsset(resolver(String(assetId)));
      else warnings.push('컷 ' + (index + 1) + ': 실사/그래픽 그림(still.assetId)이 없습니다');
    }

    const entry = {
      index,
      id,
      start,
      end,
      duration,
      frames: [Math.round(start * fps), Math.round(end * fps)],
      headline: news.headline || null,
      chiron: news.chiron || null,
      stats: Array.isArray(news.stats) ? news.stats : [],
      chart: news.chart || null,
      photo: news.photo || 'real',
      background: { kind: 'still', asset, kenburns: [1, 1.06] },
      line: shot.line || '',
      subtitle: shot.subtitle && shot.subtitle.text ? { text: shot.subtitle.text } : null,
    };
    return entry;
  });

  const total = Math.round(cursor * 10) / 10;
  const frames = Math.round(total * fps);
  const props = {
    schema: SCHEMA,
    generatedAt: new Date().toISOString(),
    template: 'news',
    slug,
    title: meta.title,
    brand: projectNews.brand || meta.brand || '',
    kicker: projectNews.kicker || '',
    headline: projectNews.headline || meta.title,
    ticker: Array.isArray(projectNews.ticker) ? projectNews.ticker : [],
    source: projectNews.source || projectNews.brand || meta.brand || '',
    format: {
      width: dims.width,
      height: dims.height,
      fps,
      frames,
      duration_s: total,
      aspect,
      transition_frames: 8,
    },
    palette: { ...PALETTE },
    type_scale: { ...TYPE_SCALE },
    layout: JSON.parse(JSON.stringify(layout)),
    shots,
    assets: assetMap,
    audio,
    warnings: warnings.slice(0, DEFAULT_WARNINGS_LIMIT),
    outDir: outDir ? path.resolve(outDir) : null,
  };
  return { props, staged };
}

/** props.assets 가 가리키는 그림을 Remotion public 폴더로 복사한다. */
function stageAssets({ built, shortMakerDir } = {}) {
  const dir = path.join(remotionDir(shortMakerDir), 'public');
  const copied = [];
  for (const item of built.staged) {
    const target = path.join(dir, ...item.to.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(item.from, target);
    copied.push({ ...item, target });
  }
  return copied;
}

function propsFileFor({ outDir, slug }) {
  return path.join(path.resolve(outDir), 'news-props.json');
}

module.exports = {
  SCHEMA,
  PALETTE,
  TYPE_SCALE,
  LAYOUTS,
  remotionDir,
  build,
  stageAssets,
  propsFileFor,
  toSianPath,
};
