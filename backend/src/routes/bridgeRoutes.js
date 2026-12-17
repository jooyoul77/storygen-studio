const express = require('express');
const { importBridge, exportBridge, importAsset } = require('../controllers/bridgeController');

const router = express.Router();

router.post('/import', importBridge);
router.post('/export', exportBridge);
router.post('/asset/import', importAsset);

module.exports = router;
