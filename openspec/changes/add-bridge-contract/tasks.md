# Tasks

> 모든 태스크는 1파일 + 1테스트 단위, 100~200줄 상한을 원칙으로 한다. 각 태스크의 완료 조건은 나열된 검증 명령이 통과하는 것이다. 실패한 태스크가 있으면 다음 태스크로 넘어가지 않는다.

## 1. Bridge 계약 파일

- [x] 1.1 `docs/specs/shots_bridge_v1.schema.json` 작성 — 9:16/16:9 프리셋, duration 1~15(0.5), motion/visual/subtitle/sfx/references 정의. 허용 파일: `docs/specs/shots_bridge_v1.schema.json`. 완료 조건: `python3 -c "import json;json.load(open('docs/specs/shots_bridge_v1.schema.json'))"` 및 fixture에 대한 jsonschema 검증 통과(`python3 scripts/sg_bridge.py validate fixtures/rabbit_bathroom_7.json`). 검증: `openspec validate add-bridge-contract --strict`.

- [x] 1.2 `fixtures/rabbit_bathroom_7.json` 작성 — 7컷(3/4/5/4/6/6/7=35.0초), 9:16·1080×1920·30fps, 컷4 제품 still, 컷5 split(전/후), 컷7 CTA. 허용 파일: `fixtures/rabbit_bathroom_7.json`. 완료 조건: 스키마 검증 통과, duration 합 35.0. 검증: `python3 scripts/sg_bridge.py validate fixtures/rabbit_bathroom_7.json`.

## 2. Python 브리지 왕복

- [x] 2.1 `scripts/sg_bridge.py` 작성 — `validate`/`to-project`/`to-bridge`/`roundtrip` 서브커맨드, 9:16·16:9 프리셋, 소수 1자리 정규화, 확장 필드 보존. 허용 파일: `scripts/sg_bridge.py`. 완료 조건: `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`이 `diff 0` 출력·종료코드 0. 검증: `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`.

- [x] 2.2 `backend/test/sgBridge.test.js` 추가 — `sg_bridge.py` 왕복 diff 0, 16:9 프로젝트 왕복, 잘못된 duration/치수 거부를 Node 테스트로 고정. 허용 파일: `backend/test/sgBridge.test.js`. 완료 조건: `cd backend && node --test test/sgBridge.test.js` 통과. 검증: `cd backend && node --test test/sgBridge.test.js`.

## 3. 프로젝트 새니타이저 확장 필드 보존

- [x] 3.1 `frontend/src/project.js` 수정 — `cleanShot`이 duration 1~15(0.5), `motion` 객체/문자열, `subtitle`, `sfx`, `visual`, `still`, references `slot`/`id`를 보존하고 프로젝트 `aspect`·`fps`·`slug`·`brand`·`style_lock`·`character_lock`을 정규화하도록 변경. 허용 파일: `frontend/src/project.js`. 금지: `api.js` 외 다른 파일 동시 수정. 완료 조건: `backend/test/projectCleanShot.test.js` 통과. 검증: `cd backend && node --test test/projectCleanShot.test.js`.

- [x] 3.2 `backend/test/projectCleanShot.test.js` 추가 — 확장 필드 보존, duration 거부(3.3/16), 참조 4장 초과 거부, 알 수 없는 키 제거, 7컷 fixture cleanShot 왕복 확인. 허용 파일: `backend/test/projectCleanShot.test.js`. 완료 조건: 통과. 검증: `cd backend && node --test test/projectCleanShot.test.js`.

## 4. 백엔드 브리지 계약·API

- [x] 4.1 `backend/src/services/bridgeContract.js` 추가 — JS 측 계약 검증(`validateBridge`)과 `projectToBridge`/`bridgeToProject` 순수 변환, `ASPECTS` 프리셋 export. 허용 파일: `backend/src/services/bridgeContract.js`. 완료 조건: `backend/test/bridgeContract.test.js` 통과. 검증: `cd backend && node --test test/bridgeContract.test.js`.

- [x] 4.2 `backend/test/bridgeContract.test.js` 추가 — 7컷 fixture→project→bridge deepEqual, 16:9 왕복, duration 합 불일치·치수 불일치·mode 비-hold 거부. 허용 파일: `backend/test/bridgeContract.test.js`. 완료 조건: 통과. 검증: `cd backend && node --test test/bridgeContract.test.js`.

- [x] 4.3 `backend/src/controllers/bridgeController.js` + `backend/src/routes/bridgeRoutes.js` 추가 — `/api/bridge/import`, `/api/bridge/export`, `/api/bridge/asset/import`. 허용 파일: 위 2파일. 완료 조건: `backend/test/bridgeRoutes.test.js` 통과. 검증: `cd backend && node --test test/bridgeRoutes.test.js`.

- [x] 4.4 `backend/src/app.js` 수정 — `/api/bridge` 라우터 등록. 허용 파일: `backend/src/app.js`. 완료 조건: 라우트 테스트 통과. 검증: `cd backend && node --test test/bridgeRoutes.test.js`.

- [x] 4.5 `backend/test/bridgeRoutes.test.js` 추가 — fixture import 200/7컷/aspect 보존, export가 fixture와 deepEqual, 잘못된 계약 400, asset import 중복 제거. 허용 파일: `backend/test/bridgeRoutes.test.js`. 완료 조건: 통과. 검증: `cd backend && node --test test/bridgeRoutes.test.js`.

## 5. 게이트

- [x] 5.1 전체 게이트 — `cd backend && npm test`, `cd frontend && npm run build`, `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`, `openspec validate add-bridge-contract --strict` 모두 통과.
