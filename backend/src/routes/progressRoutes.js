const express = require('express');
const { getProgress, listProgress, cancelProgress } = require('../controllers/progressController');

const router = express.Router();

router.get('/', (req, res) => (req.query.active ? getProgress(req, res) : listProgress(req, res)));
router.get('/:id', getProgress);
router.post('/:id/cancel', cancelProgress);

module.exports = router;
