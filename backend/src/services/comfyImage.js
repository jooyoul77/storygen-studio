const { readFile } = require('node:fs/promises');
const { randomInt } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { fetch, FormData, Agent } = require('undici');
const { normalizeAspect, dimensionsFor } = require('./aspect');
const localModels = new Agent();

// Only workflows selected by the server operator may run. Client inputs fill named slots.
async function comfyImage(prompt, parts, options = {}) {
  const base = (process.env.COMFYUI_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
  const file = parts.length && process.env.COMFYUI_REFERENCE_WORKFLOW || process.env.COMFYUI_WORKFLOW;
  if (!file) throw new Error('ComfyUI의 API 형식 워크플로 경로를 설정하세요');
  const template = await readFile(file, 'utf8');
  if (!template.includes('{{prompt}}')) throw new Error('워크플로에 {{prompt}}가 없습니다');
  const slots = [...new Set(template.match(/\{\{image[1-4]\}\}/g) || [])];
  if (slots.length !== parts.length || parts.some((_, i) => !slots.includes('{{image' + (i + 1) + '}}'))) {
    throw new Error('이 ComfyUI 워크플로에는 참조 이미지 ' + slots.length + '장이 필요합니다');
  }
  const aspect = normalizeAspect(options.aspect);
  const dims = dimensionsFor(aspect);
  const timeoutMs = Math.max(1000, Number(options.timeoutMs || process.env.COMFYUI_TIMEOUT_MS) || 60000);
  const pollMs = Math.max(0, Number(process.env.COMFYUI_POLL_MS ?? 2000));
  const maxAttempts = Math.max(1, Number(process.env.COMFYUI_MAX_ATTEMPTS) || 300);
  const request = async (route, requestOptions) => {
    const res = await fetch(base + route, { ...requestOptions,
      ...(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname) ? { dispatcher: localModels } : {}),
      signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error('ComfyUI 요청에 실패했습니다 (' + res.status + ')');
    return res;
  };
  const values = {
    '{{prompt}}': prompt, '{{seed}}': randomInt(2 ** 31),
    '{{aspect}}': aspect, '{{width}}': dims.width, '{{height}}': dims.height,
  };
  for (const [i, part] of parts.entries()) {
    const data = new FormData();
    data.set('image', new Blob([Buffer.from(part.data, 'base64')], { type: part.mimeType }),
      'storygen-' + i + '.' + part.mimeType.split('/')[1]);
    const uploaded = await (await request('/upload/image', { method: 'POST', body: data })).json();
    values['{{image' + (i + 1) + '}}'] = [uploaded.subfolder, uploaded.name].filter(Boolean).join('/');
  }
  const workflow = JSON.parse(template, (_, value) => {
    if (typeof value !== 'string') return value;
    if (Object.hasOwn(values, value)) return values[value];
    return value.replaceAll('{{prompt}}', () => prompt);
  });
  const job = await (await request('/prompt', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }),
  })).json();
  if (!job.prompt_id) throw new Error('ComfyUI가 워크플로를 받지 않았습니다');
  for (let i = 0; i < maxAttempts; i++) {
    options.onProgress?.({ attempt: i + 1, maxAttempts, percent: Math.round((i / maxAttempts) * 100) });
    const history = await (await request('/history/' + encodeURIComponent(job.prompt_id))).json();
    const item = history[job.prompt_id];
    if (!item) { await sleep(pollMs); continue; }
    if (item.status?.status_str === 'error') throw new Error('ComfyUI 워크플로 실행에 실패했습니다');
    const images = Object.values(item.outputs || {}).flatMap(output => output.images || []);
    const image = images.find(entry => entry.type === 'output');
    if (!image) throw new Error('워크플로가 출력 이미지를 저장하지 않았습니다. Save Image 노드를 넣으세요');
    options.onProgress?.({ attempt: i + 1, maxAttempts, percent: 100 });
    const query = new URLSearchParams({ type: 'output', filename: image.filename, subfolder: image.subfolder || '' });
    return Buffer.from(await (await request('/view?' + query)).arrayBuffer());
  }
  throw new Error('ComfyUI 작업 대기 시간이 초과되었습니다');
}

module.exports = { comfyImage };
