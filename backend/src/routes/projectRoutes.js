const express = require('express');
const { getProject, startAutopilot, getAutopilot, startBake, getBake } = require('../controllers/projectController');

const router = express.Router();

router.get('/:id', getProject);
router.get('/:id/autopilot', getAutopilot);
router.post('/:id/autopilot', startAutopilot);
router.get('/:id/bake', getBake);
router.post('/:id/bake', startBake);

module.exports = router;
