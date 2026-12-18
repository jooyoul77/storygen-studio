// 기본 굽기 스킬 등록. 새 스킬은 아래 registerSkill() 한 줄만 추가하면 된다.
//   const mySkill = require('./mySkill'); registerSkill(mySkill);
// 계약과 확장 규약: openspec/changes/phase4-remotion-unified-bake/design.md §D1
const registry = require('./registry');
const cartoon = require('./cartoon');
const news = require('./news');
const voiceStudio = require('./voiceStudio');

for (const skill of [cartoon, news, voiceStudio]) {
  if (!registry.getSkill(skill.id)) registry.registerSkill(skill);
}

/** 등록된 스킬과 지금 이 환경에서 바로 쓸 수 있는지(ready)를 돌려준다. */
function describeSkills({ shortMakerDir = process.env.SHORT_MAKER_DIR, deps = {} } = {}) {
  return registry.listSkills().map(skill => {
    let ready = true;
    let reason = null;
    let warnings = [];
    try {
      const result = skill.check({ shortMakerDir, deps });
      warnings = Array.isArray(result?.warnings) ? result.warnings : [];
    } catch (error) {
      ready = false;
      reason = error.message;
    }
    return {
      id: skill.id,
      label: skill.label,
      templates: [...skill.templates],
      aspects: [...skill.aspects],
      stages: skill.stages.map(stage => ({ ...stage })),
      ready,
      reason,
      warnings,
    };
  });
}

module.exports = {
  ...registry,
  cartoon,
  news,
  voiceStudio,
  describeSkills,
};
