const express = require('express');
const { getProgress, listProgress } = require('../controllers/progressController');

const router = express.Router();

router.get('/', (req, res) => (req.query.active ? getProgress(req, res) : listProgress(req, res)));
router.get('/:id', getProgress);

module.exports = router;
