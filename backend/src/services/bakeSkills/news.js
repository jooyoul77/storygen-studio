// 뉴스(Remotion 뉴스판·차트) 굽기 스킬.
// 브리지 → storygen_news_props_v1 → remotion render(세로/가로) → MP4 등록 경로.
// short-maker 쪽 컴포지션 계약: docs/specs/news_composition_contract.md
const fs = require('node:fs');
const path = require('node:path');
const newsProps = require('./newsProps');
const sianExport = require('../sianExport');

const DEFAULT_COMPOSITION = 'StoryGenNews';
const DEFAULT_ENTRY = 'src/index.ts';
const MANIFEST_SCHEMA = 'storygen_news_manifest_v1';
const REPORT_SCHEMA = 'storygen_news_render_v1';

function remotionBin() {
  const configured = process.env.REMOTION_BIN;
  if (configured && configured.trim()) return configured.trim();
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

function compositionFor() {
  return (process.env.NEWS_COMPOSITION || DEFAULT_COMPOSITION).trim();
}

function entryFor() {
  return (process.env.NEWS_ENTRY || DEFAULT_ENTRY).trim();
}

function concurrencyFor(options = {}) {
  return String(options.concurrency || process.env.NEWS_CONCURRENCY || '50%');
}

function check({ shortMakerDir } = {}) {
  const raw = typeof shortMakerDir === 'string' ? shortMakerDir.trim() : '';
  if (!raw) throw new Error('SHORT_MAKER_DIR 환경 변수를 설정하세요. (short-maker 저장소 폴더 경로)');
  const root = path.resolve(raw);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('SHORT_MAKER_DIR 폴더를 찾을 수 없습니다: ' + root);
  }
  const remotion = newsProps.remotionDir(root);
  if (!fs.existsSync(path.join(remotion, 'package.json'))) {
    throw new Error('Remotion 뉴스판 프로젝트를 찾을 수 없습니다: ' + remotion +
      ' (studio/fusion/remotion/package.json 필요)');
  }
  const entry = entryFor();
  if (!fs.existsSync(path.join(remotion, entry))) {
    throw new Error('Remotion 엔트리를 찾을 수 없습니다: ' + path.join(remotion, entry));
  }
  const composition = compositionFor();
  const warnings = [];
  const rootFile = path.join(remotion, 'src', 'Root.tsx');
  if (fs.existsSync(rootFile)) {
    const declared = fs.readFileSync(rootFile, 'utf8');
    const present = declared.includes('id="' + composition + '"') || declared.includes("id='" + composition + "'");
    if (!present) {
      // 렌더를 시작하기 전에 멈춘다(수 분짜리 doomed 렌더 방지).
      throw new Error('Remotion 컴포지션 ' + composition + '이 studio/fusion/remotion/src/Root.tsx에 없습니다. ' +
        'short-maker에 뉴스판 컴포지션을 등록한 뒤 다시 굽거나, 작업대에서 렌더러를 카툰(sian)으로 바꾸세요. ' +
        '(규격: docs/specs/news_composition_contract.md)');
    }
  } else {
    warnings.push('Root.tsx를 찾지 못해 컴포지션 ' + composition + ' 등록 여부를 확인하지 못했습니다');
  }
  return { root, remotion, entry, composition, warnings };
}

function prepare({ project, bridge, shortMakerDir, outDir, assetPaths } = {}) {
  const { root, remotion, entry, composition, warnings } = check({ shortMakerDir });
  const built = newsProps.build({ project, bridge, shortMakerDir: root, assetPaths, outDir });
  const props = built.props;
  const slug = props.slug;
  const targetDir = path.resolve(outDir || path.join(sianExport.exportRoot(), slug + '_news'));
  const renderDir = path.join(targetDir, 'render');
  const propsFile = path.join(targetDir, 'news-props.json');
  const reportFile = path.join(renderDir, slug + '_report.json');
  const videoFile = path.join(renderDir, slug + '.mp4');

  props.renderer = {
    project: 'studio/fusion/remotion',
    entry,
    composition,
    propsFile,
    cwd: remotion,
  };
  props.outDir = targetDir;

  const manifest = {
    schema: MANIFEST_SCHEMA,
    createdAt: new Date().toISOString(),
    skill: 'news',
    slug,
    title: props.title,
    aspect: props.format.aspect,
    width: props.format.width,
    height: props.format.height,
    fps: props.format.fps,
    duration_s: props.format.duration_s,
    outDir: targetDir,
    files: { props: propsFile, report: reportFile, video: videoFile },
    renderer: props.renderer,
    shots: props.shots.length,
    warnings: [...warnings, ...props.warnings],
    props,
  };
  manifest.command = buildCommand(manifest, { options: { concurrency: undefined } });

  return {
    manifest,
    write: () => {
      newsProps.stageAssets({ built, shortMakerDir: root });
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(propsFile, JSON.stringify(props, null, 2) + '\n', 'utf8');
      return { propsFile, staged: built.staged.length };
    },
  };
}

function buildCommand(manifest, ctx = {}) {
  const bin = remotionBin();
  const args = [
    'remotion',
    'render',
    manifest.renderer.entry,
    manifest.renderer.composition,
    manifest.files.video,
    '--props=' + manifest.files.props,
    '--concurrency=' + concurrencyFor(ctx.options),
  ];
  // 사전 음성 트랙(voice_studio)이 있으면 소리를 살린다.
  if (manifest.props?.audio?.muted !== false) args.push('--muted');
  return {
    command: bin,
    args,
    cwd: manifest.renderer.cwd,
    // npx.cmd 는 Windows에서 shell을 거쳐야 찾힌다.
    shell: process.platform === 'win32' || /\.(cmd|bat)$/i.test(bin),
    env: { REMOTION_PROPS_DIR: path.dirname(manifest.files.props), PYTHONIOENCODING: 'utf-8' },
    shellLine: [bin, ...args].join(' '),
  };
}

function command(manifest, ctx = {}) {
  return buildCommand(manifest, ctx);
}

function writeReport(manifest, gates, warnings) {
  const report = {
    schema: REPORT_SCHEMA,
    createdAt: new Date().toISOString(),
    skill: 'news',
    slug: manifest.slug,
    renderer: manifest.renderer,
    files: { video: manifest.files.video, props: manifest.files.props, report: manifest.files.report },
    gates,
    warnings,
  };
  try {
    fs.mkdirSync(path.dirname(manifest.files.report), { recursive: true });
    fs.writeFileSync(manifest.files.report, JSON.stringify(report, null, 2) + '\n', 'utf8');
  } catch { /* 보고서를 못 써도 등록 판정에는 지장이 없다 */ }
  return report;
}

function collect({ exitCode, signal, error, manifest } = {}) {
  if (error) return { ok: false, error: 'Remotion 렌더를 실행하지 못했습니다: ' + error.message, warnings: [] };
  if (signal) return { ok: false, error: 'Remotion 렌더가 중단되었습니다 (신호 ' + signal + ')', warnings: [] };
  const propsOk = Boolean(manifest?.files?.props && fs.existsSync(manifest.files.props));
  let bytes = 0;
  try {
    if (manifest?.files?.video && fs.existsSync(manifest.files.video)) {
      bytes = fs.statSync(manifest.files.video).size;
    }
  } catch { bytes = 0; }
  const gates = {
    N1_render: { ok: exitCode === 0, code: exitCode },
    N2_file: { ok: bytes > 0, bytes },
    N3_props: { ok: propsOk },
  };
  const warnings = [...(manifest?.warnings || [])];
  writeReport(manifest, gates, warnings);
  if (!gates.N1_render.ok) {
    return { ok: false, error: 'Remotion 뉴스판 렌더가 실패했습니다 (종료 코드 ' + exitCode + ')', gates, warnings };
  }
  if (!gates.N2_file.ok) {
    return { ok: false, error: 'Remotion 렌더 결과 MP4를 찾을 수 없습니다: ' + (manifest?.files?.video || ''), gates, warnings };
  }
  return { ok: true, videoPath: manifest.files.video, gates, warnings,
    duration: manifest?.duration_s ?? null, report: manifest.files.report };
}

module.exports = {
  id: 'news',
  label: '뉴스(Remotion)',
  templates: ['news'],
  aspects: ['9:16', '16:9'],
  stages: [
    { id: 'export', label: '뉴스판 입력', weight: 10 },
    { id: 'render', label: 'Remotion 렌더', weight: 80 },
    { id: 'register', label: '결과물 등록', weight: 10 },
  ],
  check,
  prepare,
  command,
  collect,
  buildCommand,
  writeReport,
  DEFAULT_COMPOSITION,
  DEFAULT_ENTRY,
  MANIFEST_SCHEMA,
  REPORT_SCHEMA,
  remotionBin,
  compositionFor,
  entryFor,
  concurrencyFor,
};
