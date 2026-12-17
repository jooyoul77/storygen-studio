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
  if (!Array.isArray(shots) || shots.length !== count) throw new Error('分镜数量应为 ' + count);
  const prompts = new Set();
  return shots.map((item, i) => {
    if (!item || item.shot !== i + 1 || !isValidDuration(item.duration)
        || !['prompt', 'description', 'shotStory', 'motion'].every(k => validText(item[k]))
        || !modes.includes(item.mode) || (i === count - 1 && item.mode === 'flow')) {
      throw new Error('第 ' + (i + 1) + ' 镜的序号、时长(1~15초, 0.5초 단위)、动作或剪辑方式有误');
    }
    const key = item.prompt.trim().replace(/\s+/g, ' ').toLowerCase();
    if (prompts.has(key)) throw new Error('第 ' + (i + 1) + ' 镜重复');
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
