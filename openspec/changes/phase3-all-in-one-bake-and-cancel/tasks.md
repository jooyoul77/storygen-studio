# Tasks

> 1파일·1테스트 단위. 각 태스크는 허용 파일과 검증 명령을 가진다. 검증이 실패하면 다음 태스크로 넘어가지 않는다. 외부 ComfyUI·GPU·유료 API 실호출은 하지 않는다(mock ComfyUI HTTP 서버, mock Python 스크립트, 임시 data dir만 사용).

## 1. OpenSpec 설계

- [x] 1.1 `openspec/changes/phase3-all-in-one-bake-and-cancel/` 작성 — proposal/design/tasks + `bake-pipeline`, `job-cancel` 스펙. 검증: `npx -y @fission-ai/openspec validate phase3-all-in-one-bake-and-cancel --strict`.

## 2. 취소 기반

- [x] 2.1 `backend/src/services/cancellation.js` 추가 — `create/cancel/isCanceled/has/release/reset`, `AbortSignal`+`onCancel` 훅. 허용: 해당 파일. 검증: `cd backend && node --test test/cancel.test.js`.
- [x] 2.2 `backend/src/services/progress.js` 수정 — `finishJob`에 `status: 'canceled'` 지원(실행 중 단계만 canceled, 부분 % 유지). 허용: 해당 파일. 검증: `cd backend && node --test test/progress.test.js`.
- [x] 2.3 `backend/src/services/comfyControl.js` 추가 — `interruptComfy()`가 `/interrupt` → `/queue {clear:true}`를 3초 타임아웃으로 시도하고 실패를 삼킨다. 허용: 해당 파일. 검증: `cd backend && node --test test/cancel.test.js`.

## 3. 오토파일럿 취소

- [x] 3.1 `backend/src/services/comfyBatch.js` 수정 — `runBatch`가 `options.signal`을 확인해 다음 이미지/i2v 항목을 시작하지 않고 `canceled: true`로 반환. 허용: 해당 파일. 검증: `cd backend && node --test test/comfyBatch.test.js`.
- [x] 3.2 `backend/src/services/autopilot.js` 수정 — 실행별 취소 토큰 생성·해제, 취소 시 갤러리 저장 생략·`run.status='canceled'`·ComfyUI 정리 훅, 늦은 진행 이벤트 차단. 허용: 해당 파일. 검증: `cd backend && node --test test/autopilot.test.js`.
- [x] 3.3 `backend/src/controllers/progressController.js`, `backend/src/routes/progressRoutes.js` 수정 — `POST /api/progress/:id/cancel`(404/409/200 canceled, 멱등). 허용: 위 2파일. 검증: `cd backend && node --test test/cancel.test.js`.
- [x] 3.4 `backend/test/cancel.test.js` 추가 — 오토파일럿 취소(부분 진행·interrupt·queue clear·run canceled), 알 수 없는 작업 404, 미지원 작업 409, 끝난 작업 200 `canceled:false`. 허용: 해당 파일. 검증: `cd backend && node --test test/cancel.test.js`.

## 4. 원클릭 굽기

- [x] 4.1 `backend/src/services/bake.js` 추가 — `checkShortMaker`, `beginBake`(export→spawn→진행률→등록), 취소 시 서브프로세스 종료, 실패 처리, `getRun/isRunning/activeJobId/resetRuns`. 허용: 해당 파일. 검증: `cd backend && node --test test/bake.test.js`.
- [x] 4.2 `backend/src/controllers/projectController.js`, `backend/src/routes/projectRoutes.js` 수정 — `POST /api/projects/:id/bake`(404/400/409/202), `GET /api/projects/:id/bake`. 허용: 위 2파일. 검증: `cd backend && node --test test/bake.test.js`.
- [x] 4.3 `backend/test/bake.test.js` 추가 — mock `scripts/sian_to_video.py`로 전체 굽기(진행률·MP4 등록·/videos 재생), 굽기 취소, 렌더 실패, `SHORT_MAKER_DIR` 오류, 409. 허용: 해당 파일. 검증: `cd backend && node --test test/bake.test.js`.

## 5. 프론트엔드

- [x] 5.1 `frontend/src/api.js` 수정 — `bakeProjectApi`, `getBakeApi`, `cancelProgressApi`. 허용: 해당 파일. 검증: `cd frontend && npm run build`.
- [x] 5.2 `frontend/src/App.jsx`, `frontend/src/Workspace.jsx` 수정 — `중지` 버튼(실행 중), `완제품 굽기` 버튼, 완료·중지·오류 후 프로젝트/결과물 새로고침. 허용: 위 2파일. 검증: `cd frontend && npm run build`.

## 6. 설정·문서·전체 게이트

- [x] 6.1 `backend/.env.example` 갱신, `docs/PHASE3_REPORT.md` 작성 — `SHORT_MAKER_DIR`/`SIAN_PYTHON`/`BAKE_TIMEOUT_MS`, 중지·굽기 사용법, 집 PC `git pull` 안내. 허용: 위 2파일. 검증: `cd backend && node --test test/startScript.test.js`.
- [x] 6.2 게이트: `npx -y @fission-ai/openspec validate --all --strict`, `cd backend && npm test`, `cd frontend && npm run build`, `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`.
- [x] 6.3 `main` 커밋 후 `git push origin main`, 보고서 작성.
