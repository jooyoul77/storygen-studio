# Tasks

> 1파일·1테스트 단위. 각 태스크는 허용 파일과 검증 명령을 가진다. 검증이 실패하면 다음 태스크로 넘어가지 않는다. 외부 Remotion 렌더·GPU·유료 API 실호출은 하지 않는다(mock 렌더러·mock `remotion` 실행 파일·임시 data dir만 사용).

## 1. OpenSpec 설계

- [x] 1.1 `openspec/changes/phase4-remotion-unified-bake/` 작성 — proposal/design(스킬 확장 규약 포함)/tasks + `bake-skills`, `news-overlay` 스펙. 검증: `npx -y @fission-ai/openspec validate phase4-remotion-unified-bake --strict`.

## 2. 브리지 확장 (하위 호환)

- [x] 2.1 `docs/specs/shots_bridge_v1.schema.json` 수정 — `project.template`, `project.news`, `shots[].news`(+`stats`/`chart` 정의). 허용: 해당 파일. 검증: `python3 scripts/sg_bridge.py validate fixtures/rabbit_bathroom_7.json`.
- [x] 2.2 `backend/src/services/bridgeContract.js` 수정 — `cleanNews`·`cleanTemplate`, 검증 규칙(카툰+news 금지, 뉴스인데 news 없음 금지, 상한), `bridgeToProject`/`projectToBridge` 양방향 보존. 허용: 해당 파일. 검증: `cd backend && node --test test/bridgeContract.test.js`.
- [x] 2.3 `scripts/sg_bridge.py` 수정 — JS와 같은 `_clean_news`/`_clean_template`·검증·왕복. 허용: 해당 파일. 검증: `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`.
- [x] 2.4 `fixtures/nasdaq_20261218.bridge.json` 수정 — `template: "news"` + 프로젝트/컷 `news` 블록(숫자 카드·VIX 라인 차트·실사 컷·CTA). 허용: 해당 파일. 검증: `python3 scripts/sg_bridge.py validate fixtures/nasdaq_20261218.bridge.json`.
- [x] 2.5 `backend/test/bridgeContract.test.js`, `backend/test/sgBridge.test.js` 보강 — news 왕복·규칙 위반(카툰+news, stats 5개, series 1점)·JS/Python 출력 일치·nasdaq 픽스처 검증. 허용: 위 2파일. 검증: `cd backend && node --test test/bridgeContract.test.js test/sgBridge.test.js`.

## 3. 굽기 스킬 레지스트리

- [x] 3.1 `backend/src/services/bakeSkills/registry.js` 추가 — `createRegistry/registerSkill/getSkill/listSkills/resolveSkill`, 계약 검증·중복·미지 template 오류. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.2 `backend/src/services/bakeReport.js` 추가 — `read`, `failedGates`, `decideSianRegistration`(파일·오디오·포맷 필수, `G2_duration` 경고 등록). 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.3 `backend/src/services/bakeSkills/cartoon.js` 추가 — sian 어댑터(`check`·`prepare`·`command`·`collect`), `--json-out` 고정. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.4 `backend/src/services/bakeSkills/newsProps.js` 추가 — 브리지 → `storygen_news_props_v1`(레이아웃·숫자 카드·차트·실사 컷·자산 staging·경고). 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.5 `backend/src/services/bakeSkills/news.js` 추가 — Remotion 뉴스 어댑터(`check`·`prepare`·`command`·`collect`, `NEWS_COMPOSITION`/`REMOTION_BIN`/`NEWS_CONCURRENCY`). 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.6 `backend/src/services/bakeSkills/index.js` 추가 — 기본 등록(`cartoon`·`news`)과 확장 등록 진입점. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 3.7 `backend/src/services/sianExport.js` 수정 — `manifest.files.report`·`--json-out`, 자산 리졸버 export(뉴스 props 재사용). 허용: 해당 파일. 검증: `cd backend && node --test test/bake.test.js`.

## 4. 굽기 오케스트레이션

- [x] 4.1 `backend/src/services/bake.js` 수정 — 레지스트리 기반 실행, 스킬 stages, `collect` 결과 등록·경고, `videos.skill` 기록, 기존 취소·타임아웃 유지. 허용: 해당 파일. 검증: `cd backend && node --test test/bake.test.js test/cancel.test.js`.
- [x] 4.2 `backend/src/controllers/projectController.js`, `backend/src/routes/projectRoutes.js` 수정 — bake body `template`/`skill`, `GET /api/bake/skills`. 허용: 위 2파일. 검증: `cd backend && node --test test/bake.test.js`.
- [x] 4.3 `backend/src/services/galleryStore.js` 수정 — `template`·`news` 컬럼(멱등)과 읽기/쓰기. 허용: 해당 파일. 검증: `cd backend && node --test test/db.test.js test/bake.test.js`.

## 5. 프론트엔드

- [x] 5.1 `frontend/src/api.js` 수정 — `listBakeSkillsApi`, `bakeProjectApi(id, {template})`. 허용: 해당 파일. 검증: `cd frontend && npm run build`.
- [x] 5.2 `frontend/src/App.jsx` 수정 — `template` 상태·`open`/`persist` 보존·굽기 시 전달·뉴스 결과물 제목. 허용: 해당 파일. 검증: `cd frontend && npm run build`.
- [x] 5.3 `frontend/src/Workspace.jsx` 수정 — 렌더러 선택(카툰/뉴스)과 현재 렌더러 표시. 허용: 해당 파일. 검증: `cd frontend && npm run build`.

## 6. 테스트·문서·게이트

- [x] 6.1 `backend/test/bakeSkills.test.js` 추가 — 레지스트리 계약·미지 template·관대한 등록 결정(exit 3 + 정상 MP4)·뉴스 props(7컷·숫자 카드·차트·실사 컷)·mock `remotion` 렌더 명령·`GET /api/bake/skills`·확장 스킬 등록. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 6.2 `backend/test/bake.test.js` 보강 — mock sian이 exit 3 + 정상 MP4 + `G2_duration` 실패 report를 남길 때 등록·경고, 오디오/포맷 실패는 미등록. 허용: 해당 파일. 검증: `cd backend && node --test test/bake.test.js`.
- [x] 6.3 `docs/specs/news_props_v1.schema.json`, `docs/specs/news_composition_contract.md` 추가 — props 스키마·`StoryGenNews` 계약. 허용: 위 2파일. 검증: `python3 -c "import json;json.load(open('docs/specs/news_props_v1.schema.json'))"`.
- [x] 6.4 `docs/PHASE4_REPORT.md` 작성, `README.md`(또는 `backend/.env.example`) 갱신 — 뉴스/스킬 사용법·환경 변수. 허용: 위 2파일. 검증: `cd backend && node --test test/startScript.test.js`.
- [x] 6.5 게이트: `npx -y @fission-ai/openspec validate --all --strict`, `cd backend && npm test`, `cd frontend && npm run build`, `python3 scripts/sg_bridge.py roundtrip fixtures/nasdaq_20261218.bridge.json`.
- [x] 6.6 `main` 커밋 후 `git push origin main`, 보고서 작성.
