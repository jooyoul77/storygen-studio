const express = require('express');
const { getProject, startAutopilot, getAutopilot } = require('../controllers/projectController');

const router = express.Router();

router.get('/:id', getProject);
router.get('/:id/autopilot', getAutopilot);
router.post('/:id/autopilot', startAutopilot);

module.exports = router;
