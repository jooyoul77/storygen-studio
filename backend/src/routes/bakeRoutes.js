const express = require('express');
const { listBakeSkills } = require('../controllers/projectController');

const router = express.Router();

// 굽기 스킬 카탈로그: 어떤 렌더러(cartoon/news/…)가 등록돼 있고 지금 쓸 수 있는지.
router.get('/skills', listBakeSkills);

module.exports = router;
