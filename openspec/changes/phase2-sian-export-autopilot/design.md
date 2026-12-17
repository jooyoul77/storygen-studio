# Design: phase2-sian-export-autopilot

## Context

- Phase 1 산출물: `bridgeContract.js`(브리지↔프로젝트), `comfyBatch.js`(이미지 전 컷 → i2v 전 컷 순차 실행, 진행률 콜백), `progress.js`(단계 가중치+컷별 %), `sianProgress.js`(sian 로그 파서), `comfyImage.js`(ComfyUI 이미지 클라이언트).
- `short-maker/scripts/sian_to_video.py`(1,121줄)는 `--shots shots.json --overlays text-overlays.json --visuals visuals.json`을 받아 9:16 1080×1920 30fps mp4와 `report.json`·게이트 G1~G6를 만든다.
  - `shots.json`의 각 샷: `id`, `beat`, `start`, `end`, `framing`, `motion`, `subject`, `vo`, `sfx`, `on_screen_text` 등. `parse_shots`는 `id/start/end/beat/framing/motion/subject/vo/sfx`만 읽는다.
  - `text-overlays.json`: `overlays[]`에 `id`, `shot_id`, `content`, `size`(display/headline/body), `color`, `position`(center/lower-third), `enter.at`/`exit.at`(절대 초), `kicker`, `emphasis`(공백 구분 단어). PNG 자막은 Jua 폰트로 번인된다.
  - `visuals.json`: `{"shots": {"shot_01": {"image": ..., "camera": ..., "i2v_prompt": ...}, "shot_05": {"split": [a,b], "labels": ["전","후"]}}}`. 상대 경로는 `short-maker` 루트 기준, 절대 경로는 그대로 쓴다.
- `sian_to_video.py`는 `--dry-run`에서 그림 존재 여부만 검사해 JSON을 출력하고, 빠진 컷이 없으면 종료 코드 0을 돌려준다. 이 게이트를 export 검증에 쓴다.
- `fixtures/rabbit_bathroom_7.json`의 assetId들은 실제로 `short-maker/assets/studio_kit` 파일의 SHA-256과 일치한다(예: `3ef157…png` = `characters/mini_rabbit/sheet.png`, `64d208…png` = `sets/kr_bathroom_01/plate.png`). 따라서 해시 인덱스로 자산 경로를 찾을 수 있다.
- StoryGen 데이터 폴더(`STORYGEN_DATA_DIR/assets/<sha256>.<ext>`)에는 업로드·ComfyUI 생성 이미지가 해시 이름으로 저장된다.
- 갤러리(`galleryStore`)는 `stories` 테이블에 `storyboard` JSON 문자열을 저장한다. `getStory(id)`가 없어 추가한다.

## Goals / Non-Goals

**Goals:**

- `POST /api/bridge/export-sian`·CLI(`backend/scripts/exportSian.js`)·프론트 버튼("완제품 영상 내보내기")으로 `shots.json`·`text-overlays.json`·`visuals.json`·`export-manifest.json`을 만들고, `sian_to_video.py --dry-run`을 통과하는 경로를 쓰며, 실행 명령을 함께 돌려준다.
- `POST /api/projects/:id/autopilot`으로 저장된 프로젝트의 이미지 전 컷 → Wan2.2 i2v 설정 컷 → 진행률 → 준비 완료 저장을 비동기(202 + jobId)로 실행하고, 진행률은 기존 `/api/progress/:id`로 폴링한다.
- `scripts/run_autopilot.py`로 집 PC 워커가 브리지 JSON 한 개를 import→저장→autopilot→(선택)export-sian까지 한 줄로 실행한다.
- mock ComfyUI HTTP 서버와 `fixtures/rabbit_bathroom_7.json`으로 전체 오토파일럿을 통합 검증한다.

**Non-Goals:**

- 유료 API(Vertex/MiniMax/Grok/Gemini) 호출, 유튜브 업로드, 외부 공개.
- `sian_to_video.py` 자체 수정(short-maker 저장소는 건드리지 않는다).
- Wan2.2 실모델 실측(집 PC GPU에서 별도 실행). 테스트는 mock ComfyUI만 사용한다.
- sian의 TTS·자막 번인·SFX 재구현(그대로 sian_to_video.py가 담당).

## Decisions

### D1. sian 내보내기 문서 매핑 (`sianExport.js`)

- 입력: `{ project }`(StoryGen 프로젝트/스토리보드 배열) 또는 `{ bridge }`(shots.bridge.json). `project`는 `projectToBridge`로 브리지 계약을 만든 뒤 변환한다(두 입력이 같은 결과를 내도록).
- `shots.json`(`sian_to_video_v1` 소비 형식):
  - `version: "1.2"`, `meta`(generator/slug/title/aspect/width/height/fps/brand), `project`(title/duration_s/aspect/framework), `series_lock`(character=`character_lock`, environment=`style_lock`), `shots[]`.
  - 각 샷: `id: shot_NN`, `beat`, `start`/`end`/`duration`(누적 합, 0.1초 반올림), `framing`(wide→WS, medium→MS, close→CU, detail→ECU), `motion`(카메라 프리셋), `subject`(description), `vo`(line 또는 subtitle.text), `sfx`(배열→쉼표 문자열), `on_screen_text`(자막이 있으면 `text_NN`), `scene`.
  - `beat` 규칙: 첫 컷 `hook`, 마지막 컷 `cta`, `visual.kind==='split'`이면 `proof`, 둘째 컷 `pain`, 그 외 앞 절반 `pain`/뒤 절반 `solution`.
- `text-overlays.json`: 자막(`subtitle.text`)이 있는 컷마다 1개.
  - `id: text_NN`, `shot_id`, `content`, `font: "Jua Regular 400"`, `size`(첫 컷 `display`, 20자 초과 `body`, 그 외 `headline`), `color`(첫/마지막 컷 `#E1683C`, 그 외 `#2E2A26`), `position`(첫 컷 `center`, 그 외 `lower-third`), `enter.at = start + min(0.2, duration*0.1)`, `exit.at = end - min(0.1, duration*0.05)`, `emphasis = emphasis.join(' ')`, `kicker: ""`.
- `visuals.json`: 컷별 `shots.shot_NN`:
  - `visual.kind==='split'` → `split: [path1, path2]`, `labels`.
  - `visual.kind==='clip'` → `clip: path`.
  - 그 외 → `image`: `still.assetId || assetId`의 해석 경로(없으면 `unresolved`에 기록).
  - 항상 `camera`(motion: `push_in`/`pull_out`/`pan_lr`→`pan_right`/`shake`→`handheld`, still→`static`), i2v이거나 `i2v_prompt`가 있으면 `i2v_prompt`.
- 실행 명령: `python <SHORT_MAKER_DIR>/scripts/sian_to_video.py --shots … --overlays … --visuals … --out-dir <outDir>/render --name <slug> --width 1080 --height 1920 --fps 30 --motion still|auto --max-i2v <i2v 컷 수>`. i2v 설정 컷이 있으면 `--motion auto`, 없으면 `still`.

### D2. 에셋 경로 해석과 manifest

- 경로 해석 순서(assetId): ① 요청/CLI의 `assetPaths[id]`(상대 경로는 short-maker 루트 기준) ② `<STORYGEN_DATA_DIR>/assets/<assetId>` ③ `<STUDIO_KIT_DIR>`(기본 `<SHORT_MAKER_DIR>/assets/studio_kit`)의 SHA-256 해시 인덱스. 없으면 `{ path: assetId, exists: false, source: 'missing' }`.
- `visual.files` 같은 논리 경로: ① `assetPaths[file]` ② `<kit>/<file>`, `<kit>/sets/<file>`, `<shortMaker>/<file>` 존재하는 것 ③ 해시 형태면 assetId 해석 ④ 실패 시 `assets/studio_kit/sets/<file>`로 두고 `unresolved`에 기록.
- 출력 경로: `SHORT_MAKER_DIR` 안이면 그 루트 기준 상대 경로(`/` 구분) — short-maker 안에서 그대로 재현 가능. 밖이면 절대 경로(`/` 정규화).
- `export-manifest.json`(`schema: sian_export_manifest_v1`): `slug`, `title`, `aspect`, `width/height/fps`, `outDir`, `files`, `shots/overlays` 수, `assetPaths`(입력→`{path, exists, source}`), `unresolved[]`, `command{python, script, args[], renderDir, shell}`.
- 기본 내보내기 폴더: `SIAN_EXPORT_DIR`(없으면 `<STORYGEN_DATA_DIR>/sian-exports`) 아래 `<slug>/`. API의 `outDir`는 이 루트 안이어야 한다(로컬 서버의 임의 경로 쓰기 방지). CLI `--out`은 지정 자유.

### D3. ComfyUI i2v 클라이언트 (`comfyI2v.js`)

- `COMFYUI_I2V_WORKFLOW` JSON 템플릿을 읽어 `{{prompt}}`, `{{negative}}`, `{{image1}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{length}}`, `{{fps}}`를 치환한다(문자열 전체 일치=숫자/값, 내장=치환).
- 템플릿에는 `{{prompt}}`와 `{{image1}}`이 있어야 한다. 기동 이미지는 `<STORYGEN_DATA_DIR>/assets/<assetId>`를 `/upload/image`로 올린다.
- 기본 해상도: 9:16 `480×832`, 16:9 `832×480`(12GB VRAM 기준, `COMFYUI_I2V_WIDTH/HEIGHT`로 덮어쓰기). `fps=24`, `seconds=2.5` → `length = 4n+1`(최대 121).
- `POST /prompt` → `prompt_id` → `/history/<id>` 폴링(`attempt/maxAttempts` 콜백) → outputs의 `videos`/`gifs`/`images` 중 `.mp4/.webm/.mov`를 `/view`로 받아 `data/videos/i2v_<sha256 앞 24자>.mp4`로 저장하고 `{ assetId, file, url, bytes, promptId, width, height, fps, frames, seconds }`를 반환한다.
- `backend/workflows/wan2_2_i2v.example.json`: short-maker `ai_gateway/adapters/comfyui_video.py`의 Wan2.2 TI2V 5B 그래프(UNETLoader→ModelSamplingSD3→CLIPLoader/CLIPTextEncode×2→LoadImage→Wan22ImageToVideoLatent→KSampler→VAEDecodeTiled→CreateVideo→SaveVideo)를 예시로 제공한다.

### D4. Autopilot 파이프라인 (`autopilot.js`)

- `POST /api/projects/:id/autopilot`: 갤러리에서 프로젝트 조회(없으면 404), 이미 실행 중이면 409, 아니면 진행률 job을 만들고 비동기 실행을 시작해 `202 { projectId, jobId, progressJobId, status: 'running' }`을 반환한다. 옵션 `{ maxI2v }`(상한, 기본 설정 컷 전부).
- 진행률 job: `kind: 'autopilot'`, `title: '자동 실행'`, 단계 `images`(60) → `i2v`(30) → `save`(10), shots는 프로젝트 컷 전체.
- ① 이미지: `comfyBatch.planBatch/runBatch`로 동시성 1 순차 실행. `generateImage` 핸들러는 `imageGenService.generateImage`를 호출(참조 이미지는 `COMFYUI_REFERENCE_WORKFLOW`가 설정된 경우에만 해석 가능한 것만 전달; 슬롯 불일치/워크플로 오류이면 참조 없이 1회 재시도). 잠긴 컷(`locked`)이고 자산이 이미 있으면 재생성하지 않고 그대로 통과한다. ComfyUI 폴링 진행은 `pollReporter`로 컷 %에 반영.
- ② i2v: `motion.kind==='i2v'`인 컷만 `maxI2v` 상한까지 `comfyI2v.generateI2v`로 순차 실행. 성공하면 `shot.i2vClip = {status:'completed', file, url, …}`, 실패하면 `{status:'fallback', fallback:'zoompan', error}`로 표시하고 다음 컷을 계속한다(`runBatch` 기본 동작). 이미지 생성에 실패한 컷의 i2v는 `skipped(image_failed)`.
- ③ 진행률: `reportToProgress` + `pollReporter`로 stage/shot %를 갱신하고, 이벤트가 없는 단계(예: i2v 대상 0개)는 완료로 명시한다.
- ④ 저장: 각 컷에 `assetId`/`imageUrl`/`status:'ready'`(또는 `failed`+`error`), `still:{assetId, source:'comfyui'|'upload'}`, `autopilot:{image, i2v, updatedAt}`, `i2vClip`을 합쳐 갤러리에 다시 저장한다. 이미지 실패가 하나라도 있으면 job/run은 `error`, 전부 성공하면 `done`. 최근 실행 요약은 메모리(`runs` Map)에 두고 `GET /api/projects/:id/autopilot`로 조회한다.
- 동일 결과 정렬: 결과는 `runBatch`의 `{images, i2v, peakConcurrency}`를 인덱스로 병합한다.

### D5. 프로젝트 조회·run_autopilot.py

- `galleryStore.getStory(id)` 추가, `GET /api/projects/:id` → `{ story }`, 404 없으면.
- `scripts/run_autopilot.py`(표준 라이브러리만):
  - 인자: `bridge`(경로), `--api`(기본 `http://127.0.0.1:3005/api`), `--kit`(studio_kit 폴더; 해시가 일치하는 자산을 data URI로 만들어 import에 포함), `--short-maker`, `--project-id`(기존 프로젝트 갱신), `--max-i2v`, `--wait/--no-wait`(기본 wait), `--timeout`(3600), `--poll`(2.0), `--export-sian`, `--json`, `--self-test`.
  - 순서: 브리지 검증(`sg_bridge.validate_bridge`) → `POST /api/bridge/import` → 프로젝트 스토리보드에 자산 URL 반영 → `POST /api/gallery`(id 획득) → `POST /api/projects/<id>/autopilot` → `/api/progress/<jobId>` 폴링(진행률 출력) → `--export-sian`이면 `POST /api/bridge/export-sian {projectId}` → 요약 출력·종료코드(0 성공/1 실행 실패/2 입력 오류).
  - `--self-test`는 fixture→gallery payload 변환과 자산 ID 수집을 검증하고 `self-test ok`를 출력한다.

### D6. 프론트엔드

- 헤더에 **"완제품 영상 내보내기"** 버튼: 프로젝트 저장(`persist`) → `POST /api/bridge/export-sian` → 모달에 `outDir`, 파일 목록, `command.shell`(복사 버튼), `unresolved` 경고 표시.
- 작업대에 **"자동 실행"** 버튼: 프로젝트 저장 → `POST /api/projects/:id/autopilot` → 기존 `progressJob` 폴링(1.5초)으로 진행률 표시 → 완료/오류 시 `GET /api/projects/:id`로 갱신된 스토리보드를 불러와 화면 반영.
- `api.js`: `exportSianApi`, `startAutopilotApi`, `getProjectApi`, `getAutopilotApi` 추가.

## Risks / Trade-offs

- **i2v 컷 선택 차이**: sian_to_video.py는 `--max-i2v` 예산을 beat 순서로 소비한다. export의 `--max-i2v`는 설정된 i2v 컷 수를 넘기고, 실제 i2v는 autopilot이 StoryGen에서 먼저 수행한다. 최종 조립은 sian 게이트(G1~G6)가 보증한다.
- **참조 워크플로 슬롯 수**: `comfyImage`는 템플릿의 `{{imageN}}` 개수와 참조 이미지 수가 정확히 같아야 한다. autopilot은 참조 워크플로 설정 시 슬롯 불일치면 참조 없이 1회 재시도해 전 컷 생성을 보장한다.
- **메모리 상태**: autopilot 실행 요약은 인메모리이므로 서버 재시작 시 사라진다. 준비 완료 상태는 갤러리 storyboard의 컷 필드(`autopilot`, `i2vClip`)에 남아 재시작 후에도 유지된다.
- **Windows 경로**: sian_to_video.py는 `pathlib`로 절대/상대를 처리한다. export는 short-maker 내부 파일을 상대 경로(`/`)로, 외부 자산은 절대 경로(`/`)로 내보내 Windows·Linux 모두에서 동작하게 한다.
