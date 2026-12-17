const { validText, modes, isValidDuration, MIN_DURATION, MAX_DURATION } = require('./shotSchema');

// S1–S4 are production slots, independent of asset filenames and model-generated names.
const scales = ['wide', 'medium', 'close', 'detail'];
const slot = i => 'S' + (i + 1);
const label = ref => ref.name || ref.kind;

const cameras = {
  still: 'Hold a steady composition', push: 'Dolly slowly toward the subject',
  pull: 'Pull back to reveal the surroundings', pan: 'Pan gently with the action',
  focus: 'Shift focus from foreground to subject',
};

// A script with one beat per shot has an authoritative order. Never let a small model
// omit, combine or invent events when the author already supplied that structure.
function beats(sentence, count) {
  const lines = sentence.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length === count) return lines;
  const parts = sentence.split(/(?<=[。！？])\s*|(?<=[.!?])\s+/u).map(s => s.trim()).filter(Boolean);
  return parts.length === count ? parts : [];
}

// The optional suffix is authoritative, and must never leak into image/video prompts.
function parseBeat(raw) {
  const match = raw?.match(/^(.+?)\s*[|｜]\s*([^|｜]{1,80}?)\s*[|｜]\s*(.*)$/u);
  if (!match) return { beat: raw };
  const name = match[2].trim();
  const speaker = ['旁白', '해설', '나레이션', '내레이션'].includes(name) ? 'narrator' :
    ['无台词', '대사 없음', '무대사'].includes(name) ? 'silent' : name;
  const line = speaker === 'silent' ? '' : match[3].trim();
  if (!speaker || !match[1].trim() || line.length > 120) throw new Error('컷 설명, 말하는 사람, 대사 길이를 확인하세요');
  return { beat: match[1].trim(), speaker, line };
}

const emptyFrame = beat => /空镜|无人物|无人出镜|仅拍道具|빈 화면|인물 없음|무인물|소품만|no characters/i.test(beat);

function castFor(beat, refs, ids) {
  const roles = refs.map((r, i) => ({ ...r, id: slot(i) })).filter(r => r.kind === 'character');
  const background = ids.filter(id => !roles.some(r => r.id === id));
  if (emptyFrame(beat)) return background;
  const named = roles.filter(r => r.name && beat.includes(r.name));
  const solo = /独自|独处|单独|只剩|只有|仅有|单人|혼자|단독|한 명만|alone\b/i.test(beat);
  const pair = roles.length === 2 && /二人|两人|两位|他们一起|她们一起|둘만|두 사람|둘이|함께|both\b/i.test(beat);
  const fixed = solo && named.length === 1 ? named : pair ? roles : [];
  if (fixed.length) return [...background, ...fixed.map(r => r.id)];
  return [...new Set([...ids, ...named.map(r => r.id)])];
}

function directSchema(count, refs, anchored = false) {
  const ids = refs.map((_, i) => slot(i));
  const characters = ids.filter((_, i) => refs[i].kind === 'character');
  const fields = {
    scene: { type: 'string', description: '현재 화면의 장소와 시간대. 같은 장면에서는 글자 그대로 재사용하고, 장소나 시간이 바뀌면 이름을 바꿉니다.' },
    scale: { type: 'string', enum: scales },
    ...(anchored ? { camera: { type: 'string', enum: Object.keys(cameras) } } :
      { description: { type: 'string' }, prompt: { type: 'string' }, motion: { type: 'string' } }),
    duration: { type: 'number', minimum: MIN_DURATION, maximum: MAX_DURATION, multipleOf: 0.5 },
    mode: { type: 'string', enum: modes },
    speaker: { type: 'string', enum: ['narrator', ...characters, 'silent'] },
    line: { type: 'string' },
  };
  if (ids.length) fields.slots = { type: 'array', items: { type: 'string', enum: ids }, maxItems: ids.length };
  return { type: 'object', required: ['shots'], properties: {
    shots: { type: 'array', minItems: count, maxItems: count,
      items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false } },
  }, additionalProperties: false };
}

function instructions(sentence, count, style, refs, events = []) {
  const cast = refs.map((ref, i) => [slot(i), ref.kind, label(ref), ref.traits].filter(Boolean).join(' / '));
  return [
    '당신은 스토리보드 감독입니다. 사용자의 이야기를 정확한 ' + count + '개의 컷으로 쓰고 {"shots":[...]} 형태의 JSON 객체로, 이야기 순서를 엄격히 지켜 반환하세요.',
    events.length ? '내용을 바꾸거나 합치지 말고 다음 컷을 하나씩 계획하세요:\n' + events.map((e, i) => (i + 1) + '. ' + e).join('\n') : '이야기: ' + sentence, '시각 스타일: ' + style, '사용할 수 있는 소재: ' + (cast.join('; ') || '없음'),
    '허구의, 모든 연령이 볼 수 있는 안전한 이야기만 만드세요. 인물은 허구의 성인으로 한정합니다. 의상, 체형, 소품 소유, 동작 방향을 유지하고 사적인 정보는 피하세요.',
    'scene에는 현재 화면의 장소와 시간대만 씁니다. 예: "서재·밤". 같은 장면에서는 글자 그대로 재사용하고, 장소나 시간대가 바뀌면 이름을 바꿔야 합니다. 번호나 동작으로 장면을 대신하지 마세요. scale은 wide/medium/close/detail입니다.',
    events.length ? 'camera는 still(고정), push(다가감), pull(물러남), pan(가로 이동), focus(초점 이동)에서 고르세요.' :
    'description은 구체적인 한국어 동작 묘사입니다. prompt는 따로 쓰는 영어 스틸 구도 설명으로, 주체, 좌우 위치, 소품의 이동을 적습니다. motion은 그 컷의 영어 카메라 움직임, 동작, 환경음이고 불필요한 음성은 넣지 않습니다.',
    'duration은 1~15초(0.5초 단위) 값이고 전체 길이는 목표 길이에 가깝게 맞춥니다. mode는 이 컷에서 다음 컷을 보며 정합니다. 같은 장면의 이어지는 동작은 flow, 앵글 반전・시간 이동・장면 전환은 cut, 의도적으로 멈춘 화면은 hold입니다. 마지막 컷은 cut 또는 hold를 씁니다.',
    '실제로 화면에 나오는 소재 슬롯 slots만 고르세요. 혼자인 장면이라면 다른 사람을 넣지 마세요. 캐릭터의 외형, 소품, 대사를 서로 바꾸지 마세요.',
    'speaker는 narrator(해설), 화면에 나오는 캐릭터 슬롯, silent 중에서 고릅니다. line은 그 사람이 실제로 할 한국어 한 문장이며 초당 최대 3글자입니다. 이름을 앞에 붙이거나 괄호, 컷 설명을 넣지 마세요. silent이면 비워 둡니다.',
    '대사는 캐릭터의 시점이어야 합니다. 예: 동작이 "아호가 창을 여니 날이 밝았다."라면 "날이 밝았어, 우리 가자!"처럼 쓸 수 있고, 동작 문장을 그대로 베끼면 안 됩니다. 대사가 없으면 silent를 고르세요. 장면 번호를 소재 번호 대신 쓰지 마세요.',
    '모든 컷은 서로 다른 화면이어야 합니다. 원래 이야기의 사건 인과, 결말, 대사는 유지하고 규칙을 되풀이하지 마세요. 아래 제약에 맞는 JSON만 출력하세요.',
    JSON.stringify(directSchema(count, refs, !!events.length)),
  ].join('\n');
}

function adaptDraft(output, count, refs, events = []) {
  const shots = output?.shots;
  if (!Array.isArray(shots) || shots.length !== count) throw new Error(count + '개의 컷이 있어야 합니다');
  return shots.map((shot, i) => {
    if (!validText(shot?.scene) || !scales.includes(shot.scale) || !isValidDuration(shot.duration)) throw new Error('장면, 화면 크기와 1~15초(0.5초 단위) 길이를 빠짐없이 넣으세요');
    let ids = shot.slots ?? [];
    if (!Array.isArray(ids) || ids.some(id => !refs.some((_, n) => slot(n) === id))) {
      throw new Error('정의되지 않은 소재 번호가 있습니다');
    }
    const { beat, speaker, line: scriptedLine } = parseBeat(events[i]);
    let visual = {};
    if (beat) {
      ids = castFor(beat, refs, ids);
      if (!Object.hasOwn(cameras, shot.camera)) throw new Error('카메라 옵션이 올바르지 않습니다');
      visual = {
        description: beat, prompt: shot.scale + ' shot. ' + beat,
        motion: cameras[shot.camera] + '. ' + beat + ' Natural ambient sound only, no speech.',
      };
    }
    const selected = refs.filter((_, n) => ids.includes(slot(n)));
    if (speaker) {
      return { ...shot, ...visual, shot: i + 1, shotStory: beat, references: selected, speaker, line: scriptedLine };
    }
    const speakerIndex = refs.findIndex((_, n) => slot(n) === shot.speaker);
    // A product-only shot cannot have on-screen character dialogue. Keep authored
    // voiceovers (handled above), but drop invented dialogue instead of retrying the board.
    if (beat && emptyFrame(beat) && speakerIndex >= 0 && refs[speakerIndex].kind === 'character') {
      return { ...shot, ...visual, shot: i + 1, shotStory: beat, references: selected, speaker: 'silent', line: '' };
    }
    if (!['narrator', 'silent'].includes(shot.speaker) &&
      (speakerIndex < 0 || refs[speakerIndex].kind !== 'character' || !ids.includes(shot.speaker))) {
      throw new Error((i + 1) + '번째 컷의 말하는 사람은 화면에 나오는 캐릭터여야 합니다. 화면 밖 음성은 narrator를 쓰세요');
    }
    if (shot.speaker !== 'silent' && (!validText(shot.line) || shot.line.length > 80))
      throw new Error('짧은 대사를 넣으세요');
    const line = shot.speaker === 'silent' ? '' : shot.line.trim();
    const action = beat || shot.description;
    if (!validText(action)) throw new Error('화면 설명이 없습니다');
    const repeat = line && line.replace(/[。！？.?!]/g, '') === action.replace(/[。！？.?!]/g, '');
    const shared = selected.filter(r => r.kind === 'character' && line.includes(r.name) && action.includes(r.name));
    // Small models sometimes swap the giver and recipient when paraphrasing the action.
    const reversed = shared.some(a => shared.some(b =>
      action.indexOf(a.name) < action.indexOf(b.name) && line.indexOf(a.name) > line.indexOf(b.name)));
    if (reversed && /把|递|交给|送给|还给|传给/.test(action)) {
      return { ...shot, ...visual, shot: i + 1, shotStory: action, references: selected,
        speaker: 'narrator', line: action };
    }
    // An action repeated verbatim in first-person dialogue sounds like a stage direction.
    const narrate = speakerIndex >= 0 && (repeat || line.startsWith(refs[speakerIndex].name));
    const stageDirection = repeat && /镜头|画面中|特写|转场/.test(line);
    return {
      ...shot, ...visual, shot: i + 1, shotStory: beat || shot.description, references: selected,
      speaker: stageDirection ? 'silent' : narrate ? 'narrator' :
        speakerIndex < 0 ? shot.speaker : refs[speakerIndex].name,
      line: stageDirection ? '' : line,
    };
  });
}

// Distribute a requested running time in 0.5-second steps, preferring the most under-budget shot.
function pace(shots, target) {
  if (target === undefined || target === null) return shots.map(s => Number(s.duration) || 6);
  const n = shots.length;
  if (typeof target !== 'number' || !Number.isFinite(target)
      || Math.abs(target * 2 - Math.round(target * 2)) > 1e-9
      || target < n * MIN_DURATION || target > n * MAX_DURATION)
    throw new Error('목표 길이는 컷마다 1~15초 범위에서 0.5초 단위로 맞춘 총 초수여야 합니다');
  const result = shots.map(() => MIN_DURATION);
  let left = target - n * MIN_DURATION;
  while (left > 1e-9) {
    const step = Math.min(0.5, left);
    const priority = shots.map((shot, i) => result[i] + step > MAX_DURATION ? -Infinity :
      Math.max(Number(shot.duration) || 6, (shot.line || '').length / 3) - result[i]);
    const at = priority.indexOf(Math.max(...priority));
    result[at] = Math.round((result[at] + step) * 2) / 2;
    left = Math.round((left - step) * 2) / 2;
  }
  return result;
}

const sameCast = (a, b) => {
  const ids = shot => (shot.references || []).filter(ref => ref.kind === 'character')
    .map(ref => ref.assetId).sort().join(',');
  return ids(a) === ids(b);
};

// Models sometimes repeat a scene label one shot past a doorway or a time jump.
function hasTransitionCue(from, to) {
  const action = to.description || '';
  if (/转场|切到|切至|第二天|次日|多年后|与此同时|走进|步入|走出|离开|返回|来到|抵达|回到|전환|다음 날|이튿날|그날 밤|몇 년 후|그 후|걸어 들어|들어서|나선|떠나|돌아|도착|\b(?:next day|years later|cut to|enters|exits|arrives at)\b/i.test(action)) return true;
  const place = from.scene?.split('·')[0]?.trim();
  return Boolean(place && from.description?.includes(place) && !action.includes(place) &&
    /(?:在|位于|身处)[^，。！？\s]+/.test(action));
}

function plan(shots, target) {
  const seconds = pace(shots, target);
  return shots.map((shot, i) => {
    const next = shots[i + 1];
    let reason;
    if (shot.mode === 'flow') {
      if (!next) reason = '마지막 컷은 따로 마무리합니다';
      else if (next.scene !== shot.scene) reason = '장면이 바뀌어 장면 사이 보간을 피합니다';
      else if (hasTransitionCue(shot, next)) reason = '대본이 장소나 시간 변화를 알려 주어 컷을 유지합니다';
      else if (!sameCast(shot, next)) reason = '화면에 나오는 인물이 바뀌어 캐릭터 변형을 막습니다';
      else if (Math.abs(scales.indexOf(shot.scale) - scales.indexOf(next.scale)) >= 2)
        reason = '화면 크기 차이가 커서 컷으로 바꿉니다';
    }
    return { ...shot, duration: seconds[i], ...(reason ? { mode: 'cut', cutReason: reason } : {}) };
  });
}


function manual(sentence, count, refs, target) {
  const events = beats(sentence, count);
  if (!events.length) throw new Error('컷마다 한 줄씩 쓰세요. 줄 수가 컷 수와 같아야 합니다');
  const shots = events.map((event, i) => {
    const { beat, speaker, line } = parseBeat(event);
    const ids = castFor(beat, refs, refs.flatMap((ref, n) => ref.kind === 'character' ? [] : [slot(n)]));
    return {
      shot: i + 1, scene: '1', scale: i === 0 ? 'wide' : 'medium', description: beat, shotStory: beat,
      motion: '', mode: 'hold', duration: 6, prompt: beat, speaker: speaker || 'narrator', line: line ?? beat,
      references: refs.filter((_, n) => ids.includes(slot(n))),
    };
  });
  return plan(shots, target);
}

module.exports = { directSchema, instructions, adaptDraft, plan, pace, beats, manual };
