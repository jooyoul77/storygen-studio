# Design: add-bridge-contract

## Context

- 현재 포크 대상은 `0xsline/StoryGen-Atelier@5503c8c`(Apache-2.0, Express + React + better-sqlite3).
- 기존 `frontend/src/project.js`의 `cleanShot()`은 알려진 키만 복사해 `motion`, `subtitle`, `sfx`, `visual`, `still`, references의 `slot`/`id`를 버리고, duration은 `[4,6,8]`만 허용한다.
- 최종 렌더러 `sian_to_video.py`는 `shots.json` + `text-overlays.json` + `visuals.json`을 입력으로 받는다. 이번 Phase 0+1의 경계는 그 앞단인 **파일 계약**까지이며, 렌더 로직을 Node로 다시 구현하지 않는다.
- 런타임 HTTP 연결은 하지 않는다. 공유 폴더의 JSON 파일과 CLI 한 줄이 연결면이다.

## Goals / Non-Goals

**Goals:**

- `shots.bridge.json` v1 스키마로 9:16 쇼츠 / 16:9 롱폼, 가변 컷(1~15초, 0.5 스텝), split/clip/still visual, 자막·SFX·모션을 표현한다.
- 7컷 골든 fixture가 스키마·타이밍 합계 35.0초·9:16·1080×1920·30fps를 만족한다.
- `sg_bridge.py`와 백엔드 `bridgeContract.js`가 bridge ↔ StoryGen v2 프로젝트를 **왕복 diff 0**으로 변환한다.
- `cleanShot()`이 확장 필드를 보존하므로 편집→저장→재로드→내보내기에서 값이 사라지지 않는다.

**Non-Goals:**

- `sian_to_video.py` 입력 3종(`shots.json`/`text-overlays.json`/`visuals.json`) 내보내기(Phase 2).
- 최종 렌더·자막 번인·SFX·TTS·유튜브 업로드를 포크로 옮기는 일.
- 자유 형식의 알 수 없는 필드 전체 보존(보안상 허용 목록만 보존한다).

## Decisions

### D1. 문서 봉투(envelope)

```jsonc
{
  "schema": "shots_bridge_v1",
  "project": {
    "slug": "rabbit_bathroom_mold_v1",
    "title": "미니토끼 욕실 곰팡이 젤",
    "aspect": "9:16",            // '9:16' | '16:9'
    "width": 1080, "height": 1920, "fps": 30,
    "duration_s": 35.0,
    "brand": "living",
    "style_lock": "…", "character_lock": "…"
  },
  "shots": [ /* 1~12 */ ]
}
```

- `9:16` → 1080×1920, `16:9` → 1920×1080. JSON Schema의 `allOf/if-then`으로 강제하고, 검증기·브리지 스크립트도 같은 프리셋을 확인한다.
- `project.duration_s`는 컷 `duration` 합과 같아야 한다(스키마 밖 교차 검증).
- `start`/`end`는 파생값이다. 저장 기준은 `duration`이며, 변환 시 누적 계산으로 다시 채운다.

### D2. 컷 항목

필수: `shot`(1..N 순차), `duration`(number, 1~15, multipleOf 0.5), `scene`, `scale`(`wide|medium|close|detail`), `description`, `prompt`, `motion`(object: `kind` ∈ `still|kenburns|i2v`, 선택 `preset` ∈ `push_in|pull_out|pan_lr|shake`), `mode`(`hold`), `speaker`, `line`, `visual`.
선택: `start`, `end`, `subtitle`(`text`, `emphasis[]`), `sfx`(string[]), `references`(≤4, `slot` `S1..S4`, `kind`, `id`, `assetId`), `still`(`assetId`, `source`).

- `visual`: `{kind:'still'}` | `{kind:'split', files:[before,after], labels:['전','후']}` | `{kind:'clip', file:'…mp4'}`.
- `motion.kind='i2v'`는 선택 필드 `i2v_prompt`를 가질 수 있다. Phase 1 렌더는 로컬 still/kenburns만 쓰고 i2v는 Phase 3 GPU 배치에서 소비한다.

### D3. 왕복 변환의 보존 지점

- StoryGen v2 프로젝트 JSON 상단에 `aspect`, `fps`, `slug`, `brand`, `style_lock`, `character_lock`을 둔다(`width`/`height`/`duration_s`는 aspect와 컷 합에서 파생).
- `cleanShot()`은 확장 허용 목록의 필드를 정규화해 보존한다. 임의의 URL·알 수 없는 키는 버린다.
- `sg_bridge.py`와 `bridgeContract.js`는 같은 정규화 규칙을 쓴다. 테스트는 세 경로(Python끼리, Node끼리, Python↔Node 교차)에서 모두 diff 0을 확인한다.

### D4. 7컷 fixture

`fixtures/rabbit_bathroom_7.json`은 2026-12-18 확정 7컷 콘티를 옮긴다. 컷 4는 `homsuta_mold_gel_26` 제품 실사 합성(`visual.kind='still'`, `still.source='studio_kit'`), 컷 5는 비포/애프터 split(`files`, `labels:['전','후']`), 컷 7은 침실 엔딩 + CTA 자막이다.

### D5. API 표면

- `POST /api/bridge/import`: `{bridge, assets?}` → `{project}`. `assets`가 data URI면 `storeImage`로 등록하고 assetId 무결성을 확인한다.
- `POST /api/bridge/export`: `{project}` → `{bridge}`. 계약 검증 실패 시 400.
- `POST /api/bridge/asset/import`: `{image}` → `{assetId, imageUrl}`.

## Risks / Trade-offs

- **스키마 과엄격**: `additionalProperties:false`라 외부 도구가 필드를 추가하면 거부된다. 대신 계약을 v1로 고정하고, 확장은 스키마 버전 범프로만 한다.
- **duration 부동소수점**: 0.5 스텝 합계를 `Math.round(x*10)/10`로 정규화해 `0.30000000000000004` 같은 오차를 없앤다.
- **이미지 자산**: fixture는 assetId 해시만 들고 실제 바이너리 경로는 `still.source`/`references[].id`로 표기한다. Phase 2에서 studio_kit 경로 매핑을 붙인다.
