const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fetch } = require('undici');
const { assetDir, publicUrl, hash } = require('./assets');
const { hasKey } = require('./models');
const { ffmpeg, encode, storeAudio } = require('./media');

const run = promisify(execFile);
const rate = 24000;
const voices = {
  macos: ['Tingting', 'Reed', 'Flo', 'Rocko', 'Shelley'].map(name => name + ' (Chinese (China mainland))'),
  minimax: ['News_Anchor', 'Gentleman', 'Warm_Bestie', 'Reliable_Executive', 'Sweet_Lady']
    .map(name => 'Chinese (Mandarin)_' + name),
};
const pending = new Map();

function config() {
  const provider = process.env.TTS_PROVIDER || (process.platform === 'darwin' ? 'macos' : 'off');
  const available = (provider === 'macos' && process.platform === 'darwin') ||
    (provider === 'minimax' && hasKey(process.env.MINIMAX_API_KEY));
  return { provider, available, voices: voices[provider] || [], paid: provider === 'minimax' };
}

function timecode(ms) {
  return new Date(ms).toISOString().slice(11, 23).replace('.', ',');
}

function timeline(shots, options = {}) {
  if (!Array.isArray(shots) || !shots.length || shots.length > 12) throw new Error('1~12개의 컷을 고르세요');
  let offset = 0;
  const assigned = new Map();
  const rows = [];
  for (const [i, shot] of shots.entries()) {
    const seconds = shot.duration;
    if (!Number.isInteger(seconds) || seconds < 4 || seconds > 15) throw new Error('컷 길이가 올바르지 않습니다');
    const text = String(shot.line || '').replace(/\s+/g, ' ').trim();
    const name = String(shot.speaker || 'narrator').trim();
    if (text.length > 120 || name.length > 80 || /[\u0000-\u001f]|\[\[|\]\]/.test(text)) throw new Error((i + 1) + '번째 컷의 대사 형식이나 길이가 올바르지 않습니다');
    if (text && name !== 'silent') {
      if (!assigned.has(name)) {
        const defaultIndex = name === 'narrator' ? 0 : 1 + [...assigned.keys()].filter(v => v !== 'narrator').length % 4;
        const selected = Object.hasOwn(options, name) ? options[name] : defaultIndex;
        if (!Number.isInteger(selected) || selected < 0 || selected > 4) throw new Error('음색 번호가 올바르지 않습니다');
        assigned.set(name, selected);
      }
      rows.push({ i, text, speaker: name, voice: assigned.get(name), start: offset + 180, end: offset + seconds * 1000 - 120 });
    }
    offset += seconds * 1000;
  }
  if (!rows.length) throw new Error('해설이나 대사를 한 줄 이상 넣으세요');
  return { rows, duration: offset };
}

async function miniMax(text, voice, model) {
  const base = process.env.MINIMAX_API_REGION === 'cn_zh' ? 'https://api.minimaxi.com' : 'https://api.minimax.io';
  const res = await fetch(base + '/v1/t2a_v2', {
    method: 'POST', signal: AbortSignal.timeout(120000),
    headers: { Authorization: 'Bearer ' + process.env.MINIMAX_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, text, stream: false, output_format: 'hex',
      voice_setting: { voice_id: voice, speed: 1 }, audio_setting: { format: 'mp3', sample_rate: rate, channel: 1 } }),
  });
  if (!res.ok) throw new Error('MiniMax 음성 요청에 실패했습니다 (' + res.status + ')');
  const json = await res.json();
  if (json.base_resp?.status_code || !json.data?.audio) throw new Error('MiniMax이 음성을 반환하지 않았습니다. 음색과 사용량을 확인하세요');
  return Buffer.from(json.data.audio, 'hex');
}

async function synthesize(text, voice, provider, folder) {
  const model = provider === 'macos' ? 'say' : process.env.MINIMAX_SPEECH_MODEL || 'speech-2.8-turbo';
  const key = hash(JSON.stringify([model, provider, voice, text]));
  const file = path.join(assetDir, key + '.pcm');
  try { return await fs.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (pending.has(key)) return pending.get(key);
  const work = (async () => {
    const source = path.join(folder, key + (provider === 'macos' ? '.aiff' : '.mp3'));
    if (provider === 'macos') {
      const script = path.join(folder, key + '.txt');
      await fs.writeFile(script, text);
      await run('/usr/bin/say', ['-v', voice, '-o', source, '-f', script], { timeout: 60000 });
    } else {
      await fs.writeFile(source, await miniMax(text, voice, model));
    }
    const local = path.join(folder, key + '.pcm');
    await encode(['-i', source, '-ar', String(rate), '-ac', '1', '-f', 's16le', local]);
    const pcm = await fs.readFile(local);
    if (!pcm.length) throw new Error('음원이 비어 있습니다');
    await fs.rename(local, file);
    return pcm;
  })();
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}

async function dub(shots, mapping, allowPaid) {
  const { provider, available, paid, voices: catalog } = config();
  if (!available) throw new Error('macOS에서 로컬 녹음을 쓰거나 MiniMax 음성을 설정하세요');
  if (paid && allowPaid !== true) throw new Error('유료 MiniMax 음성 서비스를 쓸지 확인해 주세요');
  const { rows, duration } = timeline(shots, mapping);
  const folder = await fs.mkdtemp(path.join(assetDir, '.speech-'));
  try {
    const mix = Buffer.alloc(duration * rate / 1000 * 2);
    const srt = [];
    for (const row of rows) {
      let audio = await synthesize(row.text, catalog[row.voice], provider, folder);
      const limit = (row.end - row.start) * rate / 1000 * 2;
      if (audio.length > limit) {
        const factor = audio.length / limit;
        if (factor > 1.4) throw new Error((row.i + 1) + '번째 컷의 대사가 너무 깁니다. 대사를 줄이거나 컷을 늘리세요');
        await fs.writeFile(path.join(folder, 'voice.pcm'), audio);
        const result = await run(ffmpeg, ['-loglevel', 'error', '-ar', String(rate), '-ac', '1', '-f', 's16le',
          '-i', path.join(folder, 'voice.pcm'), '-af', 'atempo=' + (factor * 1.025), '-f', 's16le', '-'],
          { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024, timeout: 30000 });
        audio = result.stdout;
        if (audio.length > limit) throw new Error((row.i + 1) + '번째 컷의 대사가 아직 깁니다. 줄여 주세요');
      }
      audio.copy(mix, row.start * rate / 1000 * 2);
      const end = Math.min(row.end, row.start + Math.max(1050, Math.round(audio.length * 500 / rate) + 120));
      srt.push([srt.length + 1, timecode(row.start) + ' --> ' + timecode(end), row.text].join('\n'));
    }
    const raw = path.join(folder, 'track.pcm');
    const wave = path.join(folder, 'track.wav');
    await fs.writeFile(raw, mix);
    await encode(['-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', raw, wave]);
    const id = await storeAudio(await fs.readFile(wave));
    const subtitles = srt.join('\n\n') + '\n';
    const subtitleFile = hash(subtitles) + '.srt';
    await fs.writeFile(path.join(assetDir, subtitleFile), subtitles);
    return { id, url: publicUrl('assets', id), subtitleId: subtitleFile, subtitleUrl: publicUrl('assets', subtitleFile),
      seconds: duration / 1000, provider };
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

module.exports = { config, timeline, dub };
