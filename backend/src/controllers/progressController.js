const progress = require('../services/progress');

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
