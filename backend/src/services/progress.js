// 영상 작업 진행률(단계 가중치 + 컷별 상태)을 인메모리로 추적한다.
// 최근 완료 작업은 조회 가능하도록 최대 100개를 보관한다.
const MAX_JOBS = 100;
const jobs = new Map();
let counter = 0;

const clamp = n => Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)));
const nowIso = () => new Date().toISOString();
// 같은 밀리초 안에 갱신해도 updatedAt이 이전 값보다 커지도록 보장한다.
const nextIso = previous => {
  const prevMs = Date.parse(previous || '');
  const now = Date.now();
  return new Date(Number.isFinite(prevMs) ? Math.max(now, prevMs + 1) : now).toISOString();
};

function computePercent(job) {
  if (job.status === 'done') return 100;
  let total = 0;
  let sum = 0;
  for (const stage of job.stages) {
    const weight = Number.isFinite(stage.weight) && stage.weight > 0 ? stage.weight : 1;
    total += weight;
    sum += weight * (clamp(stage.percent) / 100);
  }
  return total ? clamp((sum / total) * 100) : 0;
}

function snapshot(job) {
  return {
    id: job.id, kind: job.kind, title: job.title, status: job.status,
    percent: computePercent(job), stage: job.stage, message: job.message,
    stages: job.stages.map(s => ({ ...s })), shots: job.shots.map(s => ({ ...s })),
    error: job.error, startedAt: job.startedAt, updatedAt: job.updatedAt,
  };
}

function trim() {
  while (jobs.size > MAX_JOBS) {
    const oldest = jobs.keys().next().value;
    jobs.delete(oldest);
  }
}

function startJob({ id, kind = 'video', title = '', stages = [], shots = [] } = {}) {
  const jobId = id || 'job_' + Date.now() + '_' + (++counter);
  const now = nowIso();
  const job = {
    id: jobId, kind, title, status: 'running', stage: stages[0]?.id || null, message: '',
    stages: stages.map(s => ({
      id: s.id, label: s.label || s.id,
      weight: Number.isFinite(s.weight) && s.weight > 0 ? s.weight : 1,
      status: s.status || 'pending', percent: clamp(s.percent || 0),
    })),
    shots: shots.map(s => ({
      index: s.index, label: s.label || '컷 ' + (s.index + 1),
      status: s.status || 'pending', percent: clamp(s.percent || 0),
    })),
    error: null, startedAt: now, updatedAt: now,
  };
  jobs.set(jobId, job);
  trim();
  return snapshot(job);
}

function _getInternal(jobId) {
  const job = jobs.get(jobId);
  if (!job) throw new Error('진행률 작업을 찾을 수 없습니다: ' + jobId);
  return job;
}

function updateStage(jobId, stageId, updates = {}) {
  const job = _getInternal(jobId);
  const stage = job.stages.find(s => s.id === stageId);
  if (!stage) throw new Error('알 수 없는 단계입니다: ' + stageId);
  job.stage = stageId;
  if (updates.status !== undefined) stage.status = updates.status;
  if (updates.status === 'running' && stage.percent === 0 && updates.percent === undefined) stage.percent = 1;
  if (updates.percent !== undefined) stage.percent = clamp(updates.percent);
  if (updates.status === 'done') stage.percent = 100;
  if (updates.message !== undefined) job.message = String(updates.message);
  job.updatedAt = nextIso(job.updatedAt);
  return snapshot(job);
}

function updateShot(jobId, index, updates = {}) {
  const job = _getInternal(jobId);
  const shot = job.shots.find(s => s.index === index);
  if (!shot) throw new Error('알 수 없는 컷 번호입니다: ' + index);
  if (updates.status !== undefined) shot.status = updates.status;
  if (updates.percent !== undefined) shot.percent = clamp(updates.percent);
  if (updates.status === 'completed') shot.percent = 100;
  if (updates.message !== undefined) job.message = String(updates.message);
  job.updatedAt = nextIso(job.updatedAt);
  return snapshot(job);
}

function finishJob(jobId, { status = 'done', error = null } = {}) {
  const job = _getInternal(jobId);
  job.status = status;
  job.error = error;
  if (status === 'done') {
    for (const stage of job.stages) { stage.status = 'done'; stage.percent = 100; }
    for (const shot of job.shots) { shot.status = 'completed'; shot.percent = 100; }
    job.stage = job.stages.at(-1)?.id || job.stage;
    job.message = '완료';
  } else if (status === 'canceled') {
    // 취소는 부분 진행을 그대로 둔다. 진행 중이던 단계만 canceled로 바꾸고, 대기 단계는 pending으로 남긴다.
    for (const stage of job.stages) {
      if (stage.status === 'running') stage.status = 'canceled';
    }
    for (const shot of job.shots) {
      if (shot.status === 'rendering') shot.status = 'pending';
    }
    job.message = '중지됨';
  } else {
    for (const stage of job.stages) {
      if (stage.status === 'running') stage.status = 'error';
    }
  }
  job.updatedAt = nextIso(job.updatedAt);
  return snapshot(job);
}

function getJob(jobId) {
  const job = jobs.get(jobId);
  return job ? snapshot(job) : null;
}

function listJobs({ active = false } = {}) {
  const all = [...jobs.values()].map(snapshot);
  if (active) return all.filter(job => job.status === 'running');
  return all.slice(-20).reverse();
}

function reset() {
  jobs.clear();
  counter = 0;
}

module.exports = { startJob, updateStage, updateShot, finishJob, getJob, listJobs, reset, MAX_JOBS };
