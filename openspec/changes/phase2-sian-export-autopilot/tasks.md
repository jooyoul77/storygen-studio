# Tasks

> 1파일·1테스트 단위, 100~200줄 상한을 원칙으로 한다. 각 태스크는 허용 파일과 검증 명령을 가진다. 검증이 실패하면 다음 태스크로 넘어가지 않는다. 외부 ComfyUI·GPU·유료 API 실호출은 하지 않는다(mock ComfyUI HTTP 서버와 임시 data dir만 사용).

## 1. OpenSpec 설계

- [x] 1.1 `openspec/changes/phase2-sian-export-autopilot/` 작성 — proposal/design/tasks + `sian-export`, `autopilot-pipeline`, `shortmaker-integration` 스펙. 검증: `openspec validate phase2-sian-export-autopilot --strict`.

## 2. sian 내보내기 (`sianExport.js`)

- [x] 2.1 `backend/src/services/sianExport.js` 추가 — project/bridge → `shots.json`/`text-overlays.json`/`visuals.json`/`export-manifest.json`, 에셋 경로 해석(assetPaths → data assets → studio_kit SHA-256 인덱스), 실행 명령 생성, 파일 쓰기. 허용: 해당 파일. 검증: `cd backend && node --test test/sianExport.test.js`.
- [x] 2.2 `backend/test/sianExport.test.js` 추가 — fixture 7컷 변환, 자막 타이밍, split/카메라 매핑, studio_kit 해시 경로, 미해결 자산 기록, `sian_to_video.py --dry-run` 통과, CLI(`backend/scripts/exportSian.js`) 실행. 허용: 해당 파일. 검증: `cd backend && node --test test/sianExport.test.js`.
- [x] 2.3 `backend/scripts/exportSian.js` 추가 — 브리지/프로젝트 파일 입력, `--out`/`--kit`/`--short-maker`/`--asset` 옵션, manifest JSON 출력. 허용: 해당 파일. 검증: `cd backend && node --test test/sianExport.test.js`.
- [x] 2.4 `backend/src/controllers/bridgeController.js`, `backend/src/routes/bridgeRoutes.js` 수정 — `POST /api/bridge/export-sian` (`project`/`bridge`/`projectId`, `outDir` export root 제한, `assetPaths`, `write:false`) 추가. 허용: 위 2파일. 검증: `cd backend && node --test test/sianExport.test.js`.

## 3. ComfyUI i2v 클라이언트

- [ ] 3.1 `backend/src/services/comfyI2v.js` 추가 — `COMFYUI_I2V_WORKFLOW` 템플릿 치환(`{{prompt}}`/`{{negative}}`/`{{image1}}`/`{{seed}}`/`{{width}}`/`{{height}}`/`{{length}}`/`{{fps}}`), `/upload/image`→`/prompt`→`/history` 폴링→`/view`→`i2v_<hash>.mp4` 저장, 진행 콜백. 허용: 해당 파일. 검증: `cd backend && node --test test/comfyI2v.test.js`.
- [ ] 3.2 `backend/workflows/wan2_2_i2v.example.json` 추가 — Wan2.2 TI2V 5B 예시 워크플로 템플릿. 허용: 해당 파일. 검증: `node -e "JSON.parse(require('fs').readFileSync('backend/workflows/wan2_2_i2v.example.json','utf8'))"`.
- [ ] 3.3 `backend/test/comfyI2v.test.js` 추가 — mock ComfyUI 서버로 업로드/제출/폴링/다운로드/저장 검증, 워크플로 미설정 오류, 서버 오류 처리. 허용: 해당 파일. 검증: `cd backend && node --test test/comfyI2v.test.js`.

## 4. Autopilot 파이프라인

- [ ] 4.1 `backend/src/services/galleryStore.js` 수정 — `getStory(id)` 추가·export. 허용: 해당 파일. 검증: `cd backend && node --test test/autopilot.test.js`.
- [ ] 4.2 `backend/src/services/autopilot.js` 추가 — `beginAutopilot(story, options, deps)`/`getRun`/`isRunning`, `comfyBatch.planBatch/runBatch` 순차 실행, 이미지 핸들러(잠긴 컷 유지·참조 워크플로 폴백), i2v 핸들러(실패→zoompan), 진행률 stage `images`/`i2v`/`save`, 준비 완료 상태 갤러리 저장. 허용: 해당 파일. 검증: `cd backend && node --test test/autopilot.test.js`.
- [ ] 4.3 `backend/src/controllers/projectController.js`, `backend/src/routes/projectRoutes.js` 추가 및 `backend/src/app.js` 수정 — `GET /api/projects/:id`, `POST/GET /api/projects/:id/autopilot` 등록. 허용: 위 3파일. 검증: `cd backend && node --test test/autopilot.test.js`.
- [ ] 4.4 `backend/test/autopilot.test.js` 추가 — mock ComfyUI HTTP 서버 + `fixtures/rabbit_bathroom_7.json`(i2v 2컷 설정) 전체 오토파일럿 통합 테스트(202→진행률 폴링→done→저장 확인), i2v 폴백, 이미지 실패 처리, 404/409. 허용: 해당 파일. 검증: `cd backend && node --test test/autopilot.test.js`.

## 5. 집 PC short-maker 연동 CLI

- [ ] 5.1 `scripts/run_autopilot.py` 추가 — 브리지 검증 → import → gallery 저장 → autopilot 트리거 → 진행률 폴링 → `--export-sian`, `--kit` 해시 자산 업로드, `--self-test`. 허용: 해당 파일. 검증: `python3 scripts/run_autopilot.py --self-test`.
- [ ] 5.2 `backend/test/runAutopilotCli.test.js` 추가 — `--self-test`, 잘못된 브리지 종료코드 2, 로컬 app + mock ComfyUI로 fixture CLI end-to-end(`--export-sian` 포함). 허용: 해당 파일. 검증: `cd backend && node --test test/runAutopilotCli.test.js`.

## 6. 프론트엔드

- [ ] 6.1 `frontend/src/api.js` 수정 — `exportSianApi`, `startAutopilotApi`, `getProjectApi`, `getAutopilotApi` 추가. 허용: 해당 파일. 검증: `cd frontend && npm run build`.
- [ ] 6.2 `frontend/src/App.jsx`, `frontend/src/Workspace.jsx` 수정 — "완제품 영상 내보내기" 버튼·결과 모달(폴더/파일/명령 복사/미해결 경고), "자동 실행" 버튼·진행률 폴링·완료 후 프로젝트 새로고침. 허용: 위 2파일. 검증: `cd frontend && npm run build`.

## 7. 설정·문서·전체 게이트

- [ ] 7.1 `backend/.env.example` 갱신 및 `docs/PHASE2_REPORT.md` 작성 — `SHORT_MAKER_DIR`/`SIAN_EXPORT_DIR`/`COMFYUI_I2V_*` 안내, 집 PC `git pull` 후 사용법(`run_autopilot.py`, UI 버튼, export-sian 명령). 허용: 위 2파일. 검증: `cd backend && node --test test/startScript.test.js`.
- [ ] 7.2 게이트: `openspec validate --all --strict`, `cd backend && npm test`, `cd frontend && npm run build`, `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json`, `python3 scripts/run_autopilot.py --self-test`.
- [ ] 7.3 `main` 커밋 후 `git push origin main`, 보고서 작성.
