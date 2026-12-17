// 원클릭 자동 실행(Autopilot): 이미지 전 컷(ComfyUI) → Wan2.2 i2v 설정 컷 → 진행률 → 준비 완료 저장.
const progress = require('./progress');
const cancellation = require('./cancellation');
const comfyControl = require('./comfyControl');
const { planBatch, runBatch, reportToProgress, pollReporter } = require('./comfyBatch');
const imageGen = require('./imageGenService');
const comfyI2v = require('./comfyI2v');
const galleryStore = require('./galleryStore');
const { normalizeAspect, dimensionsFor } = require('./aspect');
const { resolveAsset } = require('./assets');

const STAGE_WEIGHTS = { images: 60, i2v: 30, save: 10 };
const runs = new Map();
const active = new Map();

function safeResolve(shot) {
  try { return resolveAsset(shot); } catch { return null; }
}

function keyFor(story, jobId) {
  return story.id || jobId;
}

function getRun(projectId) {
  return projectId ? runs.get(projectId) || null : null;
}

function isRunning(projectId) {
  return Boolean(projectId && active.has(projectId));
}

function activeJobId(projectId) {
  return active.get(projectId)?.jobId || null;
}

function beginAutopilot(story, options = {}, deps = {}) {
  if (!story || !Array.isArray(story.storyboard) || !story.storyboard.length) {
    throw new Error('프로젝트 storyboard가 필요합니다');
  }
  const progressService = deps.progressService || progress;
  const cancellationService = deps.cancellation || cancellation;
  const shots = story.storyboard;
  const rawMax = options.maxI2v;
  const maxI2v = rawMax === undefined || rawMax === null ? undefined : Math.max(0, Math.floor(Number(rawMax) || 0));
  const job = progressService.startJob({
    kind: 'autopilot',
    title: '자동 실행',
    stages: [
      { id: 'images', label: '이미지 생성', weight: STAGE_WEIGHTS.images },
      { id: 'i2v', label: 'Wan2.2 i2v', weight: STAGE_WEIGHTS.i2v },
      { id: 'save', label: '준비 완료 저장', weight: STAGE_WEIGHTS.save },
    ],
    shots: shots.map((shot, index) => ({ index, label: '컷 ' + (index + 1), status: 'pending', percent: 0 })),
  });
  const run = {
    projectId: story.id || null,
    jobId: job.id,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    totalShots: shots.length,
    images: { total: shots.length, generated: 0, failed: 0 },
    i2v: { configured: 0, completed: 0, fallback: 0, skipped: 0 },
    failures: [],
    warnings: [],
    ready: false,
    error: null,
  };
  const key = keyFor(story, job.id);
  runs.set(key, run);
  const token = cancellationService.create(job.id);
  // ComfyUI를 쓰는 실행이면 취소 시 현재 실행과 대기 큐를 비운다(실패해도 취소는 진행).
  const useComfy = Boolean(deps.interruptComfy) || process.env.IMAGE_PROVIDER === 'comfyui' || Boolean(process.env.COMFYUI_URL);
  if (useComfy) {
    token.onCancel(async () => {
      const result = await (deps.interruptComfy || comfyControl.interruptComfy)();
      run.comfy = result;
    });
  }
  const promise = new Promise(resolve => {
    const start = () => {
      execute({ story, options, deps, jobId: job.id, progressService, run, maxI2v, token })
        .then(resolve)
        .catch(error => {
          run.status = 'error';
          run.error = error.message;
          run.finishedAt = new Date().toISOString();
          try { progressService.finishJob(job.id, { status: 'error', error: error.message }); } catch { /* job trimmed */ }
          resolve(run);
        });
    };
    if (deps.sync) start();
    else setImmediate(start);
  }).finally(() => {
    active.delete(key);
    cancellationService.release(job.id);
  });
  active.set(key, { jobId: job.id, promise });
  return { jobId: job.id, promise, run };
}

async function execute({ story, options = {}, deps = {}, jobId, progressService, run, maxI2v, token }) {
  const shots = story.storyboard.map((shot, index) => ({ ...shot, index }));
  const aspect = normalizeAspect(story.aspect);
  const dims = dimensionsFor(aspect);
  const generateImage = deps.generateImage || (opts => imageGen.generateImage(opts));
  const generateI2v = deps.generateI2v || ((shot, asset, opts) => comfyI2v.generateI2v(shot, asset, opts));
  const saveStory = deps.saveStory || (updated => galleryStore.saveStory(updated));
  const report = reportToProgress(jobId, progressService);
  // 취소된 뒤 늦게 도착한 진행 이벤트는 무시해 canceled 상태를 덮지 않는다.
  const notify = event => { if (!token?.canceled) report(event); };
  const guardedProgress = reporter => event => { if (!token?.canceled) reporter(event); };
  const plan = planBatch(shots, { maxI2v });
  const i2vItems = plan.phases.find(phase => phase.id === 'i2v')?.items || [];
  run.i2v.configured = i2vItems.length;

  progressService.updateStage(jobId, 'images', { status: 'running', percent: 0, message: '이미지 생성 준비' });
  const imageAssets = new Map();

  const handlers = {
    generateImage: async (shot, { index }) => {
      const lockedAsset = shot.locked ? safeResolve(shot) : null;
      if (lockedAsset) {
        const kept = { ...lockedAsset, skipped: true };
        imageAssets.set(index, kept);
        return kept;
      }
      const referenceWorkflow = process.env.COMFYUI_REFERENCE_WORKFLOW;
      const refs = referenceWorkflow && Array.isArray(shot.references)
        ? shot.references.filter(ref => safeResolve(ref))
        : [];
      const baseOptions = {
        prompt: shot.prompt || shot.description || '',
        style: story.style || shot.style || '',
        references: refs,
        heroSubject: shots[0]?.heroSubject || '',
        previousStyleHint: index > 0 && shots[index - 1]?.mode === 'flow' ? shots[index - 1].prompt : '',
        scale: shot.scale,
        aspect,
        onProgress: guardedProgress(pollReporter(jobId, index, progressService)),
      };
      let asset;
      try {
        asset = await generateImage(baseOptions);
      } catch (error) {
        if (refs.length && /참조 이미지|워크플로/.test(error.message)) {
          run.warnings.push('컷 ' + (index + 1) + ': 참조 이미지 없이 다시 생성');
          asset = await generateImage({ ...baseOptions, references: [] });
        } else {
          throw error;
        }
      }
      const clean = { assetId: asset.assetId, imageUrl: asset.imageUrl, skipped: Boolean(asset.skipped) };
      imageAssets.set(index, clean);
      return clean;
    },
    generateI2v: async (shot, { index }) => {
      const asset = imageAssets.get(index);
      return generateI2v(shot, asset, {
        aspect, width: dims.width, height: dims.height,
        onProgress: guardedProgress(pollReporter(jobId, index, progressService, { from: 10, to: 95 })),
      });
    },
  };

  const result = await runBatch(plan, handlers, { onProgress: event => notify(event), signal: token?.signal });

  // 사용자가 중지하면 다음 컷/단계로 가지 않고, 갤러리도 건드리지 않는다.
  if (result.canceled || token?.canceled) {
    run.status = 'canceled';
    run.error = '사용자가 중지했습니다';
    run.finishedAt = new Date().toISOString();
    run.ready = false;
    run.images = {
      total: plan.phases.find(phase => phase.id === 'images')?.items.length || shots.length,
      generated: result.images.filter(item => item.status === 'completed').length,
      failed: result.images.filter(item => item.status === 'failed').length,
    };
    finishIfRunning(progressService, jobId, { status: 'canceled', error: run.error });
    return run;
  }

  const imageFailures = result.images.filter(item => item.status === 'failed');
  if (imageFailures.length) {
    const completedRatio = result.images.length
      ? Math.round(((result.images.length - imageFailures.length) / result.images.length) * 100) : 0;
    progressService.updateStage(jobId, 'images', {
      status: 'error', percent: completedRatio, message: '이미지 실패 ' + imageFailures.length + '/' + result.images.length,
    });
  } else {
    progressService.updateStage(jobId, 'images', {
      status: 'done', percent: 100, message: '이미지 ' + result.images.length + '/' + result.images.length,
    });
  }
  const i2vCompleted = result.i2v.filter(item => item.status === 'completed').length;
  const i2vFallback = result.i2v.filter(item => item.status === 'fallback').length;
  const i2vSkipped = result.i2v.filter(item => item.status === 'skipped').length;
  progressService.updateStage(jobId, 'i2v', {
    status: 'done',
    percent: 100,
    message: i2vItems.length
      ? 'i2v 완료 ' + i2vCompleted + (i2vFallback ? ' · 폴백 ' + i2vFallback : '') + (i2vSkipped ? ' · 건너뜀 ' + i2vSkipped : '')
      : 'i2v 대상 없음',
  });

  if (token?.canceled) {
    run.status = 'canceled';
    run.error = '사용자가 중지했습니다';
    run.finishedAt = new Date().toISOString();
    finishIfRunning(progressService, jobId, { status: 'canceled', error: run.error });
    return run;
  }
  progressService.updateStage(jobId, 'save', { status: 'running', percent: 10, message: '준비 완료 저장' });
  const nowIso = new Date().toISOString();
  const i2vByIndex = new Map(result.i2v.map(item => [item.index, item]));
  const nextBoard = story.storyboard.map((shot, index) => {
    const image = result.images.find(item => item.index === index);
    const i2v = i2vByIndex.get(index);
    const next = { ...shot };
    if (image?.status === 'completed' && image.asset) {
      const skipped = Boolean(image.asset.skipped);
      next.assetId = image.asset.assetId;
      next.imageUrl = image.asset.imageUrl;
      next.status = 'ready';
      next.error = null;
      next.still = { assetId: image.asset.assetId, source: skipped ? (shot.still?.source || 'upload') : 'comfyui' };
      next.autopilot = {
        ...(next.autopilot || {}),
        image: skipped ? 'locked' : 'generated',
        i2v: i2v ? i2v.status : 'none',
        updatedAt: nowIso,
      };
    } else if (image?.status === 'failed') {
      next.status = 'failed';
      next.error = image.error;
      next.autopilot = { ...(next.autopilot || {}), image: 'failed', error: image.error, updatedAt: nowIso };
    }
    if (i2v?.status === 'completed' && i2v.clip) {
      next.i2vClip = {
        status: 'completed', file: i2v.clip.file, url: i2v.clip.url, bytes: i2v.clip.bytes,
        width: i2v.clip.width, height: i2v.clip.height, fps: i2v.clip.fps,
        frames: i2v.clip.frames, updatedAt: nowIso,
      };
    } else if (i2v?.status === 'fallback') {
      next.i2vClip = { status: 'fallback', fallback: 'zoompan', error: i2v.error, updatedAt: nowIso };
    } else if (i2v?.status === 'skipped') {
      next.i2vClip = { status: 'skipped', reason: i2v.reason || 'image_failed', updatedAt: nowIso };
    }
    return next;
  });

  const updatedStory = {
    ...story,
    shotCount: nextBoard.length,
    storyboard: nextBoard,
    videos: story.videos || [],
    aspect: story.aspect || aspect,
  };
  if (story.id || deps.saveStory) await saveStory(updatedStory);

  progressService.updateStage(jobId, 'save', { status: 'done', percent: 100, message: '준비 완료 저장됨' });

  Object.assign(run, {
    status: imageFailures.length ? 'error' : 'done',
    finishedAt: nowIso,
    images: {
      total: result.images.length,
      generated: result.images.filter(item => item.status === 'completed').length,
      failed: imageFailures.length,
    },
    i2v: { configured: i2vItems.length, completed: i2vCompleted, fallback: i2vFallback, skipped: i2vSkipped },
    failures: imageFailures.map(item => ({ index: item.index, shot: item.index + 1, error: item.error })),
    ready: imageFailures.length === 0,
    error: imageFailures.length ? '이미지 ' + imageFailures.length + '컷 생성 실패' : null,
    storyboard: nextBoard,
  });
  if (imageFailures.length) progressService.finishJob(jobId, { status: 'error', error: run.error });
  else progressService.finishJob(jobId, { status: 'done' });
  return run;
}

function finishIfRunning(progressService, jobId, options) {
  try {
    if (typeof progressService.getJob === 'function' && progressService.getJob(jobId)?.status !== 'running') return;
  } catch { /* missing job is fine */ }
  try { progressService.finishJob(jobId, options); } catch { /* job may be trimmed */ }
}

function resetRuns() {
  runs.clear();
}

module.exports = {
  STAGE_WEIGHTS,
  beginAutopilot,
  getRun,
  isRunning,
  activeJobId,
  resetRuns,
};
