// 렌더러 report(`*_report.json`) 해석과 등록 판정.
// Phase 4: 완제품 MP4가 정상인데 게이트 경고(exit 3) 때문에 결과물을 잃지 않도록,
// "파일이 실제로 있는가" + "오디오/포맷 게이트가 통과했는가"를 등록의 필수 조건으로 두고
// 나머지 실패 게이트는 경고로 남긴다.
const fs = require('node:fs');

// MP4 자체가 깨졌을 때만 등록을 막는 게이트. 여기 없으면 굽지 않는다.
const REQUIRED_GATES = ['G3_audio', 'G4_format'];

function read(file) {
  if (typeof file !== 'string' || !file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return doc && typeof doc === 'object' ? doc : null;
  } catch {
    return null;
  }
}

function gateOk(gates, id) {
  const gate = gates && typeof gates === 'object' ? gates[id] : null;
  if (!gate || typeof gate !== 'object' || gate.ok === undefined) return null;
  return Boolean(gate.ok);
}

function failedGates(gates) {
  if (!gates || typeof gates !== 'object') return [];
  return Object.entries(gates)
    .filter(([, gate]) => gate && typeof gate === 'object' && gate.ok === false)
    .map(([id]) => id);
}

function durationWarning(gates, planned) {
  const gate = gates && gates.G2_duration;
  if (!gate || gate.ok !== false) return null;
  const actual = Number(gate.actual);
  const expect = Number(gate.expect ?? planned);
  const actualText = Number.isFinite(actual) ? Math.round(actual * 100) / 100 : '?';
  const expectText = Number.isFinite(expect) ? Math.round(expect * 100) / 100 : '?';
  return '영상 길이가 계획과 다릅니다 (G2_duration: ' + actualText + '초 / 계획 ' + expectText +
    '초) — 완제품은 등록했습니다';
}

function gateWarning(id, gate) {
  if (id === 'G2_duration') return null;
  const detail = gate && typeof gate === 'object'
    ? Object.entries(gate).filter(([key]) => key !== 'ok').slice(0, 2)
      .map(([key, value]) => key + '=' + String(value)).join(' ')
    : '';
  return '게이트 ' + id + ' 실패' + (detail ? ' (' + detail + ')' : '') + ' — 완제품은 등록했습니다';
}

function fileBytes(file) {
  try {
    if (typeof file !== 'string' || !file || !fs.existsSync(file)) return 0;
    const stat = fs.statSync(file);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

/**
 * sian 렌더 결과 등록 판정.
 * @returns {{ok:boolean, videoPath:string|null, bytes:number, gates:object|null,
 *   warnings:string[], error:string|null, duration:number|null}}
 */
function decideSianRegistration({ exitCode = 0, result = null, report = null, videoPath = null } = {}) {
  const gates = (report && report.gates) || (result && result.gates) || null;
  const candidate = videoPath
    || (report && report.files && report.files.video)
    || (result && result.video)
    || null;
  const bytes = fileBytes(candidate);
  const duration = Number(report?.files?.duration ?? result?.duration ?? report?.duration ?? NaN);
  const base = { videoPath: candidate, bytes, gates, warnings: [], error: null,
    duration: Number.isFinite(duration) ? duration : null };

  if (!candidate || !bytes) {
    return { ...base, ok: false, videoPath: null,
      error: 'sian 렌더 결과 MP4를 찾을 수 없습니다: ' + (candidate || '(경로 없음)') };
  }
  if (gates && gates.G0_render && gates.G0_render.ok === false) {
    return { ...base, ok: false,
      error: 'sian 렌더가 완료되지 않았습니다: ' + (gates.G0_render.error || 'G0_render 실패') };
  }
  for (const id of REQUIRED_GATES) {
    if (gateOk(gates, id) === false) {
      return { ...base, ok: false, error: 'sian ' + id + ' 게이트를 통과하지 못했습니다 (완제품 미등록)' };
    }
  }
  if (exitCode === 0 && !(result && result.ok === false)) {
    return { ...base, ok: true };
  }
  const warnings = [];
  for (const id of failedGates(gates)) {
    const warning = id === 'G2_duration'
      ? durationWarning(gates, report?.project?.duration_s)
      : gateWarning(id, gates[id]);
    if (warning) warnings.push(warning);
  }
  if (!warnings.length) {
    warnings.push('렌더러가 종료 코드 ' + exitCode + '를 반환했지만 완제품 MP4는 정상입니다 — 등록했습니다');
  }
  return { ...base, ok: true, warnings };
}

module.exports = {
  REQUIRED_GATES,
  read,
  failedGates,
  gateOk,
  durationWarning,
  fileBytes,
  decideSianRegistration,
};
