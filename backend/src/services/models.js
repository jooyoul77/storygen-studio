const { GoogleGenAI } = require('@google/genai');
const grok = require('./grokClient');

const retired = new Map([
  ['gemini-3-pro-preview', 'gemini-3.1-pro-preview'],
  ['gemini-3-pro-image-preview', 'gemini-3-pro-image'],
  ['gemini-2.5-flash', 'gemini-3.5-flash-lite'],
  ['veo-3.1-generate-preview', 'veo-3.1-generate-001'],
]);
function configured(name, fallback) {
  const value = process.env[name]?.trim() || fallback;
  return retired.get(value) || value;
}
const hasKey = key => Boolean(key?.trim() && !key.trim().startsWith('your_'));

// 0원 기본값: 이미지 comfyui(워크플로 없으면 미가용), 영상 local(ffmpeg), 텍스트 manual/free_chain.
// MINIMAX_API_KEY만으로 조용히 유료 제공자로 바뀌던 autoProvider는 제거했다.
function models() {
  const imageProvider = configured('IMAGE_PROVIDER', 'comfyui').toLowerCase();
  const videoProvider = configured('VIDEO_PROVIDER', 'local').toLowerCase();
  const { imageModel, videoModel } = grok.getConfig();
  const comfyReady = Boolean(process.env.COMFYUI_WORKFLOW || process.env.COMFYUI_REFERENCE_WORKFLOW);
  const images = {
    gemini: [configured('GEMINI_IMAGE_MODEL', 'gemini-3-pro-image'), hasKey(process.env.GEMINI_API_KEY)],
    minimax: [configured('MINIMAX_IMAGE_MODEL', 'image-01'), hasKey(process.env.MINIMAX_API_KEY)],
    comfyui: ['ComfyUI', comfyReady],
    grok: [imageModel, grok.hasApiKey()],
  };
  const [image, imageAvailable] = Object.hasOwn(images, imageProvider) ? images[imageProvider] : [null, false];
  let video;
  if (videoProvider === 'local') video = 'ffmpeg';
  else if (videoProvider === 'grok') video = videoModel;
  else if (videoProvider === 'minimax') video = configured('MINIMAX_VIDEO_MODEL', 'MiniMax-H3');
  else if (videoProvider === 'vertex') {
    video = configured('VERTEX_VEO_MODEL', configured('VERTEX_VEO_MODEL_ID', 'veo-3.1-generate-001'))
      .replace(/^publishers\/google\/models\//, '');
  } else video = null;
  return {
    review: null,
    text: configured('GEMINI_TEXT_MODEL', 'gemini-3.8-flash'),
    transition: configured('GEMINI_TRANSITION_MODEL', configured('GEMINI_MODEL', 'gemini-3.5-flash-lite')),
    llmProvider: (process.env.LLM_PROVIDER?.trim().toLowerCase()) || 'manual',
    imageProvider, image, imageAvailable, videoProvider, video,
  };
}

async function gemini(model, parts, config) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  try {
    return await ai.models.generateContent({ model, contents: [{ role: 'user', parts }], config });
  } catch (error) {
    throw new Error('Gemini 요청에 실패했습니다 (' + (error.status || '네트워크 오류') + '). ' + model + ' 설정과 사용량 한도를 확인하세요');
  }
}

module.exports = { hasKey, models, gemini };
