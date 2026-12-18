const path = require('node:path');
const galleryStore = require('../services/galleryStore');
const autopilot = require('../services/autopilot');
const bake = require('../services/bake');
const bakeSkills = require('../services/bakeSkills');
const { exportRoot, pathInside } = require('../services/sianExport');

function publicRun(run) {
  if (!run) return null;
  const { storyboard, ...summary } = run;
  return summary;
}

exports.getProject = async (req, res) => {
  try {
    const story = await galleryStore.getStory(req.params.id);
    if (!story) return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다' });
    res.json({ story });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

exports.startAutopilot = async (req, res) => {
  try {
    const projectId = req.params.id;
    const story = await galleryStore.getStory(projectId);
    if (!story) return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다' });
    if (!Array.isArray(story.storyboard) || !story.storyboard.length) {
      return res.status(400).json({ error: '스토리보드가 비어 있습니다' });
    }
    if (autopilot.isRunning(projectId)) {
      return res.status(409).json({ error: '자동 실행이 이미 진행 중입니다', jobId: autopilot.activeJobId(projectId) });
    }
    if (bake.isRunning(projectId)) {
      return res.status(409).json({ error: '완제품 굽기가 진행 중입니다. 먼저 중지하세요', jobId: bake.activeJobId(projectId) });
    }
    const input = req.body?.options || req.body || {};
    const { jobId } = autopilot.beginAutopilot(story, { maxI2v: input.maxI2v });
    res.status(202).json({ projectId, jobId, progressJobId: jobId, status: 'running' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.getAutopilot = (req, res) => {
  res.json({ run: publicRun(autopilot.getRun(req.params.id)) });
};

exports.startBake = async (req, res) => {
  try {
    const projectId = req.params.id;
    const story = await galleryStore.getStory(projectId);
    if (!story) return res.status(404).json({ error: '프로젝트를 찾을 수 없습니다' });
    if (!Array.isArray(story.storyboard) || !story.storyboard.length) {
      return res.status(400).json({ error: '스토리보드가 비어 있습니다' });
    }
    if (bake.isRunning(projectId)) {
      return res.status(409).json({ error: '완제품 굽기가 이미 진행 중입니다', jobId: bake.activeJobId(projectId) });
    }
    if (autopilot.isRunning(projectId)) {
      return res.status(409).json({ error: '자동 실행이 진행 중입니다. 먼저 중지하세요', jobId: autopilot.activeJobId(projectId) });
    }
    const input = req.body?.options || req.body || {};
    let outDir;
    if (input.outDir) {
      outDir = path.resolve(String(input.outDir));
      if (!pathInside(exportRoot(), outDir)) {
        return res.status(400).json({ error: 'outDir는 SIAN_EXPORT_DIR 안이어야 합니다' });
      }
    }
    const { jobId } = bake.beginBake(story, {
      outDir,
      python: input.python,
      template: input.template,
      skill: input.skill,
    });
    res.status(202).json({ projectId, jobId, progressJobId: jobId, status: 'running' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.getBake = (req, res) => {
  res.json({ run: publicRun(bake.getRun(req.params.id)) });
};

exports.listBakeSkills = (req, res) => {
  try {
    res.json({ skills: bakeSkills.describeSkills({}) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};
