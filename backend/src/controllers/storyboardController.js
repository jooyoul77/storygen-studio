const director = require('../services/director');
const speech = require('../services/speech');
const llm = require('../services/llmService');
const images = require('../services/imageGenService');
const media = require('../services/media');
const video = require('../services/videoService');
const logs = require('../services/storyboardLogStore');
const { importImage, resolveAsset } = require('../services/assets');
const { models } = require('../services/models');
const { validText, MIN_DURATION, MAX_DURATION } = require('../services/shotSchema');
const { ASPECTS, DEFAULT_ASPECT, normalizeAspect } = require('../services/aspect');

exports.config = (_req, res) => {
  const config = models();
  res.json({ ...config, aspects: ASPECTS, defaultAspect: DEFAULT_ASPECT,
    voice: speech.config(), text: llm.getConfiguredTextModel(config.text), demo: !llm.hasConfiguredTextApiKey() });
};

exports.upload = (req, res) => {
  try { res.json(importImage(req.body?.image)); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.generateStoryboard = async (req, res) => {
  const { sentence, shotCount = 6, style, references = [], planOnly, targetDuration, manual, aspect } = req.body || {};
  if (!validText(sentence) || !Number.isInteger(shotCount) || shotCount < 2 || shotCount > 12) {
    return res.status(400).json({ error: '이야기를 입력하고 2~12개의 컷을 고르세요' });
  }
  if (targetDuration != null && (typeof targetDuration !== 'number' || !Number.isFinite(targetDuration) ||
      Math.abs(targetDuration * 2 - Math.round(targetDuration * 2)) > 1e-9 ||
      targetDuration < shotCount * MIN_DURATION || targetDuration > shotCount * MAX_DURATION)) {
    return res.status(400).json({ error: '목표 총 길이가 올바르지 않습니다 (컷당 1~15초, 0.5초 단위)' });
  }
  let resolvedAspect;
  try { resolvedAspect = normalizeAspect(aspect); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  let refs;
  try {
    refs = images.referencesFor(references);
    const names = refs.filter(r => r.kind === 'character').map(r => r.name);
    if (names.some(n => ['', 'silent', 'narrator'].includes(n)) || new Set(names).size < names.length) throw new Error('캐릭터마다 다른 이름을 정해 주세요');
  }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const start = Date.now();
  const id = logs.createLog({ sentence, requestedShots: shotCount, style,
    model: manual ? 'manual' : llm.getConfiguredTextModel(models().text) });
  try {
    let prompts;
    let fallback = null;
    if (manual) prompts = director.manual(sentence, shotCount, refs, targetDuration);
    else {
      try {
        prompts = await llm.generatePrompts(sentence, shotCount, style, refs, targetDuration);
      } catch (error) {
        if (director.beats(sentence, shotCount).length === shotCount) {
          prompts = director.manual(sentence, shotCount, refs, targetDuration);
          fallback = 'manual';
          logs.updateLog(id, { model: 'manual(fallback)' });
        } else {
          throw error;
        }
      }
    }
    const storyboard = [];
    for (const [i, shot] of prompts.entries()) {
      const first = storyboard[0];
      const selected = refs.length ? (shot.references || refs) : !first?.assetId || shot.demo ||
        models().imageProvider === 'comfyui' ? [] :
        [{ kind: 'character', name: '첫 컷 인물', assetId: first.assetId, imageUrl: first.imageUrl }];
      if ((manual || planOnly) && !shot.demo) {
        storyboard.push({ ...shot, references: selected, status: 'draft', autoReference: !manual && !refs.length });
        continue;
      }
      try {
        const asset = shot.demo ? resolveAsset(shot) : await images.generateImage({
          prompt: shot.prompt, scale: shot.scale, previousStyleHint: prompts[i - 1]?.mode === 'flow' ? prompts[i - 1].prompt : '',
          heroSubject: prompts[0].heroSubject, style, references: selected, aspect: resolvedAspect,
        });
        storyboard.push({ ...shot, ...asset, status: 'ready', references: selected });
      } catch (error) {
        storyboard.push({ ...shot, references: selected, status: 'failed', error: error.message });
      }
    }
    const generatedShots = storyboard.filter(s => s.status === 'ready').length;
    const status = storyboard.every(s => s.status === 'draft') ? 'draft' : generatedShots === shotCount ? 'completed' : generatedShots ? 'partial' : 'error';
    logs.updateLog(id, { status, storyboard, generatedShots, duration: Date.now() - start,
      errorMessage: status !== 'draft' && generatedShots < shotCount ? (shotCount - generatedShots) + '장의 이미지 생성에 실패했습니다' : null });
    res.json({ storyboard, generatedShots, status, aspect: resolvedAspect,
      ...(fallback ? { fallback } : {}), ...(prompts.meta ? { llmMeta: prompts.meta } : {}) });
  } catch (error) {
    logs.updateLog(id, { status: 'error', errorMessage: error.message, duration: Date.now() - start });
    res.status(502).json({ error: error.message });
  }
};

exports.regenerateShotImage = async (req, res) => {
  const { shot, style, referenceImageBase64, heroSubject, previousStyleHint, aspect } = req.body || {};
  if (!validText(shot?.prompt) || shot.locked) return res.status(400).json({ error: '컷 잠금을 풀고 화면 프롬프트를 작성하세요' });
  try {
    normalizeAspect(aspect);
    const references = shot.references || (referenceImageBase64
      ? [importImage('data:image/png;base64,' + referenceImageBase64)] : []);
    res.json(await images.generateImage({ prompt: shot.prompt, scale: shot.scale, style, references, previousStyleHint, heroSubject, aspect }));
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
};

exports.preview = (req, res) => {
  try { res.json({ clips: video.preview(req.body?.storyboard, { aspect: req.body?.aspect }) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.generateVideoFromStoryboard = async (req, res) => {
  const { storyboard, index, expectedKeys, aspect } = req.body || {};
  try {
    normalizeAspect(aspect);
    res.json(await video.render(storyboard, { index, expectedKeys, aspect }));
  } catch (error) {
    res.status(error instanceof video.InvalidPlan ? 400 : 502).json({ error: error.message });
  }
};

exports.planChunks = exports.generateVideosForSegments = (_req, res) =>
  res.status(410).json({ error: 'Use /generate-video or /preview.' });

exports.stitchVideos = async (req, res) => {
  try { res.json({ stitchedUrl: await video.stitchVideos(req.body?.videoUrls) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.review = async (req, res) => {
  const { storyboard, index, key } = req.body || {};
  try { res.json(await video.review(storyboard, index, key)); }
  catch (error) { res.status(error instanceof video.InvalidPlan ? 400 : 502).json({ error: error.message }); }
};

exports.uploadAudio = async (req, res) => {
  try { res.json({ id: await media.storeAudio(req.body) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.mix = async (req, res) => {
  const { url, tracks, sourceGain } = req.body || {};
  try { res.json({ url: await media.mix(url, tracks, sourceGain) }); }
  catch (error) { res.status(400).json({ error: error.message }); }
};

exports.dub = async (req, res) => {
  const { shots, mapping, allowPaid } = req.body || {};
  try { res.json(await speech.dub(shots, mapping, allowPaid)); }
  catch (error) { res.status(400).json({ error: error.message }); }
};
