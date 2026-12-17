// 프로젝트 화면 비율 프리셋. 9:16(쇼츠 세로)와 16:9(롱폼 가로)를 지원한다.
const ASPECTS = Object.freeze({
  '9:16': Object.freeze({ width: 1080, height: 1920, label: '쇼츠 세로', css: '9 / 16' }),
  '16:9': Object.freeze({ width: 1920, height: 1080, label: '롱폼 가로', css: '16 / 9' }),
});
const DEFAULT_ASPECT = '9:16';

function isValidAspect(value) {
  return typeof value === 'string' && Object.hasOwn(ASPECTS, value);
}

function normalizeAspect(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_ASPECT;
  if (!isValidAspect(value)) throw new Error('지원하지 않는 화면 비율입니다: ' + String(value));
  return value;
}

function dimensionsFor(aspect) {
  const resolved = normalizeAspect(aspect);
  return { width: ASPECTS[resolved].width, height: ASPECTS[resolved].height };
}

function aspectCss(aspect) {
  return ASPECTS[normalizeAspect(aspect)].css;
}

module.exports = { ASPECTS, DEFAULT_ASPECT, isValidAspect, normalizeAspect, dimensionsFor, aspectCss };
