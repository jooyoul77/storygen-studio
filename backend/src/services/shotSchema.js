const modes = ['flow', 'cut', 'hold'];
// 가변 컷 길이: 1~15초, 0.5초 스텝 (기존 4/6/8 enum 제거)
const MIN_DURATION = 1;
const MAX_DURATION = 15;
const DURATION_STEP = 0.5;
const durationSchema = {
  type: 'number', minimum: MIN_DURATION, maximum: MAX_DURATION, multipleOf: DURATION_STEP,
};
const text = { type: 'string' };
const transitionSchema = {
  type: 'object',
  properties: { transition_prompt: text, duration: durationSchema },
  required: ['transition_prompt', 'duration'],
};
function validText(value) {
  return typeof value === 'string' && Boolean(value.trim());
}
function isValidDuration(value) {
  return typeof value === 'number' && Number.isFinite(value)
    && value >= MIN_DURATION && value <= MAX_DURATION
    && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

function validateShots(shots, count) {
  if (!Array.isArray(shots) || shots.length !== count) throw new Error('컷 수는 ' + count + '개여야 합니다');
  const prompts = new Set();
  return shots.map((item, i) => {
    if (!item || item.shot !== i + 1 || !isValidDuration(item.duration)
        || !['prompt', 'description', 'shotStory', 'motion'].every(k => validText(item[k]))
        || !modes.includes(item.mode) || (i === count - 1 && item.mode === 'flow')) {
      throw new Error((i + 1) + '번째 컷의 순번, 길이(1~15초, 0.5초 단위), 동작 또는 편집 방식이 올바르지 않습니다');
    }
    const key = item.prompt.trim().replace(/\s+/g, ' ').toLowerCase();
    if (prompts.has(key)) throw new Error((i + 1) + '번째 컷이 중복됩니다');
    prompts.add(key);
    const { shot, prompt, duration, description, shotStory, mode, motion, heroSubject } = item;
    return { shot, prompt, duration, description, shotStory, mode, motion,
      ...(i === 0 && validText(heroSubject) ? { heroSubject } : {}) };
  });
}

module.exports = {
  transitionSchema, validateShots, isValidDuration, durationSchema,
  MIN_DURATION, MAX_DURATION, DURATION_STEP, modes, validText,
};
