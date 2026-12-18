// 음성·효과음(voice_studio) 굽기 스킬.
//   프로젝트/브리지 → voice_script_v1 → TTS 백엔드(edge·gptsovits·command) → 컷별 실측(dialogue.wav)
//   → voice_report_v1(싱크 [-0.5, +0.3]초·효과음 라이선스) → 굽기 등록(bake.js가 stories.voice에 저장).
// 계약·게이트: openspec/changes/phase5-voice-studio-plugin/design.md, docs/specs/voice_studio_contract.md
// 원칙: 합성 후 배속 압축(atempo/asetrate)으로 길이를 맞추지 않는다. 길면 문장 분할, 짧으면 대사 보강·컷 축소.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const { validateBridge, projectToBridge } = require('../bridgeContract');
const { slugify, exportRoot } = require('../sianExport');
const { ASPECTS, normalizeAspect } = require('../aspect');
const { assetDir } = require('../assets');

const execFileAsync = promisify(execFile);

const SCRIPT_SCHEMA = 'voice_script_v1';
const REPORT_SCHEMA = 'voice_report_v1';
const MANIFEST_SCHEMA = 'voice_studio_manifest_v1';
const SFX_LIBRARY_SCHEMA = 'sfx_library_v1';
const SAMPLE_RATE = 48000;
const LEAD_S = 0.15;
const SYNC_BAND = { min: -0.5, max: 0.3 };
const DEFAULT_SFX_AT_S = 0.4;
const DEFAULT_SFX_GAIN_DB = -6;
const MAX_TEXT = 300;
const TTS_TIMEOUT_MS = 120000;
const DEFAULT_PROFILE_NAME = 'narrator';
const DEFAULT_PROFILE = {
  engine: 'edge',
  voice: 'ko-KR-SunHiNeural',
  speed: 1,
  ref_wav: null,
  ref_text: null,
  license: 'n/a',
};
const BACKENDS = ['edge', 'gptsovits', 'command'];
const LICENSE_ALLOWED = ['cc0', 'public-domain', 'pd', 'publicdomain', 'cc-by', 'cc-by-4.0', 'cc-by-3.0', 'local', 'self'];
const LICENSE_BLOCKED = ['cc-by-nc', 'cc-by-nc-sa', 'cc-by-nc-nd', 'nc', 'noncommercial', 'non-commercial'];

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const round = (value, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};
const safeJson = text => {
  try { return JSON.parse(text); } catch { return null; }
};
const readJson = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
};
const ensureDir = dir => { fs.mkdirSync(dir, { recursive: true }); return dir; };

// ---------------------------------------------------------------- 환경·실행 파일

function envValue(name, env = process.env) {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeBackend(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'edge' || raw === 'edge-tts' || raw === 'edgetts') return 'edge';
  if (raw === 'gptsovits' || raw === 'gpt-sovits' || raw === 'gpt_sovits' || raw === 'sovits') return 'gptsovits';
  if (raw === 'command' || raw === 'cmd' || raw === 'cli' || raw === 'legacy' || raw === 'script') return 'command';
  throw new Error('지원하지 않는 TTS 백엔드입니다: ' + value + ' (' + BACKENDS.join(', ') + ' 중 하나)');
}

/** 백엔드 결정: VOICE_TTS_BACKEND > 프로필 engine > VOICE_TTS_CMD > VOICE_GPTSOVITS_URL > edge. */
function backendFor(profile = {}, env = process.env) {
  const explicit = normalizeBackend(envValue('VOICE_TTS_BACKEND', env));
  if (explicit) return explicit;
  const engine = normalizeBackend(profile.engine);
  if (engine) return engine;
  if (envValue('VOICE_TTS_CMD', env)) return 'command';
  if (envValue('VOICE_GPTSOVITS_URL', env)) return 'gptsovits';
  return 'edge';
}

function gptsovitsUrl(env = process.env) {
  return envValue('VOICE_GPTSOVITS_URL', env) || 'http://127.0.0.1:9880/tts';
}

function ffmpegBin(env = process.env) {
  const configured = envValue('VOICE_FFMPEG_BIN', env) || envValue('FFMPEG_PATH', env);
  if (configured) return configured;
  try {
    const bundled = require('ffmpeg-static');
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch { /* ffmpeg-static이 없으면 PATH의 ffmpeg를 쓴다 */ }
  return 'ffmpeg';
}

function edgeBin(env = process.env) {
  return envValue('VOICE_EDGE_TTS_BIN', env) || 'edge-tts';
}

function pythonBin(env = process.env) {
  return envValue('VOICE_PYTHON', env) || envValue('SIAN_PYTHON', env) || 'python';
}

// ---------------------------------------------------------------- 프로필

function normalizeProfile(name, raw) {
  const source = isObject(raw) ? raw : {};
  const speed = Number(source.speed);
  return {
    name,
    engine: typeof source.engine === 'string' && source.engine.trim() ? source.engine.trim().toLowerCase() : null,
    voice: typeof source.voice === 'string' && source.voice.trim() ? source.voice.trim() : null,
    speed: Number.isFinite(speed) && speed > 0.5 && speed < 2 ? speed : 1,
    ref_wav: typeof source.ref_wav === 'string' && source.ref_wav.trim() ? source.ref_wav.trim() : null,
    ref_text: typeof source.ref_text === 'string' ? source.ref_text.slice(0, 400) : null,
    license: typeof source.license === 'string' ? source.license.trim().toLowerCase() : 'n/a',
    license_note: typeof source.license_note === 'string' ? source.license_note.slice(0, 300) : null,
  };
}

function profileFileFor({ project, shortMakerDir, env = process.env } = {}) {
  const configured = envValue('VOICE_PROFILES', env);
  if (configured) return configured;
  const fromProject = project?.voice?.profiles_file;
  if (typeof fromProject === 'string' && fromProject.trim()) return fromProject.trim();
  if (shortMakerDir && fs.existsSync(shortMakerDir)) {
    const candidate = path.join(path.resolve(shortMakerDir), 'audio_studio', 'config', 'voice_profiles.json');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** 프로필 해석: project.voice.profiles > VOICE_PROFILES 파일 > 내장 기본값. */
function profilesFor({ project, shortMakerDir, env = process.env } = {}) {
  const warnings = [];
  const fromProject = isObject(project?.voice?.profiles) ? project.voice.profiles : null;
  let source = fromProject;
  let sourceLabel = 'project.voice.profiles';
  if (!source) {
    const file = profileFileFor({ project, shortMakerDir, env });
    if (file) {
      if (fs.existsSync(file)) {
        const parsed = readJson(file);
        if (isObject(parsed?.profiles)) {
          source = parsed.profiles;
          sourceLabel = file;
        } else {
          warnings.push('음성 프로필 파일을 읽지 못했습니다: ' + file);
        }
      } else {
        warnings.push('음성 프로필 파일이 없습니다: ' + file);
      }
    }
  }
  const profiles = {};
  for (const [name, raw] of Object.entries(source || {})) {
    if (!/^[\w가-힣.\- ]{1,40}$/.test(name)) continue;
    profiles[name] = normalizeProfile(name, raw);
  }
  if (!Object.keys(profiles).length) {
    profiles[DEFAULT_PROFILE_NAME] = normalizeProfile(DEFAULT_PROFILE_NAME, DEFAULT_PROFILE);
  }
  let defaultName = typeof project?.voice?.default === 'string' && project.voice.default.trim()
    ? project.voice.default.trim() : null;
  if (!defaultName || !profiles[defaultName]) {
    defaultName = profiles[DEFAULT_PROFILE_NAME] ? DEFAULT_PROFILE_NAME : Object.keys(profiles)[0];
  }
  return { profiles, defaultName, source: sourceLabel, warnings };
}

function profileForName(resolved, speaker) {
  const wanted = String(speaker || DEFAULT_PROFILE_NAME).trim() || DEFAULT_PROFILE_NAME;
  if (resolved.profiles[wanted]) return resolved.profiles[wanted];
  return resolved.profiles[resolved.defaultName] || normalizeProfile(DEFAULT_PROFILE_NAME, DEFAULT_PROFILE);
}

// ---------------------------------------------------------------- 효과음 라이브러리

function licenseState(license) {
  const value = String(license || '').trim().toLowerCase();
  if (!value || value === 'n/a' || value === 'unknown') return { ok: false, reason: '라이선스가 기록되지 않았습니다' };
  if (LICENSE_BLOCKED.includes(value)) return { ok: false, reason: '상업 이용이 금지된 라이선스입니다 (' + value + ')' };
  if (LICENSE_ALLOWED.includes(value)) return { ok: true, license: value };
  return { ok: false, reason: '허용 목록에 없는 라이선스입니다 (' + value + ')' };
}

function sfxLibraryFor({ project, outDir, env = process.env } = {}) {
  const configured = envValue('VOICE_SFX_LIBRARY', env);
  const fromProject = typeof project?.voice?.sfx_library === 'string' ? project.voice.sfx_library.trim() : '';
  const candidates = [configured, fromProject, path.join(outDir || '.', 'sfx_library.json')].filter(Boolean);
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const parsed = readJson(file);
    if (parsed && Array.isArray(parsed.items)) {
      return { file: path.resolve(file), baseDir: path.dirname(path.resolve(file)), items: parsed.items };
    }
  }
  return { file: candidates[0] ? path.resolve(candidates[0]) : null, baseDir: null, items: [] };
}

/** 컷의 sfx 항목을 {id, at_s, gain_db}로 정규화한다(문자열 또는 객체). */
function normalizeSfxEntries(sfx) {
  if (!Array.isArray(sfx)) return [];
  const out = [];
  for (const entry of sfx.slice(0, 8)) {
    if (typeof entry === 'string' && entry.trim()) {
      out.push({ id: entry.trim().slice(0, 80), at_s: DEFAULT_SFX_AT_S, gain_db: DEFAULT_SFX_GAIN_DB });
      continue;
    }
    if (isObject(entry) && typeof entry.id === 'string' && entry.id.trim()) {
      const at = Number(entry.at);
      const gain = Number(entry.gain_db);
      out.push({
        id: entry.id.trim().slice(0, 80),
        at_s: Number.isFinite(at) && at >= 0 && at <= 15 ? round(at, 2) : DEFAULT_SFX_AT_S,
        gain_db: Number.isFinite(gain) && gain >= -60 && gain <= 12 ? round(gain, 1) : DEFAULT_SFX_GAIN_DB,
      });
    }
  }
  return out;
}

/** 효과음 이벤트·차단 목록. 라이선스 미기록·비상업 자산은 쓰지 않고 사유를 남긴다. */
function planSfx({ shots, library }) {
  const index = new Map();
  for (const item of library.items) {
    if (!isObject(item) || typeof item.id !== 'string' || !item.id.trim()) continue;
    index.set(item.id.trim(), item);
  }
  const events = [];
  const blocked = [];
  for (const shot of shots) {
    for (const entry of shot.sfx || []) {
      const base = { shot: shot.index, index: shot.index, id: entry.id };
      const item = index.get(entry.id);
      if (!item) {
        blocked.push({ ...base, reason: '효과음 라이브러리에 없는 id입니다' });
        continue;
      }
      const state = licenseState(item.license);
      if (!state.ok) {
        blocked.push({ ...base, reason: state.reason });
        continue;
      }
      if (state.license.startsWith('cc-by') && !(typeof item.attribution === 'string' && item.attribution.trim())) {
        blocked.push({ ...base, reason: 'CC-BY 자산에 저작자 표시(attribution)가 없습니다' });
        continue;
      }
      const file = typeof item.file === 'string' ? item.file.trim() : '';
      if (!file) {
        blocked.push({ ...base, reason: '효과음 파일 경로가 비어 있습니다' });
        continue;
      }
      const absolute = path.isAbsolute(file) ? file : path.join(library.baseDir || '.', file);
      if (!fs.existsSync(absolute)) {
        blocked.push({ ...base, reason: '효과음 파일을 찾지 못했습니다: ' + absolute });
        continue;
      }
      events.push({
        shot: shot.index,
        index: shot.index,
        id: entry.id,
        file: absolute,
        at_s: round(entry.at_s, 2),
        mix_at_s: round(shot.at_s + entry.at_s, 2),
        gain_db: entry.gain_db,
        license: state.license,
        attribution: typeof item.attribution === 'string' ? item.attribution.trim() : null,
        source_url: typeof item.source_url === 'string' ? item.source_url.trim() : null,
        tags: Array.isArray(item.tags) ? item.tags.slice(0, 6).map(tag => String(tag).slice(0, 20)) : [],
      });
    }
  }
  return { events, blocked };
}

function mixHintFor(events, dialogueFile) {
  if (!events.length) return null;
  const parts = events.map((event, i) => {
    const delay = Math.round(event.mix_at_s * 1000);
    return '[' + (i + 1) + ':a]adelay=' + delay + '|' + delay + ',volume=' + event.gain_db + 'dB[sfx' + (i + 1) + ']';
  });
  const labels = events.map((_event, i) => '[sfx' + (i + 1) + ']').join('');
  return 'ffmpeg -i "' + (dialogueFile || 'dialogue.wav') + '" -i <효과음들> -filter_complex "' +
    parts.join(';') + ';[0:a]' + labels + 'amix=inputs=' + (events.length + 1) +
    ':duration=first:dropout_transition=0[mix]" -map "[mix]" dialogue_mix.wav';
}

// ---------------------------------------------------------------- 스크립트(prepare)

function sourceDoc({ project, bridge } = {}) {
  if (bridge) {
    const errors = validateBridge(bridge);
    if (errors.length) throw new Error('브리지 계약 검증 실패: ' + errors.join('; '));
    return { doc: bridge, from: 'bridge' };
  }
  if (project) return { doc: projectToBridge(project), from: 'project' };
  throw new Error('project 또는 bridge가 필요합니다');
}

function shotRowsFor(doc, outDir) {
  const warnings = [];
  const shotsDir = path.join(outDir, 'voice', 'shots');
  const shots = doc.shots.map((shot, i) => {
    const id = 'shot_' + String(i + 1).padStart(2, '0');
    const speaker = String(shot.speaker || DEFAULT_PROFILE_NAME).trim() || DEFAULT_PROFILE_NAME;
    const text = String(shot.line || '').replace(/\s+/g, ' ').trim();
    const cut_s = round(Number(shot.duration) || 0);
    const start_s = round(Number(shot.start) || 0);
    const silent = !text || speaker === 'silent';
    if (!silent && text.length > MAX_TEXT) {
      warnings.push('컷 ' + (i + 1) + ': 대사가 ' + MAX_TEXT + '자를 넘어 앞부분만 합성합니다');
    }
    return {
      index: i,
      id,
      speaker,
      text: silent ? '' : text.slice(0, MAX_TEXT),
      cut_s,
      start_s,
      at_s: round(start_s + LEAD_S),
      sfx: normalizeSfxEntries(shot.sfx),
      wav: path.join(shotsDir, id + '.wav'),
      measured_s: null,
      status: silent ? 'silent' : 'pending',
    };
  });
  if (!shots.some(shot => shot.status !== 'silent')) {
    warnings.push('합성할 대사가 없습니다 (모든 컷이 무음)');
  }
  for (const shot of shots) {
    if (shot.status === 'silent' && shot.cut_s > 3) {
      warnings.push('컷 ' + (shot.index + 1) + ': 대사 없는 ' + shot.cut_s + '초 컷입니다');
    }
  }
  return { shots, shotsDir, warnings };
}

function buildScript({ project, bridge, outDir, shortMakerDir, env = process.env } = {}) {
  const { doc, from } = sourceDoc({ project, bridge });
  const meta = doc.project;
  const aspect = normalizeAspect(meta.aspect);
  const dims = ASPECTS[aspect];
  const title = meta.title || 'Untitled';
  const slug = slugify(meta.slug && meta.slug !== 'storygen_project' ? meta.slug : title);
  const targetDir = path.resolve(outDir || path.join(exportRoot(), slug + '_voice'));
  const resolved = profilesFor({ project, shortMakerDir, env });
  const { shots, shotsDir, warnings } = shotRowsFor(doc, targetDir);
  const warningsAll = [...resolved.warnings, ...warnings];

  const defaultProfile = profileForName(resolved, resolved.defaultName);
  const backend = backendFor(defaultProfile, env);

  for (const shot of shots) {
    if (shot.status === 'silent') continue;
    const profile = profileForName(resolved, shot.speaker);
    shot.profile = profile.name;
    shot.backend = backendFor(profile, env);
    if (!resolved.profiles[shot.speaker] && shot.speaker !== resolved.defaultName) {
      warningsAll.push('화자 "' + shot.speaker + '"의 프로필이 없어 기본 프로필(' + profile.name + ')로 합성합니다');
    }
  }

  const library = sfxLibraryFor({ project, outDir: targetDir, env });
  if (!library.file) warningsAll.push('효과음 라이브러리(sfx_library.json)가 없어 sfx는 모두 차단됩니다');
  else if (!library.items.length) warningsAll.push('효과음 라이브러리가 비어 있습니다: ' + library.file);

  const sfx = planSfx({ shots, library });

  const script = {
    schema: SCRIPT_SCHEMA,
    generatedAt: new Date().toISOString(),
    source: from,
    project: {
      id: project?.id || null,
      title,
      slug,
      aspect,
      width: dims.width,
      height: dims.height,
      fps: Number(meta.fps) || 30,
      template: meta.template || 'cartoon',
      duration_s: round(Number(meta.duration_s) || 0),
    },
    backend,
    sample_rate: SAMPLE_RATE,
    lead_s: LEAD_S,
    sync_band: { ...SYNC_BAND },
    profiles: Object.fromEntries(Object.entries(resolved.profiles).map(([name, profile]) => [name, { ...profile }])),
    default_profile: resolved.defaultName,
    shots,
    sfx: { library: library.file, library_items: library.items.length, planned: sfx.events, blocked: sfx.blocked },
    output: {
      dialogue: path.join(targetDir, 'voice', 'dialogue.wav'),
      report: path.join(targetDir, 'voice_report.json'),
      shotsDir,
    },
    warnings: [...new Set(warningsAll)].slice(0, 20),
  };
  return { script, doc, targetDir, resolved, backend, shotsDir };
}

// ---------------------------------------------------------------- WAV 유틸

function readWav(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) throw new Error('WAV 파일이 비어 있거나 너무 짧습니다');
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('WAV 형식이 아닙니다 (RIFF/WAVE 헤더 없음)');
  }
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buffer.readUInt16LE(start),
        channels: buffer.readUInt16LE(start + 2),
        sampleRate: buffer.readUInt32LE(start + 4),
        bits: buffer.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      data = buffer.subarray(start, Math.min(buffer.length, start + size));
    }
    offset = start + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV의 fmt/data 청크를 찾지 못했습니다');
  return { ...fmt, data };
}

function wavHeader({ sampleRate, channels, bits, dataLength }) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * bits / 8, 28);
  header.writeUInt16LE(channels * bits / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataLength, 40);
  return header;
}

/** 컷별 WAV를 at_s 위치에 그대로 복사해 하나의 PCM 트랙으로 만든다(리샘플·amix 없음). */
function assembleDialogue({ shotRows, totalS, sampleRate = SAMPLE_RATE, target }) {
  const totalSamples = Math.max(1, Math.round(totalS * sampleRate));
  const out = Buffer.alloc(totalSamples * 2);
  let peak = 0;
  let placed = 0;
  for (const row of shotRows) {
    if (!row.wav || row.status === 'silent') continue;
    if (!fs.existsSync(row.wav)) continue;
    const wav = readWav(fs.readFileSync(row.wav));
    if (wav.sampleRate !== sampleRate || wav.channels !== 1 || wav.bits !== 16) {
      throw new Error('컷 ' + (row.index + 1) + ': 음성이 ' + sampleRate + 'Hz mono 16bit가 아닙니다');
    }
    const offset = Math.round(row.at_s * sampleRate) * 2;
    const limit = Math.max(0, out.length - offset);
    const chunk = wav.data.subarray(0, Math.min(wav.data.length, limit));
    chunk.copy(out, offset);
    placed += chunk.length / 2;
    for (let i = 0; i < chunk.length; i += 2) {
      const value = Math.abs(chunk.readInt16LE(i));
      if (value > peak) peak = value;
    }
  }
  ensureDir(path.dirname(target));
  fs.writeFileSync(target, Buffer.concat([wavHeader({
    sampleRate, channels: 1, bits: 16, dataLength: out.length,
  }), out]));
  const dbfs = peak > 0 ? round(20 * Math.log10(peak / 32768), 1) : -120;
  return { bytes: out.length + 44, duration_s: round(totalSamples / sampleRate), peak_dbfs: dbfs, placed_samples: placed };
}

// ---------------------------------------------------------------- TTS 백엔드

function ratePercent(speed) {
  const percent = Math.round((Number(speed) - 1) * 100);
  return (percent >= 0 ? '+' : '') + percent + '%';
}

async function runCommand(bin, args, options = {}) {
  try {
    const result = await execFileAsync(bin, args, {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env || {}) },
      timeout: options.timeout || TTS_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      shell: Boolean(options.shell),
    });
    return { stdout: result.stdout || '', stderr: result.stderr || '' };
  } catch (error) {
    const output = String(error.stderr || error.stdout || '').trim().split('\n').slice(-1)[0] || error.message;
    throw new Error((options.label || bin) + ' 실행에 실패했습니다: ' + output);
  }
}

async function synthesizeEdge({ profile, text, rawPath, env = process.env }) {
  const bin = edgeBin(env);
  const voice = profile.voice || DEFAULT_PROFILE.voice;
  const args = ['--voice', voice, '--text', text, '--write-media', rawPath];
  if (profile.speed && profile.speed !== 1) args.push('--rate', ratePercent(profile.speed));
  try {
    await runCommand(bin, args, { label: 'Edge TTS(' + bin + ')', env });
  } catch (error) {
    throw new Error(error.message + ' — edge-tts 설치(pip install edge-tts)와 VOICE_EDGE_TTS_BIN을 확인하세요');
  }
  if (!fs.existsSync(rawPath)) throw new Error('Edge TTS가 음성 파일을 만들지 않았습니다: ' + rawPath);
}

async function synthesizeGptsovits({ profile, text, rawPath, env = process.env }) {
  if (!profile.ref_wav || !fs.existsSync(profile.ref_wav)) {
    throw new Error('GPT-SoVITS 참조 음성을 찾지 못했습니다: ' + (profile.ref_wav || '(없음)'));
  }
  const body = {
    text,
    text_lang: envValue('VOICE_GPTSOVITS_TEXT_LANG', env) || 'ko',
    ref_audio_path: profile.ref_wav,
    prompt_text: profile.ref_text || '',
    prompt_lang: envValue('VOICE_GPTSOVITS_PROMPT_LANG', env) || 'ko',
    media_type: 'wav',
    streaming_mode: false,
  };
  if (profile.speed && profile.speed !== 1) body.speed_factor = profile.speed;
  let response;
  try {
    response = await fetch(gptsovitsUrl(env), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error('GPT-SoVITS에 연결하지 못했습니다 (' + gptsovitsUrl(env) + '): ' + error.message);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error('GPT-SoVITS 음성 요청이 실패했습니다 (HTTP ' + response.status + ')' + (detail ? ' · ' + detail : ''));
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error('GPT-SoVITS가 빈 음성을 돌려줬습니다');
  fs.writeFileSync(rawPath, bytes);
}

async function synthesizeCommand({ profile, shot, rawPath, env = process.env }) {
  const template = envValue('VOICE_TTS_CMD', env);
  if (!template) throw new Error('VOICE_TTS_CMD가 비어 있습니다 (command 백엔드는 TTS 명령 템플릿이 필요합니다)');
  const textFile = rawPath + '.txt';
  fs.writeFileSync(textFile, shot.text, 'utf8');
  const filled = template.replace(/\{(out|text_file|voice|speaker|index|speed)\}/g, (match, key) => {
    if (key === 'out') return rawPath;
    if (key === 'text_file') return textFile;
    if (key === 'voice') return profile.voice || DEFAULT_PROFILE.voice;
    if (key === 'speaker') return shot.speaker;
    if (key === 'index') return String(shot.index + 1);
    return String(profile.speed || 1);
  });
  await runCommand(filled, [], { shell: true, label: 'VOICE_TTS_CMD', cwd: path.dirname(rawPath), env });
  if (!fs.existsSync(rawPath)) {
    throw new Error('TTS 명령이 출력 파일을 만들지 않았습니다: ' + rawPath + ' ({out} 자리 확인)');
  }
}

async function synthesize({ backend, profile, shot, rawPath, env = process.env }) {
  if (backend === 'edge') return synthesizeEdge({ profile, text: shot.text, rawPath, env });
  if (backend === 'gptsovits') return synthesizeGptsovits({ profile, text: shot.text, rawPath, env });
  if (backend === 'command') return synthesizeCommand({ profile, shot, rawPath, env });
  throw new Error('지원하지 않는 TTS 백엔드입니다: ' + backend);
}

function rawPathFor(backend, shot, env = process.env) {
  const dir = path.dirname(shot.wav);
  if (backend === 'edge') return path.join(dir, shot.id + '.mp3');
  const ext = backend === 'command' ? (envValue('VOICE_TTS_RAW_EXT', env) || 'wav') : 'wav';
  return path.join(dir, shot.id + '.raw.' + ext.replace(/^\./, ''));
}

async function normalizeWav(rawPath, target, env = process.env) {
  ensureDir(path.dirname(target));
  await runCommand(ffmpegBin(env), ['-nostdin', '-y', '-loglevel', 'error', '-i', rawPath,
    '-ar', String(SAMPLE_RATE), '-ac', '1', '-c:a', 'pcm_s16le', target], { label: 'ffmpeg 변환', env });
  if (!fs.existsSync(target)) throw new Error('ffmpeg가 WAV를 만들지 않았습니다: ' + target);
}

/** ffmpeg stderr의 Duration 줄로 컷 음성 길이를 실측한다(ffprobe 의존 없음). */
async function measureWav(file, env = process.env) {
  let stderr = '';
  try {
    const result = await runCommand(ffmpegBin(env), ['-nostdin', '-hide_banner', '-i', file, '-f', 'null', '-'],
      { label: 'ffmpeg 실측', env });
    stderr = result.stderr;
  } catch (error) {
    // -f null - 은 정상 종료지만, mock·구버전이 실패로 끝나도 stderr에 Duration이 있으면 읽는다.
    stderr = String(error.message || '');
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!match) throw error;
    return round(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]), 2);
  }
  const match = String(stderr).match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) throw new Error('음성 길이를 읽지 못했습니다: ' + file);
  return round(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]), 2);
}

// ---------------------------------------------------------------- 워커(실행)

function syncFailureMessage(row, delta) {
  const head = '컷 ' + (row.index + 1) + ': 음성이 컷보다 ';
  if (delta > SYNC_BAND.max) {
    return {
      message: head + round(delta, 1) + '초 깁니다 (측정 ' + row.measured_s + '초 / 컷 ' + row.cut_s +
        '초) — 문장을 2개로 나눠 다시 생성하거나 컷을 늘리세요 (배속 압축 금지)',
      resolution: 'split_sentence',
    };
  }
  return {
    message: head + round(Math.abs(delta), 1) + '초 짧습니다 (측정 ' + row.measured_s + '초 / 컷 ' + row.cut_s +
      '초) — 대사를 보강하거나 컷을 줄이세요',
    resolution: 'tighten_cut',
  };
}

async function runVoice(script, options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  const log = options.log || (line => console.log(line));
  const shotsDir = script.output.shotsDir;
  ensureDir(shotsDir);
  ensureDir(path.dirname(script.output.dialogue));
  const warnings = [...(script.warnings || [])];
  const rows = script.shots.map(shot => ({ ...shot }));
  const failures = [];
  let synthesized = 0;

  const speaking = rows.filter(row => row.status !== 'silent');
  log('음성 대본 ' + rows.length + '컷 (합성 ' + speaking.length + '컷 · 백엔드 ' + script.backend + ')');

  for (const [order, row] of speaking.entries()) {
    const profile = script.profiles[row.profile] || script.profiles[script.default_profile] || DEFAULT_PROFILE;
    const backend = row.backend || script.backend;
    const raw = rawPathFor(backend, row, env);
    try {
      await synthesize({ backend, profile: normalizeProfile(row.profile, profile), shot: row, rawPath: raw, env });
      await normalizeWav(raw, row.wav, env);
      row.measured_s = await measureWav(row.wav, env);
      synthesized += 1;
      const delta = round(row.measured_s - row.cut_s);
      row.delta_s = delta;
      if (delta > SYNC_BAND.max || delta < SYNC_BAND.min) {
        const failure = syncFailureMessage(row, delta);
        row.status = 'fail';
        row.guidance = failure.resolution;
        row.message = failure.message;
        failures.push({ index: row.index, id: row.id, message: failure.message, resolution: failure.resolution,
          measured_s: row.measured_s, cut_s: row.cut_s, delta_s: delta });
      } else {
        row.status = 'ok';
      }
      log('컷 ' + (row.index + 1) + '/' + rows.length + ' 음성 ' + row.measured_s + '초 (컷 ' + row.cut_s + '초)');
    } catch (error) {
      row.status = 'fail';
      row.message = error.message;
      synthesized += 1;
      failures.push({ index: row.index, id: row.id, message: error.message, resolution: 'synthesis_failed' });
      log('컷 ' + (row.index + 1) + ' 합성 실패: ' + error.message);
    }
    if (order === speaking.length - 1) log('TTS 합성 ' + synthesized + '/' + speaking.length + '컷 완료');
  }

  const syncFailed = failures.filter(item => item.resolution !== 'synthesis_failed');
  const synthFailed = failures.filter(item => item.resolution === 'synthesis_failed');

  const gates = {
    V1_synth: {
      ok: synthFailed.length === 0,
      ok_count: speaking.length - synthFailed.length,
      shot_count: speaking.length,
    },
    V2_sync: { ok: syncFailed.length === 0, band: [SYNC_BAND.min, SYNC_BAND.max], failed: syncFailed },
    V3_sfx_license: { ok: true, events: (script.sfx?.planned || []).length, blocked: (script.sfx?.blocked || []).length },
    V4_peak: { ok: true, dbfs: null },
    V5_format: { ok: true, sample_rate: SAMPLE_RATE, channels: 1, bits: 16, duration_s: null },
    V6_asr: { ok: null, cer: null },
  };

  let dialogue = null;
  if (gates.V1_synth.ok && gates.V2_sync.ok) {
    const totalS = Number(script.project?.duration_s) || rows.reduce((sum, row) => sum + row.cut_s, 0);
    try {
      dialogue = assembleDialogue({ shotRows: rows, totalS, target: script.output.dialogue });
      log('오디오 믹스 완료 · ' + dialogue.duration_s + '초 · 피크 ' + dialogue.peak_dbfs + ' dBFS');
    } catch (error) {
      gates.V5_format = { ...gates.V5_format, ok: false, error: error.message };
    }
  } else {
    warnings.push('싱크·합성 게이트를 통과하지 못해 dialogue.wav를 만들지 않았습니다');
  }

  if (dialogue) {
    gates.V4_peak = { ok: true, dbfs: dialogue.peak_dbfs };
    if (Number.isFinite(dialogue.peak_dbfs) && dialogue.peak_dbfs > -1) {
      warnings.push('음성 피크가 -1 dBFS를 넘습니다 (' + dialogue.peak_dbfs + ' dBFS) — 자동 압축하지 않았습니다. 프로필 음량을 낮추세요');
    }
    const expected = Number(script.project?.duration_s) || 0;
    const diff = Math.abs(dialogue.duration_s - expected);
    gates.V5_format = {
      ok: diff <= 0.1,
      sample_rate: SAMPLE_RATE,
      channels: 1,
      bits: 16,
      duration_s: dialogue.duration_s,
      expected_s: round(expected),
    };
    if (!gates.V5_format.ok) gates.V5_format.error = '만든 음성 길이가 프로젝트 길이와 다릅니다';
  }

  const ok = gates.V1_synth.ok && gates.V2_sync.ok && gates.V5_format.ok;
  const report = {
    schema: REPORT_SCHEMA,
    createdAt: new Date().toISOString(),
    project: script.project,
    backend: script.backend,
    sample_rate: SAMPLE_RATE,
    lead_s: LEAD_S,
    profiles: script.profiles,
    shots: rows.map(row => ({
      index: row.index,
      id: row.id,
      speaker: row.speaker,
      text: row.text,
      cut_s: row.cut_s,
      start_s: row.start_s,
      at_s: row.at_s,
      measured_s: row.measured_s ?? null,
      delta_s: row.delta_s ?? null,
      status: row.status,
      guidance: row.guidance || null,
      message: row.message || null,
      wav: row.status === 'silent' ? null : row.wav,
    })),
    dialogue: dialogue ? { file: script.output.dialogue, ...dialogue } : { file: null, bytes: 0, duration_s: null, peak_dbfs: null },
    sfx: {
      library: script.sfx?.library || null,
      library_items: script.sfx?.library_items || 0,
      events: script.sfx?.planned || [],
      blocked: script.sfx?.blocked || [],
      mix_hint: mixHintFor(script.sfx?.planned || [], script.output.dialogue),
    },
    gates,
    files: { script: script.output.script || null, dialogue: script.output.dialogue, report: script.output.report },
    warnings: [...new Set(warnings)].slice(0, 20),
  };
  ensureDir(path.dirname(script.output.report));
  fs.writeFileSync(script.output.report, JSON.stringify(report, null, 2) + '\n', 'utf8');

  const result = { ok, audio: ok ? script.output.dialogue : null, duration: dialogue?.duration_s ?? null, gates, bytes: dialogue?.bytes ?? 0 };
  log('RESULT ' + JSON.stringify(result));
  if (!ok) {
    const message = failures.length
      ? failures.map(item => item.message).join(' / ')
      : '음성 게이트를 통과하지 못했습니다 (V5_format)';
    log('음성 실패: ' + message);
  }
  return {
    ok,
    report,
    reportFile: script.output.report,
    audio: ok ? script.output.dialogue : null,
    duration: dialogue?.duration_s ?? null,
    bytes: dialogue?.bytes ?? 0,
    message: ok ? null : failures.map(item => item.message).join(' / '),
  };
}

// ---------------------------------------------------------------- 스킬 계약

function check({ project, shortMakerDir, env = process.env } = {}) {
  const warnings = [];
  const resolved = profilesFor({ project, shortMakerDir, env });
  warnings.push(...resolved.warnings);
  const profile = profileForName(resolved, resolved.defaultName);
  const backend = backendFor(profile, env);

  if (backend === 'command' && !envValue('VOICE_TTS_CMD', env)) {
    throw new Error('command 백엔드에는 VOICE_TTS_CMD가 필요합니다. 예: VOICE_TTS_CMD="say -v Yuna -o {out} -f {text_file}"');
  }
  if (backend === 'gptsovits') {
    const used = new Set([resolved.defaultName]);
    for (const shot of Array.isArray(project?.storyboard) ? project.storyboard : []) {
      const speaker = String(shot?.speaker || DEFAULT_PROFILE_NAME).trim();
      if (speaker && speaker !== 'silent') used.add(speaker);
    }
    const missing = [...used]
      .map(name => profileForName(resolved, name))
      .filter(entry => !entry.ref_wav || !fs.existsSync(entry.ref_wav));
    if (missing.length) {
      throw new Error('GPT-SoVITS 참조 음성을 찾지 못했습니다: ' +
        missing.map(entry => entry.name + ' → ' + (entry.ref_wav || '(없음)')).join(', ') +
        ' (voice_profiles.json의 ref_wav를 확인하세요)');
    }
    warnings.push('GPT-SoVITS API(' + gptsovitsUrl(env) + ')가 실행 중이어야 합니다');
  }
  if (backend === 'edge') {
    warnings.push('Edge TTS(edge-tts)가 설치되어 있어야 합니다 (VOICE_EDGE_TTS_BIN=' + edgeBin(env) + ')');
  }
  const root = shortMakerDir && fs.existsSync(shortMakerDir) ? path.resolve(shortMakerDir) : null;
  if (!root) warnings.push('SHORT_MAKER_DIR가 없습니다 — 음성은 단독으로 돌고, cartoon(sian) 연동은 나중에 필요합니다');
  return { backend, profile: profile.name, profiles: resolved.profiles, root, warnings };
}

function prepare(ctx = {}) {
  const { project, bridge, shortMakerDir, outDir, env = process.env } = ctx;
  const checked = check({ project, shortMakerDir, env });
  const built = buildScript({ project, bridge, outDir, shortMakerDir, env });
  const script = built.script;
  const warnings = [...new Set([...(checked.warnings || []), ...script.warnings])];
  const manifest = {
    schema: MANIFEST_SCHEMA,
    createdAt: new Date().toISOString(),
    skill: 'voice_studio',
    slug: script.project.slug,
    title: script.project.title,
    aspect: script.project.aspect,
    template: script.project.template,
    project: { id: script.project.id },
    outDir: built.targetDir,
    backend: script.backend,
    profile: built.resolved.defaultName,
    files: {
      script: path.join(built.targetDir, 'voice_script.json'),
      report: script.output.report,
      dialogue: script.output.dialogue,
      shotsDir: built.shotsDir,
    },
    shot_count: script.shots.length,
    speaking_count: script.shots.filter(shot => shot.status !== 'silent').length,
    duration_s: script.project.duration_s,
    sfx: { events: script.sfx.planned.length, blocked: script.sfx.blocked.length },
    warnings,
  };
  script.output.script = manifest.files.script;
  manifest.command = command(manifest);
  return {
    manifest,
    write: () => {
      ensureDir(manifest.outDir);
      ensureDir(manifest.files.shotsDir);
      fs.writeFileSync(manifest.files.script, JSON.stringify(script, null, 2) + '\n', 'utf8');
      return { scriptFile: manifest.files.script, shots: script.shots.length };
    },
  };
}

function command(manifest) {
  const bin = process.execPath;
  const args = [__filename, '--run', manifest.files.script];
  return {
    command: bin,
    args,
    cwd: path.dirname(__filename),
    shell: false,
    env: { PYTHONIOENCODING: 'utf-8' },
    shellLine: '"' + bin + '" "' + args[0] + '" --run "' + args[2] + '"',
  };
}

function collect({ exitCode, signal, error, manifest, deps = {} } = {}) {
  const warnings = [...(manifest?.warnings || [])];
  if (error) return { ok: false, error: '음성 합성을 실행하지 못했습니다: ' + error.message, warnings };
  if (signal) return { ok: false, error: '음성 합성이 중단되었습니다 (신호 ' + signal + ')', warnings };
  const reportFile = manifest?.files?.report;
  const report = reportFile ? readJson(reportFile) : null;
  if (!report) {
    return { ok: false, error: '음성 보고서를 찾을 수 없습니다: ' + (reportFile || '(경로 없음)'), warnings };
  }
  for (const warning of report.warnings || []) if (!warnings.includes(warning)) warnings.push(warning);
  const gates = report.gates || {};
  const syncFailed = Array.isArray(gates.V2_sync?.failed) ? gates.V2_sync.failed : [];
  const synthFailed = gates.V1_synth?.ok === false;
  const formatFailed = gates.V5_format?.ok === false;
  const ok = exitCode === 0 && !synthFailed && !formatFailed && gates.V2_sync?.ok !== false;
  if (!ok) {
    let message;
    if (syncFailed.length) message = syncFailed.map(item => item.message).join(' / ');
    else if (synthFailed) message = '음성 합성에 실패한 컷이 있습니다 (컷 ' + (gates.V1_synth?.shot_count || 0) + '개 중 ' +
      (gates.V1_synth?.ok_count || 0) + '개 성공)';
    else if (formatFailed) message = '음성 형식 게이트가 실패했습니다: ' + (gates.V5_format?.error || '48kHz mono PCM이 아닙니다');
    else message = '음성 합성이 실패했습니다 (종료 코드 ' + exitCode + ')';
    return { ok: false, error: message, gates, warnings, report: reportFile };
  }
  const audioPath = report.dialogue?.file || manifest?.files?.dialogue;
  if (!audioPath || !fs.existsSync(audioPath)) {
    return { ok: false, error: '음성 결과물을 찾을 수 없습니다: ' + (audioPath || '(경로 없음)'), gates, warnings, report: reportFile };
  }
  const track = {
    backend: report.backend || null,
    sample_rate: report.sample_rate || SAMPLE_RATE,
    duration_s: report.dialogue?.duration_s ?? null,
    shots: (report.shots || []).map(row => ({
      index: row.index, id: row.id, speaker: row.speaker,
      cut_s: row.cut_s, measured_s: row.measured_s, delta_s: row.delta_s,
      start_s: row.start_s, at_s: row.at_s, status: row.status,
    })),
    sfx: { events: report.sfx?.events || [], blocked: report.sfx?.blocked || [] },
    target: manifest?.template || null,
    project_id: manifest?.project?.id || null,
  };
  return {
    ok: true,
    audioPath,
    gates,
    warnings,
    duration: report.dialogue?.duration_s ?? report.project?.duration_s ?? null,
    report: reportFile,
    track,
  };
}

/** stories.voice(또는 음성 보고서 요약)를 news/cartoon이 쓰는 형태로 정규화한다. */
function voiceTrackFor(project) {
  let voice = project?.voice;
  if (typeof voice === 'string') voice = safeJson(voice);
  if (!isObject(voice) || !voice.file) return null;
  const file = String(voice.file);
  const absolute = path.join(assetDir, path.basename(file));
  return {
    file,
    path: fs.existsSync(absolute) ? absolute : null,
    url: typeof voice.url === 'string' ? voice.url : null,
    duration_s: Number.isFinite(Number(voice.duration_s)) ? Number(voice.duration_s) : null,
    backend: voice.backend || null,
    shots: Array.isArray(voice.shots) ? voice.shots : [],
    sfx: isObject(voice.sfx) ? voice.sfx : { events: [], blocked: [] },
    report: voice.report || null,
  };
}

// ---------------------------------------------------------------- CLI(워커)

async function main(argv = process.argv.slice(2)) {
  const runIndex = argv.indexOf('--run');
  if (runIndex === -1) {
    console.error('사용법: node voiceStudio.js --run <voice_script.json>');
    return 2;
  }
  const scriptPath = argv[runIndex + 1];
  if (!scriptPath || !fs.existsSync(scriptPath)) {
    console.error('음성 대본을 찾을 수 없습니다: ' + (scriptPath || '(없음)'));
    return 2;
  }
  const script = readJson(scriptPath);
  if (!script) {
    console.error('음성 대본 JSON을 읽지 못했습니다: ' + scriptPath);
    return 2;
  }
  try {
    const result = await runVoice(script);
    return result.ok ? 0 : 3;
  } catch (error) {
    console.error('음성 실패: ' + error.message);
    return 3;
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error('음성 실패: ' + error.message);
    process.exitCode = 3;
  });
}

module.exports = {
  id: 'voice_studio',
  label: '음성·효과음(voice_studio)',
  templates: ['voice_studio'],
  aspects: ['9:16', '16:9'],
  stages: [
    { id: 'export', label: '음성 대본', weight: 10 },
    { id: 'render', label: 'TTS 합성', weight: 80 },
    { id: 'register', label: '음성 트랙 등록', weight: 10 },
  ],
  check,
  prepare,
  command,
  collect,
  // 계약 확장점: newsProps가 음성 트랙을 읽고, 테스트·CLI가 내부를 직접 검증한다.
  buildScript,
  voiceTrackFor,
  planSfx,
  licenseState,
  profilesFor,
  backendFor,
  normalizeBackend,
  normalizeSfxEntries,
  assembleDialogue,
  readWav,
  measureWav,
  runVoice,
  main,
  SCRIPT_SCHEMA,
  REPORT_SCHEMA,
  MANIFEST_SCHEMA,
  SFX_LIBRARY_SCHEMA,
  SAMPLE_RATE,
  LEAD_S,
  SYNC_BAND,
  DEFAULT_PROFILE,
  BACKENDS,
};
