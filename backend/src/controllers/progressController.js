const progress = require('../services/progress');
const cancellation = require('../services/cancellation');

exports.getProgress = (req, res) => {
  if (req.query.active === '1' || req.query.active === 'true') {
    return res.json({ jobs: progress.listJobs({ active: true }) });
  }
  const job = progress.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '진행률 작업을 찾을 수 없습니다.' });
  res.json({ job });
};

exports.listProgress = (_req, res) => {
  res.json({ jobs: progress.listJobs({ active: false }) });
};

// 실행 중 작업(autopilot·bake)을 중지한다. 취소 훅(ComfyUI 정리, 서브프로세스 종료)을 기다린 뒤
// 진행률 job을 canceled로 마무리한다. 이미 끝난 작업은 canceled:false로 현재 상태만 돌려준다.
exports.cancelProgress = async (req, res) => {
  const job = progress.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '진행률 작업을 찾을 수 없습니다.' });
  if (job.status !== 'running') return res.json({ canceled: false, job });
  if (!cancellation.has(job.id)) {
    return res.status(409).json({ error: '이 작업은 중지할 수 없습니다', job });
  }
  const result = await cancellation.cancel(job.id, { reason: '사용자가 중지했습니다' });
  let updated = progress.getJob(job.id);
  if (updated?.status === 'running') {
    updated = progress.finishJob(job.id, { status: 'canceled', error: '사용자가 중지했습니다' });
  }
  res.json({ canceled: result.canceled, job: updated, cleanup: result.results });
};
