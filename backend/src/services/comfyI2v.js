// ComfyUI Wan2.2 i2v 클라이언트.
// COMFYUI_I2V_WORKFLOW 템플릿의 {{prompt}}/{{image1}}/{{seed}}/{{width}}/{{height}}/{{length}}/{{fps}}를 치환해
// /upload/image → /prompt → /history 폴링 → /view 로 영상을 받아 data/videos/i2v_<hash>.mp4 로 저장한다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { fetch, FormData, Agent } = require('undici');
const { normalizeAspect } = require('./aspect');
const { assetDir, videoDir, publicUrl } = require('./assets');

const localAgent = new Agent();
const MAX_FRAMES = 121;
const DEFAULT_NEGATIVE = 'deformed, text, watermark, static frame, flicker, flashing, camera shake, distortion, warping, morphing';
const CAMERA_TAILS = {
  push_in: 'slow smooth camera push in toward the subject',
  pull_out: 'slow smooth camera pull back revealing the scene',
  pan_lr: 'smooth camera pan to the right',
  shake: 'handheld camera, slight natural shake',
  static: 'static camera, subtle natural motion',
};

function framesFor(durationSec, fps) {
  const n = Math.max(1, Math.round((Number(durationSec) * Number(fps)) / 4));
  return Math.min(MAX_FRAMES, 4 * n + 1);
}

function substituteTemplate(templateText, values) {
  return JSON.parse(templateText, (_, value) => {
    if (typeof value !== 'string') return value;
    if (Object.hasOwn(values, value)) return values[value];
    let out = value;
    for (const [token, replacement] of Object.entries(values)) {
      if (out.includes(token)) out = out.split(token).join(String(replacement));
    }
    return out;
  });
}

function i2vDimensions(aspect) {
  if (aspect === '16:9') {
    return {
      width: Number(process.env.COMFYUI_I2V_WIDTH) || 832,
      height: Number(process.env.COMFYUI_I2V_HEIGHT) || 480,
    };
  }
  return {
    width: Number(process.env.COMFYUI_I2V_WIDTH) || 480,
    height: Number(process.env.COMFYUI_I2V_HEIGHT) || 832,
  };
}

function pickVideoOutput(outputs) {
  const files = Object.values(outputs || {}).flatMap(output =>
    ['videos', 'gifs', 'images'].flatMap(key => output?.[key] || []));
  return files.find(file => /\.(mp4|webm|mov)$/i.test(String(file?.filename || ''))) || null;
}

async function generateI2v(shot, asset, options = {}) {
  const templateFile = options.workflow || process.env.COMFYUI_I2V_WORKFLOW;
  if (!templateFile) throw new Error('ComfyUI i2v 워크플로 경로(COMFYUI_I2V_WORKFLOW)를 설정하세요');
  const template = await fsp.readFile(templateFile, 'utf8');
  if (!template.includes('{{prompt}}')) throw new Error('i2v 워크플로에 {{prompt}}가 없습니다');
  if (!template.includes('{{image1}}')) throw new Error('i2v 워크플로에 {{image1}}가 없습니다');

  const aspect = normalizeAspect(options.aspect);
  const dims = i2vDimensions(aspect);
  const fps = Number(process.env.COMFYUI_I2V_FPS) || 24;
  const seconds = Number(process.env.COMFYUI_I2V_SECONDS) || 2.5;
  const length = framesFor(seconds, fps);
  const base = (process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const timeoutMs = Math.max(1000, Number(options.timeoutMs || process.env.COMFYUI_TIMEOUT_MS) || 60000);
  const pollMs = Math.max(0, Number(process.env.COMFYUI_POLL_MS ?? 2000));
  const maxAttempts = Math.max(1, Number(process.env.COMFYUI_MAX_ATTEMPTS) || 300);

  const request = async (route, requestOptions) => {
    const res = await fetch(base + route, {
      ...requestOptions,
      ...(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname) ? { dispatcher: localAgent } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error('ComfyUI i2v 요청에 실패했습니다 (' + res.status + ')');
    return res;
  };

  const startAssetId = asset?.assetId || shot?.still?.assetId || shot?.assetId;
  if (!startAssetId || !fs.existsSync(path.join(assetDir, startAssetId))) {
    throw new Error('i2v 시작 이미지가 없습니다');
  }
  const extension = startAssetId.split('.').pop();
  const mime = 'image/' + (extension === 'jpg' ? 'jpeg' : extension);
  const form = new FormData();
  form.set('image', new Blob([fs.readFileSync(path.join(assetDir, startAssetId))], { type: mime }),
    'storygen-i2v-' + startAssetId);
  const uploaded = await (await request('/upload/image', { method: 'POST', body: form })).json();
  const imageName = [uploaded.subfolder, uploaded.name].filter(Boolean).join('/');

  const motion = shot?.motion && typeof shot.motion === 'object' ? shot.motion : {};
  const promptBody = motion.i2v_prompt || shot?.prompt || shot?.description || '';
  const cameraTail = CAMERA_TAILS[motion.preset] || CAMERA_TAILS.push_in;
  const values = {
    '{{prompt}}': promptBody ? promptBody + ', ' + cameraTail : cameraTail,
    '{{negative}}': process.env.COMFYUI_I2V_NEGATIVE || DEFAULT_NEGATIVE,
    '{{image1}}': imageName,
    '{{seed}}': randomInt(2 ** 31),
    '{{width}}': dims.width,
    '{{height}}': dims.height,
    '{{length}}': length,
    '{{fps}}': fps,
  };
  const workflow = substituteTemplate(template, values);
  const job = await (await request('/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }),
  })).json();
  if (!job.prompt_id) throw new Error('ComfyUI가 i2v 워크플로를 받지 않았습니다');

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    options.onProgress?.({ attempt: attempt + 1, maxAttempts, percent: Math.round((attempt / maxAttempts) * 100) });
    const history = await (await request('/history/' + encodeURIComponent(job.prompt_id))).json();
    const item = history[job.prompt_id];
    if (!item) { await sleep(pollMs); continue; }
    if (item.status?.status_str === 'error') throw new Error('ComfyUI i2v 워크플로 실행에 실패했습니다');
    const video = pickVideoOutput(item.outputs);
    if (!video) throw new Error('i2v 워크플로가 영상 출력을 저장하지 않았습니다. SaveVideo 노드를 넣으세요');
    const query = new URLSearchParams({ filename: video.filename, subfolder: video.subfolder || '', type: video.type || 'output' });
    const bytes = Buffer.from(await (await request('/view?' + query)).arrayBuffer());
    if (!bytes.length) throw new Error('ComfyUI가 빈 i2v 영상을 반환했습니다');
    const file = 'i2v_' + createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.mp4';
    await fsp.writeFile(path.join(videoDir, file), bytes);
    options.onProgress?.({ attempt: attempt + 1, maxAttempts, percent: 100 });
    return {
      assetId: startAssetId,
      file,
      url: publicUrl('videos', file),
      bytes: bytes.length,
      promptId: job.prompt_id,
      width: dims.width,
      height: dims.height,
      fps,
      frames: length,
      seconds,
    };
  }
  throw new Error('ComfyUI i2v 작업 대기 시간이 초과되었습니다');
}

module.exports = { generateI2v, substituteTemplate, framesFor, pickVideoOutput, i2vDimensions, DEFAULT_NEGATIVE };
