// 굽기 스킬(렌더러 어댑터) 레지스트리.
// 새 영상 스킬(rife·3d·voice_studio …)은 이 계약을 만족하는 모듈을 만들어
//   registerSkill(require('./<id>'))
// 한 줄로 등록하고 templates 에 새 값을 선언하면 브리지 project.template 만으로 선택된다.
// 굽기 오케스트레이션·진행률·취소·등록·API·UI 코드는 손대지 않는다.
const REQUIRED_FUNCTIONS = ['check', 'prepare', 'command', 'collect'];
const ID_PATTERN = /^[a-z][a-z0-9_]*$/;
const DEFAULT_TEMPLATE = 'cartoon';
const DEFAULT_STAGES = [
  { id: 'export', label: '내보내기', weight: 5 },
  { id: 'render', label: '렌더', weight: 85 },
  { id: 'register', label: '결과물 등록', weight: 10 },
];

function assertSkill(skill) {
  if (!skill || typeof skill !== 'object') throw new Error('굽기 스킬은 객체여야 합니다');
  if (typeof skill.id !== 'string' || !ID_PATTERN.test(skill.id)) {
    throw new Error('굽기 스킬 id가 올바르지 않습니다: ' + String(skill.id) + ' (영문 소문자·숫자·밑줄)');
  }
  if (typeof skill.label !== 'string' || !skill.label.trim()) {
    throw new Error('굽기 스킬 ' + skill.id + ': label이 필요합니다');
  }
  if (!Array.isArray(skill.templates) || !skill.templates.length
      || skill.templates.some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('굽기 스킬 ' + skill.id + ': templates 배열(1개 이상)이 필요합니다');
  }
  for (const name of REQUIRED_FUNCTIONS) {
    if (typeof skill[name] !== 'function') {
      throw new Error('굽기 스킬 ' + skill.id + ': ' + name + '() 함수가 필요합니다');
    }
  }
  const aspects = skill.aspects === undefined ? ['9:16', '16:9'] : skill.aspects;
  if (!Array.isArray(aspects) || !aspects.length) {
    throw new Error('굽기 스킬 ' + skill.id + ': aspects 배열이 필요합니다');
  }
  const stages = skill.stages === undefined ? DEFAULT_STAGES : skill.stages;
  if (!Array.isArray(stages) || !stages.length
      || stages.some(stage => !stage || typeof stage.id !== 'string' || !stage.id)) {
    throw new Error('굽기 스킬 ' + skill.id + ': stages 형식이 올바르지 않습니다');
  }
  return { ...skill, aspects: [...aspects], stages: stages.map(stage => ({ ...stage })) };
}

function createRegistry() {
  const skills = new Map();
  const order = [];

  function registerSkill(skill) {
    const clean = assertSkill(skill);
    if (skills.has(clean.id)) throw new Error('굽기 스킬이 이미 등록돼 있습니다: ' + clean.id);
    skills.set(clean.id, clean);
    order.push(clean.id);
    return clean;
  }

  function getSkill(id) {
    return skills.get(String(id)) || null;
  }

  function listSkills() {
    return order.map(id => skills.get(id));
  }

  function resolveSkill({ template, skillId } = {}) {
    if (skillId) {
      const named = getSkill(skillId);
      if (!named) {
        throw new Error('굽기 스킬을 찾을 수 없습니다: ' + skillId + ' (사용 가능: ' + order.join(', ') + ')');
      }
      return named;
    }
    const wanted = template || DEFAULT_TEMPLATE;
    const hit = listSkills().find(skill => skill.templates.includes(wanted));
    if (!hit) {
      throw new Error('template에 맞는 굽기 스킬이 없습니다: ' + wanted +
        ' (사용 가능: ' + order.join(', ') + ')');
    }
    return hit;
  }

  return { registerSkill, getSkill, listSkills, resolveSkill };
}

const defaultRegistry = createRegistry();

module.exports = {
  DEFAULT_TEMPLATE,
  DEFAULT_STAGES,
  REQUIRED_FUNCTIONS,
  ID_PATTERN,
  assertSkill,
  createRegistry,
  defaultRegistry,
  registerSkill: skill => defaultRegistry.registerSkill(skill),
  getSkill: id => defaultRegistry.getSkill(id),
  listSkills: () => defaultRegistry.listSkills(),
  resolveSkill: options => defaultRegistry.resolveSkill(options),
};
