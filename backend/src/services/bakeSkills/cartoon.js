// 카툰(sian) 굽기 스킬: 브리지/프로젝트 → sian 입력 3종+manifest → sian_to_video.py 실행 → report 해석.
// Phase 4: 게이트 경고(exit 3)로 완제품을 버리지 않도록 bakeReport의 판정을 그대로 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const sianExport = require('../sianExport');
const bakeReport = require('../bakeReport');

function check({ shortMakerDir } = {}) {
  const raw = typeof shortMakerDir === 'string' ? shortMakerDir.trim() : '';
  if (!raw) throw new Error('SHORT_MAKER_DIR 환경 변수를 설정하세요. (short-maker 저장소 폴더 경로)');
  const root = path.resolve(raw);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('SHORT_MAKER_DIR 폴더를 찾을 수 없습니다: ' + root);
  }
  const script = path.join(root, 'scripts', 'sian_to_video.py');
  if (!fs.existsSync(script)) {
    throw new Error('sian_to_video.py를 찾을 수 없습니다: ' + script + ' (SHORT_MAKER_DIR를 확인하세요)');
  }
  return { root, script };
}

function prepare({ project, bridge, shortMakerDir, outDir, assetPaths } = {}) {
  const bundle = sianExport.buildSianExport({ project, bridge, shortMakerDir, outDir, assetPaths });
  return {
    manifest: bundle.manifest,
    write: () => sianExport.writeSianExport(bundle),
  };
}

function pythonFor({ options = {}, deps = {} } = {}) {
  return options.python || deps.python || process.env.SIAN_PYTHON || 'python';
}

function command(manifest, ctx = {}) {
  const { root } = check(ctx);
  return {
    command: pythonFor(ctx),
    args: [manifest.command.script, ...(manifest.command.args || [])],
    cwd: root,
    env: { PYTHONIOENCODING: 'utf-8' },
  };
}

/** sian 로그 이정표 → 렌더 단계 퍼센트(근사치). */
const MILESTONES = [
  { test: /컷\s*\d+개/, percent: 8 },
  { test: /자막|오버레이/, percent: 35 },
  { test: /모션 클립/, percent: 55 },
  { test: /오디오 믹스|음성·효과음/, percent: 78 },
  { test: /최종 mux|완료:/, percent: 94 },
];

function nextPercent(line, current) {
  let percent = Math.min(94, current + 3);
  for (const milestone of MILESTONES) {
    if (milestone.test.test(line)) percent = Math.max(percent, milestone.percent);
  }
  return Math.min(94, percent);
}

function collect({ exitCode, signal, error, manifest, result } = {}) {
  if (error) {
    return { ok: false, error: 'sian_to_video.py를 실행하지 못했습니다: ' + error.message, warnings: [] };
  }
  if (signal) {
    return { ok: false, error: 'sian_to_video.py가 중단되었습니다 (신호 ' + signal + ')', warnings: [] };
  }
  const report = bakeReport.read(manifest?.files?.report);
  const planned = manifest?.duration_s;
  const decision = bakeReport.decideSianRegistration({ exitCode, result, report,
    videoPath: (report?.files?.video) || (result?.video) || null });
  if (!decision.ok) {
    const tail = exitCode ? ' (종료 코드 ' + exitCode + ')' : '';
    return { ok: false, error: decision.error + tail, warnings: [] };
  }
  return {
    ok: true,
    videoPath: decision.videoPath,
    gates: decision.gates,
    duration: decision.duration,
    warnings: decision.warnings,
    report: manifest?.files?.report || null,
    plannedDuration: planned ?? null,
  };
}

module.exports = {
  id: 'cartoon',
  label: '카툰(sian)',
  templates: ['cartoon'],
  aspects: ['9:16', '16:9'],
  stages: [
    { id: 'export', label: '내보내기', weight: 5 },
    { id: 'render', label: 'sian 렌더', weight: 85 },
    { id: 'register', label: '결과물 등록', weight: 10 },
  ],
  check,
  prepare,
  command,
  collect,
  nextPercent,
  MILESTONES,
};
