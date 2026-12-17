# Proposal: phase3-all-in-one-bake-and-cancel

## Why

Phase 2에서 StoryGen은 `POST /api/projects/:id/autopilot`으로 이미지 전 컷과 Wan2.2 i2v를 돌리고, `POST /api/bridge/export-sian`으로 `sian_to_video.py` 입력 3종을 만든다. 하지만 ① 실행이 시작되면 멈출 방법이 없어 GPU를 계속 붙잡고 있고(주열님 직접 요청: "중지 버튼"), ② 최종 1080p 완제품은 사용자가 집 PC 터미널에서 `python scripts/sian_to_video.py ...`를 손으로 실행해야만 나온다.

Phase 3은 StoryGen 안에서 **실행 중 `중지`**와 **원클릭 `완제품 굽기`**를 끝낸다. 굽기는 ① sian 번들 내보내기 → ② `SHORT_MAKER_DIR/scripts/sian_to_video.py` 직접 실행(성우·자막·효과음·모션) → ③ 진행률 `%` → ④ 최종 MP4를 `data/videos/`와 프로젝트 `결과물` 탭에 자동 등록해 브라우저에서 바로 재생·다운로드까지 연결한다. 유료 API·유튜브 업로드·외부 공개는 없다.

## What Changes

- **실행 중 취소**: `POST /api/progress/:id/cancel`을 추가한다. 진행 중 작업(`autopilot`·`bake`)에 `AbortSignal`을 전달해 다음 컷/단계로 넘어가지 않고 즉시 멈추고(`status: 'canceled'`), ComfyUI에는 `/interrupt`와 `POST /queue {clear:true}`를 시도하며, 굽기 서브프로세스는 `SIGTERM`(win32는 `taskkill /T /F`)로 종료한다.
- **원클릭 완제품 굽기**: `POST /api/projects/:id/bake`가 저장된 프로젝트를 `sianExport`로 내보낸 뒤 `SHORT_MAKER_DIR/scripts/sian_to_video.py`를 `spawn`해 최종 MP4를 만들고, `progress.js`(`kind: 'bake'`, 단계 `export`/`render`/`register`)로 진행률을 노출한다. 완료 시 최종 MP4를 `data/videos/bake_<hash>.mp4`로 복사해 프로젝트 `videos`에 등록한다.
- **환경 오류 안내**: `SHORT_MAKER_DIR` 미설정·폴더 없음·`sian_to_video.py` 없음은 작업을 시작하기 전에 400과 명확한 한국어 메시지로 돌려준다.
- **프론트엔드**: 진행률 패널에 실행 중일 때 **`중지`** 버튼, 작업대에 **`완제품 굽기`** 버튼을 추가하고, 완료·중지·오류 후 프로젝트를 새로고침해 `결과물` 탭에 새 MP4가 보이게 한다.
- **테스트**: mock Python 스크립트와 mock ComfyUI HTTP 서버만 사용해 굽기 전체 흐름·결과물 등록·굽기 취소·오토파일럿 취소를 GPU 없이 검증한다.

## Capabilities

### New Capabilities

- `bake-pipeline`: `POST /api/projects/:id/bake` — sian 번들 내보내기 → `sian_to_video.py` 직접 실행 → `kind: 'bake'` 진행률 → 최종 MP4 `data/videos/`·프로젝트 `videos` 자동 등록.
- `job-cancel`: `POST /api/progress/:id/cancel` — 진행 중 `autopilot`/`bake` 작업의 즉시 중지, ComfyUI 큐 정리, 서브프로세스 종료, `canceled` 진행률 상태.

### Modified Capabilities

- `progress-tracker`: 취소된 작업을 `status: 'canceled'`로 표시하고 진행 중 작업 목록에서 제외한다.
- `autopilot-pipeline`: 컷 사이·단계 사이에서 취소 신호를 확인해 다음 컷으로 넘어가지 않고 멈춘다.

## Impact

- 백엔드: `src/services/{cancellation,comfyControl,bake}.js` 추가, `src/services/{progress,comfyBatch,autopilot}.js` 수정, `src/controllers/{progressController,projectController}.js`, `src/routes/{progressRoutes,projectRoutes}.js`
- 프론트엔드: `src/api.js`, `src/App.jsx`, `src/Workspace.jsx`
- 설정·문서: `backend/.env.example`(`BAKE_TIMEOUT_MS`/`SIAN_PYTHON`), `docs/PHASE3_REPORT.md`, OpenSpec change `phase3-all-in-one-bake-and-cancel`
- 테스트: `backend/test/{bake,cancel}.test.js` (mock Python·mock ComfyUI HTTP 서버, 임시 data dir; 실 GPU·유료 API·외부 공개 없음)
