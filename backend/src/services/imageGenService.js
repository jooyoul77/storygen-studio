const grok = require('./grokClient');
const { comfyImage } = require('./comfyImage');
const { fetch } = require('undici');
const { models, hasKey, gemini } = require('./models');
const { storeImage, readImage, resolveAsset } = require('./assets');
const { normalizeAspect, dimensionsFor } = require('./aspect');

const baseStyle = process.env.GEMINI_IMAGE_STYLE || 'Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, subtle film grain';

function referencesFor(items = []) {
  if (!Array.isArray(items) || items.length > 4) throw new Error('컷마다 참조 이미지는 최대 4장입니다');
  const refs = items.map(item => ({
    ...resolveAsset(item),
    kind: ['character', 'scene', 'prop'].includes(item.kind) ? item.kind : 'character',
    name: String(item.name || item.kind || '캐릭터').trim().slice(0, 80),
    traits: String(item.traits || '').trim().slice(0, 180),
  }));
  const { imageProvider, image } = models();
  if (imageProvider === 'minimax' && !/^MiniMax-H3-Image/i.test(image)
      && (refs.length > 1 || refs.some(r => r.kind !== 'character'))) {
    throw new Error('image-01은 인물 참조 이미지를 한 장만 받습니다. 여러 장이나 장면 참조에는 H3-Image나 Gemini를 쓰세요');
  }
  return refs;
}

const dataUri = part => 'data:' + part.mimeType + ';base64,' + part.data;

async function miniMaxImage(model, prompt, parts, aspect = '9:16') {
  const apiKey = process.env.MINIMAX_API_KEY;
  if (!hasKey(apiKey)) throw new Error('MiniMax 이미지 키를 먼저 설정하세요');
  const base = process.env.MINIMAX_IMAGE_API_HOST?.trim() ||
    (process.env.MINIMAX_API_REGION === 'cn_zh' ? 'https://api.minimaxi.com/v1' : 'https://api.minimax.io/v1');
  const h3 = /^MiniMax-H3-Image/i.test(model);
  const asUrl = process.env.MINIMAX_IMAGE_RESPONSE_FORMAT === 'url';
  const body = { model, prompt, aspect_ratio: aspect, n: 1,
    response_format: asUrl ? 'url' : h3 ? 'b64_json' : 'base64' };
  let endpoint = '/image_generation';
  if (h3) {
    endpoint = parts.length ? '/images/edits' : '/images/generations';
    body.area = '1K';
    if (parts.length) body.images = parts.map(part => ({ image_url: dataUri(part) }));
  } else {
    if (parts.length) body.subject_reference = [{ type: 'character', image_file: dataUri(parts[0]) }];
    if (process.env.MINIMAX_PROMPT_OPTIMIZER === 'true') body.prompt_optimizer = true;
  }
  const res = await fetch(base.replace(/\/+$/, '') + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('MiniMax 이미지 생성 요청에 실패했습니다 (' + res.status + ')');
  const json = await res.json();
  if (json.base_resp?.status_code) throw new Error('MiniMax 이미지 생성에 실패했습니다 (' + json.base_resp.status_code + ')');
  const value = h3 ? json.data?.[0]?.[body.response_format] :
    json.data?.[asUrl ? 'image_urls' : 'image_base64']?.[0];
  if (!value) throw new Error('MiniMax이 이미지를 반환하지 않았습니다');
  if (!asUrl) return Buffer.from(value.replace(/^data:[^,]+,/, ''), 'base64');
  const image = await fetch(value);
  if (!image.ok) throw new Error('생성된 이미지를 내려받지 못했습니다');
  return Buffer.from(await image.arrayBuffer());
}

async function grokImage(model, prompt, parts, aspect = '9:16') {
  const images = parts.map(part => ({ type: 'image_url', url: dataUri(part) }));
  const input = images.length === 1 ? { image: images[0] } : images.length ? { images } : {};
  const json = await grok.request(images.length ? '/images/edits' : '/images/generations', {
    method: 'POST',
    body: JSON.stringify({
      model, prompt, ...input, n: 1, aspect_ratio: aspect,
      resolution: process.env.XAI_IMAGE_RESOLUTION?.trim() || '1k', response_format: 'b64_json',
    }),
  });
  const result = json.data?.[0];
  if (result?.respect_moderation === false) throw new Error('Grok 이미지가 콘텐츠 검수를 통과하지 못했습니다');
  if (result?.b64_json) return Buffer.from(result.b64_json.replace(/^data:[^,]+,/, ''), 'base64');
  if (result?.url) return grok.download(result.url);
  throw new Error('Grok이 이미지를 반환하지 않았습니다');
}

async function generateImage({ prompt, previousStyleHint, style, references, heroSubject, scale, aspect, onProgress, timeoutMs }) {
  const { imageProvider, image } = models();
  const refs = referencesFor(references);
  const parts = refs.map(readImage);
  const resolvedAspect = normalizeAspect(aspect);
  const dims = dimensionsFor(resolvedAspect);
  const frameLabel = resolvedAspect === '9:16' ? 'vertical 9:16' : 'horizontal 16:9';
  const text = [
    'Create a single cinematic ' + frameLabel + ' storyboard frame (' + dims.width + 'x' + dims.height + ') without captions or text.',
    'Style: ' + (style?.trim() || baseStyle),
    scale && 'Shot scale: ' + scale,
    refs.length && 'Use each reference solely for its assigned identity, setting or object. Never blend identities or duplicate a subject. Keep identifying clothing, colors and proportions distinct.',
    heroSubject && 'Keep the identity of the main character when visible: ' + heroSubject,
    previousStyleHint && 'Previous shot for context, not the composition: ' + previousStyleHint,
    ...refs.map((ref, i) => 'Image ' + (i + 1) + ' is a ' + ref.kind + ' reference: ' + ref.name + ' ' + ref.traits),
    'Frame: ' + prompt,
  ].filter(Boolean).join('\n');
  if (imageProvider === 'grok') return storeImage(await grokImage(image, text, parts, resolvedAspect));
  if (imageProvider === 'comfyui') return storeImage(await comfyImage(text, parts, {
    aspect: resolvedAspect, width: dims.width, height: dims.height, onProgress, timeoutMs,
  }));
  if (imageProvider === 'minimax') return storeImage(await miniMaxImage(image, text, parts, resolvedAspect));
  if (imageProvider !== 'gemini' || !hasKey(process.env.GEMINI_API_KEY)) throw new Error('이미지 모델과 키를 먼저 설정하세요');
  const response = await gemini(image, [...parts.map(inlineData => ({ inlineData })), { text }], {
    responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: resolvedAspect },
  });
  const data = response.candidates?.flatMap(c => c.content?.parts || [])
    .find(part => !part.thought && part.inlineData?.data)?.inlineData.data;
  if (!data) throw new Error('Gemini가 이미지를 반환하지 않았습니다');
  return storeImage(Buffer.from(data, 'base64'));
}

module.exports = { generateImage, referencesFor };
