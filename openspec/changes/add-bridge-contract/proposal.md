# Proposal: add-bridge-contract

## Why

StoryGen-Atelier 포크의 가치는 새 편집기 자체가 아니라 기존 `sian_to_video.py` 렌더러와 **데이터 손실 없이** 연결되는 것이다. `shots.bridge.json` 계약이 없으면 `cleanShot()`이 확장 필드를 조용히 버리고, 컷 편집 결과가 최종 렌더로 전달되지 않는다. 2026-12-18 모델 교차 토의(ChatGPT·Brave Leo)의 공통 결론에 따라 Phase 0의 첫 산출물을 **스키마 + 7컷 fixture + 왕복 diff 0**으로 고정한다.

## What Changes

- `shots.bridge.json` v1 JSON Schema를 `docs/specs/shots_bridge_v1.schema.json`에 추가한다.
- 7컷 욕실편 골든 fixture(`fixtures/rabbit_bathroom_7.json`, 3/4/5/4/6/6/7 = 35.0초, 9:16·1080×1920·30fps)를 추가한다.
- `9:16` 쇼츠와 `16:9` 롱폼을 모두 계약에 담을 수 있게 `project.aspect`와 해상도 프리셋을 정의한다.
- Python 브리지 `scripts/sg_bridge.py`(validate / to-project / to-bridge / roundtrip)를 추가한다.
- `frontend/src/project.js`의 `cleanShot()`이 확장 필드(`motion`, `subtitle`, `sfx`, `visual`, `still`, references `slot`/`id`)와 0.5초 스텝 duration을 보존하도록 바꾼다.
- 백엔드 `POST /api/bridge/import`, `POST /api/bridge/export`, `POST /api/bridge/asset/import`를 추가한다.
- **BREAKING**: `duration`은 4/6/8 enum이 아니라 1~15초(0.5 스텝) 숫자다. `mode`는 로컬 0원 원칙상 `hold`만 계약에 쓴다.

## Capabilities

### New Capabilities

- `bridge-contract`: `shots.bridge.json` v1 문서 형식, 7컷 골든 fixture, StoryGen v2 프로젝트와의 무손실 왕복 변환, 프로젝트 새니타이저의 확장 필드 보존, `/api/bridge/*` 입출력 계약.

### Modified Capabilities

(없음 — 저장소에 기존 OpenSpec capability가 없다.)

## Impact

- 문서/계약: `docs/specs/shots_bridge_v1.schema.json`, `fixtures/rabbit_bathroom_7.json`
- 스크립트: `scripts/sg_bridge.py`
- 프론트: `frontend/src/project.js`, `frontend/src/api.js`
- 백엔드: `backend/src/services/bridgeContract.js`, `backend/src/controllers/bridgeController.js`, `backend/src/routes/bridgeRoutes.js`, `backend/src/app.js`
- 테스트: `backend/test/bridgeContract.test.js`, `backend/test/bridgeRoutes.test.js`, `backend/test/projectCleanShot.test.js`
- 런타임·외부 호출 없음. 유튜브 업로드·외부 공개 없음.
