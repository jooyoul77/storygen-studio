# Proposal: phase0-phase1-core

## Why

Phase 0에서 브리지 계약을 고정한 뒤, Phase 1은 "Windows에서 열리고, 7컷을 편집·저장·다시 열고, 계약으로 내보내기"까지를 0원으로 완성하는 단계다. 현재 포크는 16:9 하드코딩, 4/6/8초 enum, 4개 모듈이 각자 여는 SQLite, 유료 제공자 기본값, 무료 텍스트 체인 부재, GPU 동시 실행 위험이 있고, 진행 상황을 사용자에게 보여주는 공통 계층이 없다. 모델 교차 토의(2026-12-18)의 §8 권고안을 실행 가능한 코드·테스트로 고정한다.

## What Changes

- **화면 비율 선택**: `9:16` 쇼츠(1080×1920)와 `16:9` 롱폼(1920×1080)을 프로젝트 단위로 선택·저장·렌더한다. 기본값은 `9:16`.
- **가변 컷 길이**: duration의 4/6/8 enum을 제거하고 1~15초(0.5초 스텝) 숫자로 통일한다. 총 길이는 컷 합으로 검증한다.
- **DB 단일화**: `better-sqlite3`를 여는 4개 저장소(`galleryStore`, `clipStore`, `videoLogStore`, `storyboardLogStore`)를 단일 `db.js` 연결(+WAL, busy_timeout)로 합친다.
- **로컬 렌더**: `hold()`가 프로젝트 비율·해상도·30fps로 cover 크롭하고, `motion.kind='kenburns'` 프리셋(push_in/pull_out/pan_lr/shake)을 지원한다. `VIDEO_PROVIDER` 기본값은 `local`.
- **무료 텍스트 API 체인**: Node가 `scripts/free_llm_chain.py`(Groq → NVIDIA → K-EXAONE)를 subprocess로 호출하고 stdout JSON만 소비한다. `response_format` 미지원 제공자는 regex로 JSON을 추출하며, 체인 전체 실패 시 `manual` 모드로 폴백한다.
- **ComfyUI 12GB 순차 배치**: 이미지 전 컷(동시성 1) → Wan2.2 i2v 전 컷(동시성 1, `--max-i2v` 상한) 순서를 서비스·테스트로 고정하고, i2v 실패 컷은 zoompan 스틸 폴백으로 표시한다.
- **작업 진행률 표시**: 단계별·컷별 상태와 `%`를 추적하는 공통 `progress` 서비스, ComfyUI 배치/스텝 진행, `sian_to_video` 로그 기반 조립 진행 파서, `GET /api/progress/:id` API, 프론트 진행 바를 추가한다.
- **Windows 시작 스크립트·0원 기본값**: `start_studio.ps1`/`start_studio.bat` 및 `.env.example`을 추가한다.

## Capabilities

### New Capabilities

- `project-core`: 화면 비율 선택(9:16/16:9), 가변 duration, 단일 SQLite WAL 연결, 로컬 still/kenburns 렌더, 0원 기본값과 Windows 시작 스크립트.
- `free-text-chain`: 무료 텍스트 제공자 체인(Groq/NVIDIA/K-EXAONE regex 추출) + `manual` 폴백.
- `comfyui-batch`: 12GB GPU를 위한 순차 배치(이미지 전 컷 → i2v 전 컷), `max_i2v` 상한, i2v 실패 시 zoompan 폴백, 워크플로 비율 슬롯.
- `progress-tracker`: 단계별·컷별 진행률 API, ComfyUI 큐/스텝 진행, `sian_to_video` 조립 진행 파싱, 프론트 표시.

### Modified Capabilities

(없음)

## Impact

- 백엔드: `src/services/{aspect,db,shotSchema,director,media,videoService,models,imageGenService,comfyImage,comfyBatch,freeTextService,sianProgress,progress}.js`, `src/controllers/{storyboardController,progressController,bridgeController}.js`, `src/routes/{storyboardRoutes,progressRoutes,bridgeRoutes}.js`, `src/app.js`
- 파이썬: `scripts/free_llm_chain.py`, `scripts/sg_bridge.py`
- 프론트엔드: `src/{App,Start,Studio,Workspace,Player,api,project}.jsx|js`
- 루트: `start_studio.ps1`, `start_studio.bat`, `backend/.env.example`
- 테스트: 1파일·1테스트 단위의 `backend/test/*.test.js` 추가 및 기존 유료 전용 테스트 정리
- 외부 호출은 테스트에서 mock. 유튜브 업로드·외부 공개 없음.
