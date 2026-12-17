const { models, gemini, hasKey } = require('./models');
const { readImage, demoImage } = require('./assets');
const director = require('./director');
const { fetch, Agent } = require('undici');
const localModels = new Agent();
const { validateShots, validText, transitionSchema, isValidDuration } = require('./shotSchema');
const miniMaxTextService = require('./minimaxTextService');
const grokTextService = require('./grokTextService');
const freeTextService = require('./freeTextService');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

// Shared visual style to keep frames consistent (also mirrored in imageGenService).
const BASE_IMAGE_STYLE = process.env.GEMINI_IMAGE_STYLE || "Cinematic neon-noir, teal-magenta palette, volumetric rain and fog, soft bloom, anamorphic lens, shallow depth of field, subtle film grain";

// The four bundled photographs are available without any model credentials.
const demoShots = [
  ['도시 올려다보기', '하얀 건물의 선이 하늘로 뻣어 오른다. 여정은 도시에서 시작된다.', 'Looking up at the stacked balconies of a white building.'],
  ['산등성이의 별 궤적', '밤이 내리고, 별들이 산등성이 위 하늘을 천천히 돈다.', 'Star trails above the silhouette of a mountain ridge.'],
  ['새벽의 바다', '날이 밝아 오고, 아침 빛 한 줄기가 파도 위를 스친다.', 'Water-level view of rolling waves under a pale sunrise.'],
  ['호숫가 먼 곳', '여행자가 호숫가에 서서 물에 비친 산들을 바라본다.', 'A traveler at the edge of a mountain lake, seen from behind.'],
];

function demoStoryboard(count) {
  return Array.from({ length: count }, (_, i) => {
    const n = i % demoShots.length;
    const [description, shotStory, prompt] = demoShots[n];
    return { shot: i + 1, duration: 6, mode: 'hold', demo: true, description, shotStory, prompt,
      ...demoImage(n + 1) };
  });
}

const retry = async (fn, attempts = 2, delayMs = 400) => {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastErr;
};

const textProvider = () => process.env.LLM_PROVIDER?.trim().toLowerCase() || 'manual';

function hasConfiguredTextApiKey() {
  switch (textProvider()) {
    case 'ollama': return true;
    case 'grok': return grokTextService.hasApiKey();
    case 'minimax': return miniMaxTextService.hasApiKey();
    case 'gemini': return hasKey(process.env.GEMINI_API_KEY);
    case 'free_chain': return freeTextService.hasAnyKey();
    default: return false;
  }
}

function getConfiguredTextModel(fallbackModel = '') {
  switch (textProvider()) {
    case 'ollama': return process.env.OLLAMA_MODEL || 'qwen3:4b-instruct';
    case 'grok': return grokTextService.getModel();
    case 'minimax': return miniMaxTextService.getModel();
    case 'gemini': return fallbackModel;
    case 'free_chain': return process.env.FREE_TEXT_MODEL || 'free_chain';
    case 'manual': return 'manual';
    default: return null;
  }
}

let lastChainMeta = null;
exports.getLastChainMeta = () => lastChainMeta;

const generateTextContent = async (promptParts, model, schema) => {
  if (textProvider() === 'ollama') {
    const host = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const content = promptParts.map(p => p.text || '').join('\n');
    const images = promptParts.filter(p => p.inlineData).map(p => p.inlineData.data);
    const res = await fetch(host + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(1200000),
      ...(['localhost', '127.0.0.1', '[::1]'].includes(new URL(host).hostname) ? { dispatcher: localModels } : {}),
      body: JSON.stringify({ model: getConfiguredTextModel(), stream: true, format: schema,
        messages: [{ role: 'user', content, ...(images.length ? { images } : {}) }],
        options: { temperature: 0.25, num_ctx: 8192 } }),
    });
    if (!res.ok) throw new Error('Ollama 요청에 실패했습니다 (' + res.status + '). 서비스와 로컬 모델을 확인하세요');
    // Streaming avoids a long wait for response headers during CPU-only inference.
    const lines = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
    if (lines.some(row => row.error) || !lines.at(-1)?.done) throw new Error('Ollama 응답이 완전하지 않습니다. 로컬 서비스를 확인하세요');
    return lines.map(row => row.message?.content || '').join('');
  }
  if (textProvider() === 'grok') return grokTextService.generateContent(promptParts, { schema });
  if (textProvider() === 'minimax') return miniMaxTextService.generateContent(promptParts);
  if (textProvider() === 'free_chain') {
    const prompt = promptParts.map(p => p.text || '').join('\n');
    const result = await freeTextService.generateStructured({
      prompt, schema, schemaVersion: '1',
    });
    lastChainMeta = {
      provider: result.provider, model: result.model, schemaVersion: result.schemaVersion,
      prompt: result.prompt, attempts: result.attempts, errors: result.errors,
    };
    log('storyboard_free_chain_result', {
      provider: result.provider, model: result.model, schemaVersion: result.schemaVersion,
      attempts: result.attempts.length,
    });
    return result.text;
  }
  const response = await gemini(model, promptParts, {
    responseMimeType: 'application/json', responseJsonSchema: schema,
  });
  return response.text || '';
};

const stripReasoning = (text) => String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

exports.getConfiguredTextModel = getConfiguredTextModel;

// Read the Prompt Guide once
let PROMPT_GUIDE_CONTENT = "";
try {
  const guidePath = path.join(__dirname, '../../../guide/VideoGenerationPromptGuide.md');
  if (fs.existsSync(guidePath)) {
    PROMPT_GUIDE_CONTENT = fs.readFileSync(guidePath, 'utf-8');
  } else {
    console.warn("Warning: VideoGenerationPromptGuide.md not found at", guidePath);
  }
} catch (e) {
  console.warn("Failed to read VideoGenerationPromptGuide.md:", e);
}

exports.analyzeShotTransition = async (shotA, shotB) => {
  const geminiModel = models().transition;

  if (!hasConfiguredTextApiKey()) {
    throw new Error("No valid API key found for transition analysis.");
  }

  const imagePartA = { inlineData: readImage(shotA) };
  const imagePartB = { inlineData: readImage(shotB) };
  const shotAText = (typeof shotA === 'object' && shotA.shotStory) || '';
  const shotBText = (typeof shotB === 'object' && shotB.shotStory) || '';

  // Provide labeled frames + narratives so the model can align images with their shot stories.
  const promptParts = [
    { text: `
      Role: Expert Film Director and Cinematographer.
      Context: You are generating prompts for the configured video generation model.

      IMPORTANT SAFETY GUIDELINES:
      `
    },
    { text: PROMPT_GUIDE_CONTENT },
    { text: `Frame A (previous shot) image:` },
    imagePartA,
    { text: `Frame A description: ${shotAText || 'No narrative provided.'}` },
    { text: `Frame B (next shot) image:` },
    imagePartB,
    { text: `Frame B description: ${shotBText || 'No narrative provided.'}` },
    { text: `
      Task: Analyze these two sequential storyboard frames (Frame A -> Frame B).
      1. Using the "Frame A description" and "Frame B description" as your primary narrative reference (and the images as visual grounding), describe the specific camera movement and visual transition required to bridge these two shots seamlessly (e.g., "Slow dolly zoom in while panning right", "Focus pull from foreground to background").
      2. Determine the optimal duration for this transition to feel natural (MUST be 4, 6, or 8 seconds).

      Output ONLY a raw JSON object (no markdown):
      {
        "transition_prompt": "Detailed cinematic description, strictly following safety guidelines...",
        "duration": 4
      }
    `}
  ];

  const text = await retry(() => generateTextContent(promptParts, geminiModel, transitionSchema));
  const parsed = parseJson(text);
  if (!validText(parsed?.transition_prompt) || !isValidDuration(parsed.duration)) {
    throw new Error('전환 분석이 올바르지 않습니다. 카메라 움직임 설명을 직접 넣거나 다시 시도하세요');
  }
  return parsed;
};

function parseJson(text) {
  return JSON.parse(stripReasoning(text.replace(/```(?:json)?/gi, '')));
}

exports.hasConfiguredTextApiKey = hasConfiguredTextApiKey;
exports.generatePrompts = async (sentence, shotCount = 6, styleOverride, refs = [], target) => {
  const geminiTextModel = models().text;
  const configuredTextModel = getConfiguredTextModel(geminiTextModel);
  const appliedStyle = styleOverride && styleOverride.trim() !== '' ? styleOverride.trim() : BASE_IMAGE_STYLE;

  if (textProvider() !== 'free_chain' && !hasConfiguredTextApiKey()) {
    log('storyboard_llm_fallback_no_key', { requestedShots: shotCount });
    return director.plan(demoStoryboard(shotCount), target);
  }

  log('storyboard_llm_start', { model: configuredTextModel, requestedShots: shotCount });
  lastChainMeta = null;

  const events = director.beats(sentence, shotCount);
  const schema = director.directSchema(shotCount, refs, !!events.length);
  const promptParts = [{ text: director.instructions(sentence, shotCount, appliedStyle, refs, events) }];
  for (let attempt = 0; attempt < 2; attempt++) {
    // 무료 체인은 제공자별 재시도·쿨다운을 Python 쪽에서 처리하므로 전송 오류를 두 번 호출하지 않는다.
    const attempts = textProvider() === 'free_chain' ? 1 : 2;
    const text = await retry(() => generateTextContent(promptParts, geminiTextModel, schema), attempts);
    try {
      const output = parseJson(text);
      // Preserve custom text adapters which still return the legacy array format.
      if (Array.isArray(output)) return director.plan(validateShots(output, shotCount), target);
      const draft = director.adaptDraft(output, shotCount, refs, events);
      const planned = director.plan(draft, target);
      const verified = validateShots(planned, shotCount);
      const rows = verified.map((shot, i) => {
        const { scene, scale, references, line, speaker, cutReason } = planned[i];
        return { ...shot, scene, scale, references, line, speaker, cutReason };
      });
      if (lastChainMeta) rows.meta = { ...lastChainMeta };
      return rows;
    } catch (error) {
      if (attempt === 1) throw new Error('스토리보드 검증을 통과하지 못했습니다. 다시 생성하세요. ' + error.message);
      promptParts.push({ text: '수정해서 스토리보드 전체를 다시 반환하세요. ' + error.message + '\n이전 결과: ' + text.slice(0, 10000) });
    }
  }
};
