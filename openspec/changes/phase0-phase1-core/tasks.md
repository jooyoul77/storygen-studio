# Tasks

> 1파일·1테스트 단위, 100~200줄 상한. 각 태스크는 허용 파일과 검증 명령을 가진다. 검증이 실패하면 다음 태스크로 넘어가지 않는다. 무료 모델 체인·ComfyUI·GPU·유료 API 실호출은 테스트에서 하지 않는다(mock만 사용).

## 1. 화면 비율·가변 길이

- [ ] 1.1 `backend/src/services/aspect.js` 추가 — `ASPECTS`(9:16 1080×1920, 16:9 1920×1080), `DEFAULT_ASPECT`, `normalizeAspect`, `dimensionsFor`, `aspectRatioCss`. 허용: 해당 파일. 검증: `cd backend && node --test test/aspect.test.js`.

- [ ] 1.2 `backend/test/aspect.test.js` 추가 — 기본 9:16, 16:9 치수, 잘못된 비율 오류. 허용: 해당 파일. 검증: `cd backend && node --test test/aspect.test.js`.

- [ ] 1.3 `backend/src/services/shotSchema.js` 수정 — duration enum 제거, `isValidDuration(v)`(1~15, 0.5스텝), `validateShots` 적용, `transitionSchema.duration` 숫자화. 허용: 해당 파일. 검증: `cd backend && node --test test/director.test.js`.

- [ ] 1.4 `backend/src/services/director.js` 수정 — `directSchema.duration` number 1~15(0.5), `adaptDraft` 범위 검사, `pace()` 0.5초 스텝 분배, instructions 문구 갱신. 허용: 해당 파일. 검증: `cd backend && node --test test/director.test.js`.

- [ ] 1.5 `backend/test/director.test.js` 갱신 — 가변 duration(3.5 허용, 0.5/16/3.3 거부), 7컷 목표 35초 0.5스텝 분배, 기존 순서·화자·장면 규칙 유지 확인(4/6/8 고정 기대 제거). 허용: 해당 파일. 검증: `cd backend && node --test test/director.test.js`.

- [ ] 1.6 `backend/src/controllers/storyboardController.js` 수정 — targetDuration 범위·0.5스텝 검사로 교체, `aspect` 수용·config에 aspect 정보 노출, 체인 실패 시 manual 폴백 연결. 허용: 해당 파일. 검증: `cd backend && npm test`.

- [ ] 1.7 `backend/src/services/videoService.js` 수정 — duration 범위 검사, local 모드(provider local이면 모든 mode 로컬 렌더), aspect 전달, render 진행률 연동. 허용: 해당 파일. 검증: `cd backend && node --test test/workflow.test.js`.

## 2. SQLite 단일화 (+WAL)

- [ ] 2.1 `backend/src/services/db.js` 추가 — 단일 `better-sqlite3` 연결, `PRAGMA journal_mode=WAL`, `busy_timeout=5000`, `dbPath`/`db` export. 허용: 해당 파일. 검증: `cd backend && node --test test/db.test.js`.

- [ ] 2.2 `backend/src/services/galleryStore.js`, `clipStore.js`, `videoLogStore.js`, `storyboardLogStore.js` 수정 — 각자 `new Database` 제거 후 `require('./db').db` 사용(4파일 일괄, 기계적 치환). 허용: 위 4파일. 검증: `cd backend && node --test test/db.test.js`.

- [ ] 2.3 `backend/test/db.test.js` 추가 — 4개 저장소가 같은 `db` 인스턴스 사용, `journal_mode=wal`, `busy_timeout>=5000`, CRUD 스모크. 허용: 해당 파일. 검증: `cd backend && node --test test/db.test.js`.

## 3. 로컬 렌더(9:16/16:9, kenburns)와 0원 기본값

- [ ] 3.1 `backend/src/services/media.js` 수정 — `hold(assetId, seconds, output, {aspect, motion, fps})` cover 크롭·30fps·kenburns zoompan, concat `list.txt` 경로 `/` 정규화. 허용: 해당 파일. 검증: `cd backend && node --test test/media.test.js`.

- [ ] 3.2 `backend/test/media.test.js` 추가 — 9:16 hold 3초 probe(1080×1920, 3±0.35s), 16:9 hold probe(1920×1080), kenburns push_in 렌더, stitch 경로 정규화. 허용: 해당 파일. 검증: `cd backend && node --test test/media.test.js`.

- [ ] 3.3 `backend/src/services/models.js` 수정 — MiniMax 자동 전환 제거, 기본 image `comfyui`(워크플로 없으면 unavailable), video `local`(supported true), text 기본 `manual`. 허용: 해당 파일. 검증: `cd backend && node --test test/models.test.js`.

- [ ] 3.4 `backend/src/services/imageGenService.js`, `backend/src/services/comfyImage.js` 수정 — 16:9 하드코딩 제거, aspect 전달, `{{aspect}}`/`{{width}}`/`{{height}}` 슬롯, `COMFYUI_TIMEOUT_MS`, poll 진행 콜백. 허용: 위 2파일. 검증: `cd backend && node --test test/comfyImage.test.js`.

- [ ] 3.5 `frontend/src/project.js`, `frontend/src/api.js`, `frontend/src/App.jsx`, `frontend/src/Start.jsx`, `frontend/src/Studio.jsx`, `frontend/src/Workspace.jsx`, `frontend/src/Player.jsx` 수정 — aspect 선택 UI/저장, duration 칩+숫자 입력(1~15, 0.5), 진행률 바·단계/컷 상태 표시, core 라벨 한국어. 허용: 위 파일. 검증: `cd frontend && npm run build`.

## 4. 무료 텍스트 체인 + manual 폴백

- [ ] 4.1 `scripts/free_llm_chain.py` 추가 — stdin JSON → Groq→NVIDIA→K-EXAONE 순차 호출, 키 없는 제공자 skip, `response_format` 거부 시 1회 제거 재시도, `extract_json`(코드펜스/think/prose → 균형 JSON), stdout JSON만·로그 stderr, `--self-test`. 허용: 해당 파일. 검증: `python3 scripts/free_llm_chain.py --self-test`.

- [ ] 4.2 `backend/src/services/freeTextService.js` 추가 — Python subprocess 실행(타임아웃, `FREE_LLM_PYTHON`/`FREE_LLM_SCRIPT`), stdout JSON 파싱, stderr 로그, 결과 메타 반환, 테스트용 주입 가능한 runner. 허용: 해당 파일. 검증: `cd backend && node --test test/freeTextChain.test.js`.

- [ ] 4.3 `backend/src/services/llmService.js` 수정 — `LLM_PROVIDER=free_chain` 분기(freeTextService 호출·검증), 키 없음/체인 실패 시 manual 폴백 신호, 무료 체인 결과 메타 기록. 허용: 해당 파일. 검증: `cd backend && node --test test/freeTextChain.test.js`.

- [ ] 4.4 `backend/test/freeTextChain.test.js` 추가 — mock runner 성공/비JSON/타임아웃, Python `--self-test`(extract_json·response_format 재시도), manual 폴백(라인 일치 시 성공·불일치 시 502), manual 요청은 subprocess 미호출. 허용: 해당 파일. 검증: `cd backend && node --test test/freeTextChain.test.js`.

## 5. ComfyUI 12GB 순차 배치

- [ ] 5.1 `backend/src/services/comfyBatch.js` 추가 — `planBatch(shots,{maxI2v})`(images 전부 → i2v 전부), `runBatch(plan, handlers, {onProgress})` 동시성 1 순차 실행, i2v 실패 `fallback:'zoompan'`, 이미지 실패 컷 i2v 제외, 진행률 콜백. 허용: 해당 파일. 검증: `cd backend && node --test test/comfyBatch.test.js`.

- [ ] 5.2 `backend/test/comfyBatch.test.js` 추가 — 7컷 순서(이미지 완료 후 i2v 시작), peak 동시성 1, maxI2v 상한, i2v 실패 폴백·계속 진행, 이미지 실패 제외, 진행률 콜백. 허용: 해당 파일. 검증: `cd backend && node --test test/comfyBatch.test.js`.

## 6. 진행률 표시

- [ ] 6.1 `backend/src/services/progress.js` 추가 — job 생성·stage/shot 갱신·완료·조회, 가중 퍼센트 계산, 최근 job 보관. 허용: 해당 파일. 검증: `cd backend && node --test test/progress.test.js`.

- [ ] 6.2 `backend/src/controllers/progressController.js`, `backend/src/routes/progressRoutes.js` 추가 및 `backend/src/app.js` 수정 — `GET /api/progress/:id`, `GET /api/progress?active=1` 등록. 허용: 위 3파일. 검증: `cd backend && node --test test/progress.test.js`.

- [ ] 6.3 `backend/src/services/sianProgress.js` 추가 — `[sian]` 로그 줄 파서(`컷 N개`, `모션 클립 x/y개`, `자막`, `무음 영상`, `오디오 믹스`, `완료`)와 `runSianRender` 스폰 래퍼. 허용: 해당 파일. 검증: `cd backend && node --test test/progress.test.js`.

- [ ] 6.4 `backend/test/progress.test.js` 추가 — 가중 퍼센트, 완료 100%, API 200/404, render 진행 연동(7컷 컷별 완료), sian 파서 케이스. 허용: 해당 파일. 검증: `cd backend && node --test test/progress.test.js`.

- [ ] 6.5 `frontend/src/Workspace.jsx`, `frontend/src/App.jsx`, `frontend/src/api.js` 수정 — 진행률 바·%·단계·컷별 상태 표시, `getProgressApi` 폴링. 허용: 위 3파일. 검증: `cd frontend && npm run build`.

## 7. Windows 시작 스크립트·0원 .env

- [ ] 7.1 `start_studio.ps1`, `start_studio.bat` 추가 — Node≥22·ffmpeg 확인, `npm ci`(없을 때), backend 3005/frontend 5180 기동, 헬스 대기, 브라우저 오픈, 실패 시 로그 tail, non-zero exit. 허용: 위 2파일. 검증: `cd backend && node --test test/startScript.test.js`.

- [ ] 7.2 `backend/.env.example` 갱신 — 0원 기본값(LLM_PROVIDER=free_chain, IMAGE_PROVIDER=comfyui, VIDEO_PROVIDER=local, TTS_PROVIDER=off, 유료 키 빈 값, VITE_API_BASE_URL=127.0.0.1). 허용: 해당 파일. 검증: `cd backend && node --test test/startScript.test.js`.

- [ ] 7.3 `backend/test/startScript.test.js` 추가 — ps1/bat 핵심 내용(Node 22 검사·3005·5180·127.0.0.1·FFMPEG_PATH·로그 tail), .env.example 0원 값 검증. 허용: 해당 파일. 검증: `cd backend && node --test test/startScript.test.js`.

## 8. 전체 게이트

- [ ] 8.1 `cd backend && npm test` 통과(기존 유료 전용 테스트는 fork 계약에 맞게 정리).
- [ ] 8.2 `cd frontend && npm run build` 통과.
- [ ] 8.3 `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json` diff 0.
- [ ] 8.4 `openspec validate add-bridge-contract --strict` 및 `openspec validate phase0-phase1-core --strict` 통과.
