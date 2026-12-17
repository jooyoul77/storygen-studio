// RTX 4070 12GB용 ComfyUI 순차 배치.
// 이미지 전 컷(동시성 1) → Wan2.2 i2v 전 컷(동시성 1, maxI2v 상한). 동시 실행 금지.

function isI2vShot(shot) {
  const motion = shot?.motion;
  return Boolean(motion && typeof motion === 'object' && motion.kind === 'i2v');
}

/**
 * @param {object[]} shots
 * @param {{maxI2v?: number}} options maxI2v를 생략하면 i2v 대상 전부, 0이면 i2v 없음
 */
function planBatch(shots, options = {}) {
  if (!Array.isArray(shots)) throw new Error('shots 배열이 필요합니다');
  const rawMax = options.maxI2v;
  const cap = rawMax === undefined || rawMax === null ? Infinity : Math.max(0, Math.floor(Number(rawMax) || 0));
  const images = shots.map((shot, i) => ({
    index: typeof shot.index === 'number' ? shot.index : i,
    shot, key: 'image', prompt: shot.prompt || shot.description || '', status: 'pending',
  }));
  const i2v = [];
  shots.forEach((shot, i) => {
    if (i2v.length >= cap) return;
    if (!isI2vShot(shot)) return;
    i2v.push({
      index: typeof shot.index === 'number' ? shot.index : i,
      shot, key: 'i2v', prompt: shot.motion.i2v_prompt || shot.prompt || '', status: 'pending',
    });
  });
  return {
    maxI2v: cap === Infinity ? null : cap,
    phases: [
      { id: 'images', items: images },
      { id: 'i2v', items: i2v },
    ],
  };
}

/**
 * 배치를 순서대로 실행한다. 이미지가 모두 끝난 뒤에만 i2v가 시작된다.
 * @param {{phases: object[]}} plan
 * @param {{generateImage?: Function, generateI2v?: Function}} handlers
 * @param {{onProgress?: Function}} options
 */
async function runBatch(plan, handlers = {}, options = {}) {
  const notify = event => { try { options.onProgress?.(event); } catch { /* progress must not break render */ } };
  const signal = options.signal;
  const aborted = () => Boolean(signal && signal.aborted);
  let canceled = false;
  let active = 0;
  let peakConcurrency = 0;
  const results = { images: [], i2v: [] };
  const failedImages = new Set();

  const imagesPhase = plan.phases.find(p => p.id === 'images') || { items: [] };
  const i2vPhase = plan.phases.find(p => p.id === 'i2v') || { items: [] };

  const images = imagesPhase.items;
  for (let i = 0; i < images.length; i++) {
    if (aborted()) { canceled = true; break; }
    const item = images[i];
    notify({ phase: 'images', index: item.index, completed: i, total: images.length,
      percent: images.length ? Math.round((i / images.length) * 100) : 100, status: 'running' });
    active++;
    peakConcurrency = Math.max(peakConcurrency, active);
    try {
      if (typeof handlers.generateImage !== 'function') throw new Error('generateImage 핸들러가 없습니다');
      const asset = await handlers.generateImage(item.shot, { index: item.index });
      results.images.push({ index: item.index, status: 'completed', asset });
    } catch (error) {
      failedImages.add(item.index);
      results.images.push({ index: item.index, status: 'failed', error: error.message });
    } finally {
      active--;
    }
    if (aborted()) { canceled = true; break; }
    const last = results.images.at(-1);
    notify({ phase: 'images', index: item.index, completed: i + 1, total: images.length,
      percent: images.length ? Math.round(((i + 1) / images.length) * 100) : 100,
      status: last.status, shotPercent: last.status === 'completed' ? 100 : 0 });
  }

  // 취소되면 남은 이미지도 i2v도 시작하지 않는다.
  if (canceled || aborted()) {
    return { ...results, peakConcurrency, canceled: true };
  }

  const runnable = i2vPhase.items.filter(item => !failedImages.has(item.index));
  for (const item of i2vPhase.items.filter(it => failedImages.has(it.index))) {
    results.i2v.push({ index: item.index, status: 'skipped', reason: 'image_failed' });
  }
  for (let i = 0; i < runnable.length; i++) {
    if (aborted()) { canceled = true; break; }
    const item = runnable[i];
    notify({ phase: 'i2v', index: item.index, completed: i, total: runnable.length,
      percent: runnable.length ? Math.round((i / runnable.length) * 100) : 100, status: 'running' });
    active++;
    peakConcurrency = Math.max(peakConcurrency, active);
    try {
      if (typeof handlers.generateI2v !== 'function') throw new Error('generateI2v 핸들러가 없습니다');
      const clip = await handlers.generateI2v(item.shot, { index: item.index });
      results.i2v.push({ index: item.index, status: 'completed', clip });
    } catch (error) {
      results.i2v.push({ index: item.index, status: 'fallback', fallback: 'zoompan', error: error.message });
    } finally {
      active--;
    }
    if (aborted()) { canceled = true; break; }
    const last = results.i2v.at(-1);
    notify({ phase: 'i2v', index: item.index, completed: i + 1, total: runnable.length,
      percent: runnable.length ? Math.round(((i + 1) / runnable.length) * 100) : 100,
      status: last.status, shotPercent: last.status === 'completed' ? 100 : 0 });
  }

  return { ...results, peakConcurrency, canceled };
}

/** runBatch.onProgress를 progress 서비스로 연결한다. */
function reportToProgress(jobId, progressService) {
  return event => {
    try {
      if (event.phase) {
        progressService.updateStage(jobId, event.phase, {
          status: event.percent >= 100 && event.status !== 'running' ? 'done' : 'running',
          percent: event.percent,
          message: event.phase + ' ' + event.completed + '/' + event.total,
        });
      }
      if (typeof event.index === 'number') {
        const status = event.status === 'completed' ? 'completed'
          : event.status === 'failed' || event.status === 'fallback' ? 'error'
            : event.status === 'skipped' ? 'pending' : 'rendering';
        const percent = event.shotPercent ?? (event.status === 'running'
          ? Math.min(90, 10 + Math.round((event.percent || 0) * 0.8)) : 0);
        progressService.updateShot(jobId, event.index, { status, percent });
      }
    } catch { /* job may be missing */ }
  };
}

/** comfyImage의 폴링 진행(attempt/maxAttempts)을 컷 퍼센트로 매핑한다. */
function pollReporter(jobId, index, progressService, { from = 10, to = 90 } = {}) {
  return ({ attempt, maxAttempts }) => {
    const ratio = maxAttempts > 0 ? Math.min(1, attempt / maxAttempts) : 1;
    const percent = Math.round(from + (to - from) * ratio);
    try {
      progressService.updateShot(jobId, index, { status: 'rendering', percent });
    } catch { /* ignore */ }
  };
}

module.exports = { planBatch, runBatch, reportToProgress, pollReporter, isI2vShot };
