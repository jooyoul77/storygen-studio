# Proposal: phase4-remotion-unified-bake

## Why

Phase 3까지 StoryGen은 `POST /api/projects/:id/bake` 한 번으로 sian 번들을 내보내고 `sian_to_video.py`를 돌려 완제품 MP4를 `결과물` 탭에 등록한다. 하지만 두 가지가 남아 있다.

1. **완제품이 버려지는 경우**: 2026-12-18 `nasdaq_20261218` 실측에서 `sian_to_video.py`가 `59.93초 · 22.0MB · 1080×1920 · h264/aac · 자막 7컷` 완제품을 정상 생성했는데도 `G2_duration`(59.93 vs 계획 65.0) 때문에 종료 코드 3을 반환했고, `bake.js`는 종료 코드만 보고 실패 처리해 **완제품이 `결과물` 탭에 등록되지 않았다**. 화면에 나온 MP4는 멀쩡한데 사용자만 결과를 잃는다.
2. **렌더러가 하나로 고정**: `bake.js`가 `scripts/sian_to_video.py` 하나를 하드코딩해 호출한다. 주열님 비전("표준 JSON 한 곳에서 차트·효과음·화면구성·실사진·TTS·2D/3D를 통합")과 "나중에 영상에 필요한 스킬 등을 패치해 기능을 확장할 수 있는 부분" 요청을 담으려면, `cartoon`(sian) 외에 `news`(Remotion 뉴스판·차트), 그리고 앞으로의 `rife`·`3d`·`voice_studio` 같은 **영상 스킬을 플러그인처럼 붙일 수 있는 레지스트리**가 필요하다.

Phase 4는 ① 완제품을 살리는 **관대한 등록(tolerant registration)**, ② `template: "news" | "cartoon"`과 `overlays`/`charts` 메타를 표준 브리지에 넣고 Remotion 뉴스판 입력을 만드는 **뉴스 어댑터**, ③ 그 둘을 담는 **확장 가능한 스킬 레지스트리**를 끝낸다. 유료 API·유튜브 업로드·외부 공개는 없다.

## What Changes

- **굽기 결과물 등록 안정화**: `bake`가 렌더러의 `*_report.json`을 읽어, `files.video`가 실제로 존재하고 `G3_audio`·`G4_format`이 통과했으면 `G2_duration` 경고(종료 코드 3)가 있어도 MP4를 `결과물` 탭에 등록하고 경고만 남긴다. 등록불가 조건(파일 없음·0바이트·오디오/포맷 실패)은 지금처럼 실패로 남긴다.
- **스킬 레지스트리**: `backend/src/services/bakeSkills/`에 `registry`(등록·조회·해석), `cartoon`(sian), `news`(Remotion) 어댑터를 두고 `bake.js`는 어댑터만 호출한다. 새 스킬은 `registerSkill()`로 등록만 하면 굽기·진행률·등록·취소 경로를 그대로 재사용한다. `GET /api/bake/skills`로 등록된 스킬과 사용 가능 여부를 노출한다.
- **뉴스판·차트 브리지**: `shots_bridge_v1`에 `project.template`(`cartoon`|`news`)과 프로젝트/컷 단위 `news` 블록(헤드라인 배너·숫자 카드·차트 시리즈·실사진 컷 구분·티커)을 **하위 호환 옵션**으로 추가하고, JS `bridgeContract`와 Python `sg_bridge.py`가 같은 규칙으로 검증·왕복한다. `fixtures/nasdaq_20261218.bridge.json`에 뉴스 메타를 보강한다.
- **뉴스 어댑터 렌더**: `news` 스킬은 브리지를 `storygen_news_props_v1`(Remotion 뉴스판 입력: 레이아웃·숫자 카드·차트·실사 컷·치론·티커·자산 manifest)로 만들고, `SHORT_MAKER_DIR/studio/fusion/remotion`에서 `remotion render`(컴포지션은 `NEWS_COMPOSITION`, 기본 `StoryGenNews`)로 MP4를 만든 뒤 같은 등록 경로로 `결과물` 탭에 넣는다.
- **프론트엔드**: 작업대에 `template`(카툰/뉴스) 선택과 현재 렌더러 표시를 추가하고, 프로젝트 저장 시 `template`·`news` 메타를 보존한다.
- **테스트**: mock sian 렌더러(exit 3 + 정상 MP4 + report)와 mock `remotion` 실행 파일로 등록 안정화·스킬 선택·뉴스 props·렌더 명령을 GPU·Remotion 설치 없이 검증한다.

## Capabilities

### New Capabilities

- `bake-skills`: 확장 가능한 렌더 스킬 레지스트리(`cartoon`·`news`)와 굽기 오케스트레이션, 관대한 결과물 등록, `GET /api/bake/skills`, 프론트 렌더러 선택.
- `news-overlay`: 브리지의 `template`/`news` 메타(헤드라인·숫자 카드·차트·실사 컷)와 `storygen_news_props_v1` 뉴스판 입력, Remotion 렌더 명령.

### Modified Capabilities

- `bridge-contract`: `project.template`·`project.news`·`shots[].news` 옵션 필드를 양방향 변환·검증에 추가한다(기존 문서는 그대로 유효).
- `bake-pipeline`: 렌더러 종료 코드 3 + 정상 MP4 + `G3_audio`/`G4_format` 통과면 결과물을 등록하고 `G2_duration`은 경고로 남긴다.

## Impact

- 코드: `backend/src/services/{bake,bakeReport,bridgeContract,sianExport,galleryStore}.js`, 신규 `backend/src/services/bakeSkills/*`, `backend/src/controllers/{projectController,bridgeController}.js`, `backend/src/routes/projectRoutes.js`, `backend/test/*`, `frontend/src/{App,Workspace,api}.jsx|js`, `scripts/sg_bridge.py`, `docs/specs/shots_bridge_v1.schema.json`, 신규 `docs/specs/news_props_v1.schema.json`·`docs/specs/news_composition_contract.md`, `fixtures/nasdaq_20261218.bridge.json`.
- 데이터: `stories` 테이블에 `template`·`news` 컬럼(멱등 추가). 기존 행은 `template='cartoon'`으로 읽힌다.
- 비범위: short-maker 저장소 수정(세로 뉴스 컴포지션 `StoryGenNews` 구현은 short-maker 쪽 후속 작업), 유료 API·TTS 실호출·유튜브 업로드·외부 공개, 실제 Remotion 렌더 실측(테스트는 mock).
