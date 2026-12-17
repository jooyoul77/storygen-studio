# Proposal: phase2-sian-export-autopilot

## Why

Phase 1에서 StoryGen 포크는 7컷 브리지 계약(`shots.bridge.json`)과 로컬 미리보기(9:16/16:9, 가변 길이, `hold`/켄번즈), ComfyUI 순차 배치 계획, 진행률 API를 갖췄다. 하지만 최종 완성본을 만드는 집 PC의 `short-maker/scripts/sian_to_video.py`로 넘어가는 입력(`shots.json`·`text-overlays.json`·`visuals.json`)을 아직 만들지 못하고, 이미지→Wan2.2 i2v를 한 번에 돌리는 오토파일럿도 없다.

주열님의 지시("사용법은 차차 배우기로 하고, 네가 자동으로 돌아가게 해줘봐 클로한테 시켜서")에 따라, Phase 2는 "버튼 한 번(또는 CLI 한 줄)"으로 ① ComfyUI 이미지 전 컷 → ② Wan2.2 i2v 설정 컷 → ③ 실시간 진행률 → ④ 준비 완료 저장 → ⑤ `sian_to_video.py`가 바로 소비하는 3종 파일 내보내기까지 연결한다. 유료 API·유튜브 업로드·외부 공개는 없다.

## What Changes

- **`/api/bridge/export-sian` + CLI 내보내기**: StoryGen 프로젝트(또는 `shots.bridge.json`)를 `sian_to_video.py` 입력 3종(`shots.json`, `text-overlays.json`, `visuals.json`)과 `export-manifest.json`(에셋 경로 매핑 + 실행 명령)으로 변환한다.
  - 자산 경로는 ① 요청의 `assetPaths` ② StoryGen 데이터 폴더의 업로드/생성 자산 ③ `studio_kit` SHA-256 해시 인덱스 순으로 해석한다.
  - `visual.kind`(`still`/`split`/`clip`), `subtitle`(타이밍·강조·크기·색), `motion`(카메라 프리셋)을 sian 형식으로 매핑한다.
  - 프론트 헤더에 **"완제품 영상 내보내기"** 버튼을 추가해 결과 폴더·미리보기 명령·미해결 자산을 모달로 보여준다.
- **원클릭 Autopilot 파이프라인**: `POST /api/projects/:id/autopilot`이 저장된 프로젝트를 불러와 ① 모든 컷 이미지(ComfyUI, 동시성 1, 잠긴 컷 유지) → ② `motion.kind='i2v'` 컷만 Wan2.2 i2v(순차, `maxI2v` 상한) → ③ `progress.js` 진행률(단계 `images`/`i2v`/`save`, 컷별 상태) → ④ 갤러리에 준비 완료 상태(`assetId`/`imageUrl`/`i2vClip`/`autopilot`) 저장. i2v 실패는 `zoompan` 폴백으로 표시하고 계속한다.
- **ComfyUI i2v 클라이언트**: `comfyI2v.js`가 `COMFYUI_I2V_WORKFLOW` 템플릿(`{{prompt}}`, `{{image1}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{length}}`, `{{fps}}`)으로 Wan2.2 i2v를 실행하고 결과 mp4를 `data/videos/i2v_<hash>.mp4`로 저장한다. 예시 템플릿 `backend/workflows/wan2_2_i2v.example.json`을 함께 둔다.
- **집 PC `short-maker` 연동 CLI**: `scripts/run_autopilot.py`가 `shots.bridge.json`을 로컬 StoryGen(`http://127.0.0.1:3005`)에 import → 갤러리 저장 → autopilot 트리거 → 진행률 폴링 → 선택적 export-sian까지 수행한다. `--kit`으로 `studio_kit` 자산을 해시로 찾아 업로드할 수 있고, `--self-test`를 제공한다.
- **프로젝트 조회 API**: `GET /api/projects/:id`(저장된 프로젝트)와 `GET /api/projects/:id/autopilot`(최근 실행 요약)을 추가한다.

## Capabilities

### New Capabilities

- `sian-export`: StoryGen 프로젝트/브리지 → `sian_to_video.py` 입력 3종 + 에셋 경로 매핑 + 실행 명령(API·CLI·프론트 버튼).
- `autopilot-pipeline`: `POST /api/projects/:id/autopilot` 이미지→i2v 순차 파이프라인, 진행률 연동, 준비 완료 저장, mock ComfyUI 통합 테스트.
- `shortmaker-integration`: `scripts/run_autopilot.py` 경량 CLI와 프로젝트 조회 API, 집 PC 사용 안내.

### Modified Capabilities

- `progress-tracker`: autopilot 작업(`kind: 'autopilot'`)도 같은 진행률 API로 노출한다.
- `bridge-contract`: export-sian이 브리지 계약을 입력으로 받아 sian 형식으로 변환한다.

## Impact

- 백엔드: `src/services/{sianExport,comfyI2v,autopilot}.js`, `src/services/galleryStore.js`(`getStory`), `src/controllers/{bridgeController,projectController}.js`, `src/routes/{bridgeRoutes,projectRoutes}.js`, `src/app.js`, `scripts/exportSian.js`, `workflows/wan2_2_i2v.example.json`
- 프론트엔드: `src/api.js`, `src/App.jsx`, `src/Workspace.jsx`
- 스크립트: `scripts/run_autopilot.py`
- 문서·설정: `backend/.env.example`, `docs/PHASE2_REPORT.md`, OpenSpec change `phase2-sian-export-autopilot`
- 테스트: `backend/test/{sianExport,comfyI2v,autopilot,runAutopilotCli}.test.js` (모든 외부 호출은 mock ComfyUI HTTP 서버·임시 data dir 사용; 유튜브 업로드/외부 공개 없음)
