# Design: phase0-phase1-core

## Context

- 업스트림 `0xsline/StoryGen-Atelier@5503c8c`는 Express 4 + React 18(Vite) + better-sqlite3 12.5 + ffmpeg-static 구조다.
- `galleryStore.js`, `clipStore.js`, `videoLogStore.js`, `storyboardLogStore.js`가 각각 `new Database(gallery.db)`를 연다(총 4 연결). Windows에서 `SQLITE_BUSY` 위험이 있고, 무료 모델이 "어디서 DB를 여는지" 추론하기 어렵다.
- `media.js`의 `hold()`는 `1920:1080` pad로 하드코딩, `imageGenService.js`는 `16:9` 문구·aspectRatio 하드코딩, `shotSchema.js`/`director.js`/`videoService.js`/`project.js`/UI는 duration `[4,6,8]` enum이다.
- `media.js`의 concat 목록은 Windows 절대경로 백슬래시를 그대로 쓴다.
- 텍스트 생성은 Grok/MiniMax/Gemini/Ollama 중 하나이며 무료 체인이 없다. GPU 작업(i2v)과 이미지 생성의 순서를 강제하는 계층이 없다.
- 진행률은 `videoService.render`의 `video_logs`와 프론트 `progress` 요소뿐이고, 단계·컷별 `%`나 ComfyUI/sian 진행을 노출하지 않는다.

## Goals / Non-Goals

**Goals:**

- 9:16/16:9 프로젝트 비율을 하나의 `aspect.js` 프리셋으로 통일하고, 로컬 `hold`/kenburns 클립을 해당 비율·해상도·30fps로 렌더한다.
- duration을 1~15초(0.5 스텝) 숫자로 통일하고 목표 길이 합산을 0.5초 스텝으로 분배한다.
- 단일 `db.js`(+WAL) 연결로 4개 저장소를 통합한다.
- 무료 텍스트 체인을 Python subprocess(JSON stdout / 로그 stderr)로 호출하고, 실패 시 `manual` 폴백을 명시적으로 표시한다.
- ComfyUI 배치를 순차(이미지 전부 → i2v 전부, 동시성 1)로 강제하고 i2v 실패는 zoompan 폴백으로 표시한다.
- 진행률 서비스: 작업(job) 하나에 단계·컷별 상태와 전체 `%`를 유지하고 `GET /api/progress/:id`로 노출한다. ComfyUI 배치/스텝 진행, `sian_to_video` 조립 로그 진행을 파서로 반영한다.
- Windows에서 `start_studio.ps1` 한 번으로 백엔드(3005)·프론트(5180)를 기동한다.

**Non-Goals:**

- 유료 제공자(Vertex Veo, MiniMax, Grok, Gemini Review) 완전 삭제는 이번 change에서 하지 않는다(기본값에서만 배제). 무료 기본값과 차단 테스트를 우선한다.
- 최종 렌더(`sian_to_video.py`)의 포크 이식, 자막 번인·SFX·TTS 재구현.
- ComfyUI 실서버 호출·Wan2.2 실측(집 PC GPU에서 Phase 3).
- 유튜브 업로드·외부 공개.

## Decisions

### D1. 화면 비율 (`aspect.js`)

- `ASPECTS = { '9:16': { width: 1080, height: 1920 }, '16:9': { width: 1920, height: 1080 } }`, `DEFAULT_ASPECT = '9:16'`, `normalizeAspect(v)`, `dimensionsFor(aspect)`.
- 프로젝트/요청 본문의 `aspect`를 받아 `preview`/`generate-video`/`import`/`export` 전 경로가 같은 프리셋을 쓴다.
- `media.hold(assetId, seconds, output, { aspect, motion, fps=30 })`는 `scale=W:H:force_original_aspect_ratio=increase,crop=W:H,setsar=1,fps=30`으로 cover 크롭한다. `motion.kind='kenburns'`이면 프리셋별 zoompan(최대 1.15배)을 적용한다.
- 프론트는 새 프로젝트 화면과 프로젝트 설정에서 `9:16 쇼츠 / 16:9 롱폼`을 선택하고, 무대(stage) CSS `aspect-ratio`도 함께 바꾼다.

### D2. 가변 duration

- `shotSchema.js`: `durations` enum 제거 → `isValidDuration(v)` (number, 1~15, 0.5 스텝). `transitionSchema.duration`도 number 1~15.
- `director.directSchema.duration`: `{type:'number', minimum:1, maximum:15, multipleOf:0.5}`.
- `director.pace(shots, target)`: target은 0.5 스텝 숫자, 허용 범위 `[n*1, n*15]`. 1초에서 시작해 0.5초씩 부족한 컷(원하는 길이 = max(요청 duration, 대사 길이/3))에 배분.
- `storyboardController`: `targetDuration % 2` 제거, 범위·스텝 검사만.
- `videoService.prepare`: duration 범위 검사, `VIDEO_PROVIDER` 기본값 `local`(`providers.settings()`), `local`이면 mode와 무관하게 로컬 클립 렌더.
- UI: 길이 칩 `[3,4,5,6,7]` + 숫자 입력(1~15, 0.5 스텝). `project.js cleanShot`도 같은 규칙.

### D3. 단일 SQLite 연결 (`db.js`)

```js
const db = new Database(path.join(dataDir, 'gallery.db'));
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');
```
- 4개 저장소는 `require('./db').db`만 사용한다. `new Database` 호출은 `db.js` 한 곳뿐이다(게이트 grep).
- 테스트는 `STORYGEN_DATA_DIR` 임시 폴더에서 4개 저장소가 같은 `db` 인스턴스를 쓰고 `PRAGMA journal_mode`가 `wal`인지 확인한다.

### D4. 무료 텍스트 체인

- Node `freeTextService.js` → `python3 scripts/free_llm_chain.py` (경로 env `FREE_LLM_SCRIPT`, 기본 `<repo>/scripts/free_llm_chain.py`; 인터프리터 env `FREE_LLM_PYTHON`, 기본 `python3`).
- 입력: stdin JSON `{prompt, schema, schemaVersion, timeoutS}`. 출력: stdout JSON `{ok, provider, model, schemaVersion, prompt, text, parsed, attempts, errors}`. 로그는 stderr만.
- 체인 순서: `groq` → `nvidia` → `exaone` (env `FREE_LLM_PROVIDERS`로 변경 가능).
  - Groq: `https://api.groq.com/openai/v1/chat/completions`, 기본 모델 `openai/gpt-oss-120b`.
  - NVIDIA NIM: `https://integrate.api.nvidia.com/v1/chat/completions`, 기본 모델 `qwen/qwen4-35b-a3b`; `response_format` 거부 시 1회 제거 후 재시도.
  - K-EXAONE: `https://api.exaone.ai/v1/chat/completions`, 모델 `k-exaone`; `response_format` 미지원 → 처음부터 JSON 모드 없이 보내고 `extract_json`(코드펜스·`<think>` 제거 후 첫 균형 `{...}` 추출)로 파싱.
- 제공자별 키가 없으면 skip, 타임아웃 30~60초(기본 45초, env `FREE_LLM_TIMEOUT_S`), 제공자별 1회 재시도·쿨다운(같은 실행 내 429/5xx 후 다음 제공자).
- `llmService`: `LLM_PROVIDER=free_chain`이면 freeTextService 호출. 결과 메타(provider/model/schemaVersion)를 로그·`meta`로 남긴다.
- `storyboardController`: 체인 실패 시 `director.beats(sentence, shotCount).length === shotCount`이면 `director.manual`로 폴백하고 `fallback:'manual'`, 아니면 502 오류(저장 storyboard 유지, UI에서 수동 편집). `LLM_PROVIDER=manual`/키 없음도 데모 대신 `manual`을 기본으로 한다.

### D5. ComfyUI 12GB 순차 배치

- `comfyBatch.js`: `planBatch(shots, { maxI2v })` → `[{phase:'images', items:[...]}, {phase:'i2v', items:[...]}]`. i2v 대상은 `motion.kind === 'i2v'`이고 앞의 `maxI2v`개(기본 0? 기본은 전체 중 `maxI2v` 상한, 미지정 시 i2v 대상 전부, 호출 측에서 상한 권장).
- `runBatch(plan, handlers, { onProgress })`는 `for..of` 순차 await로 실행한다. 동시성은 항상 1이다. `onProgress`는 단계·인덱스·퍼센트를 호출한다.
- i2v 핸들러가 실패하면 해당 컷 결과에 `fallback:'zoompan'`을 남기고 다음 컷을 계속한다. 이미지 단계 실패는 해당 컷 `status:'failed'`로 남기고 i2v 대상에서 제외한다.
- `comfyImage.js`: 템플릿 치환에 `{{aspect}}`, `{{width}}`, `{{height}}` 선택 슬롯 추가. 타임아웃 `COMFYUI_TIMEOUT_MS`(기본 60000). `onProgress({attempt,maxAttempts})` 콜백으로 폴링 진행을 노출.

### D6. 진행률 표시

- `progress.js`(인메모리 + 최근 N개 보관):
  - `startJob({ id?, kind, title, stages })` → job: `{id, kind, status:'running'|'done'|'error', percent, stage, stages:[{id,label,weight,status,percent}], shots:[{index,label,status,percent}], message, error, startedAt, updatedAt}`
  - `updateStage(jobId, stageId, {status, percent, message})`, `updateShot(jobId, index, {status, percent})`, `finishJob(jobId, {status, error})`.
  - 전체 `percent`는 단계 가중치 합으로 계산하며 완료 시 100.
- 라우트: `GET /api/progress/:id`, `GET /api/progress?active=1`. `videoService.render`은 `plan` 단계(0~10%) → 컷별 렌더(10~90%) → stitch(90~100%)를 job으로 보고하고, 응답 `clips`에 `progressJobId`를 포함한다. `/api/storyboard/progress/:id` 별칭도 둔다.
- ComfyUI: `comfyBatch.onProgress`가 job의 stage `images`/`i2v`와 컷별 percent(0~100)를 갱신한다. `comfyImage` 폴링 시도 횟수(최대 300·2초)를 해당 컷 percent에 반영한다.
- `sianProgress.js`: `sian_to_video.py`의 `[sian]` 로그 줄을 해석해 단계·퍼센트를 계산한다(`컷 N개` 5%, `모션 클립 x/y개 완료` 25%, `자막 n장` 45%, `무음 영상` 55%, `오디오 믹스 완료`/`음성·효과음 없음` 75%, `완료:` 100%). `parseSianLine(line)`이 `{stage, percent, message, shot?}`를 반환한다. `runSianRender({args, onProgress})` child_process 스폰 래퍼는 stdout 청크를 파서로 넘긴다.
- 프론트: `Workspace`의 progress note를 진행 바 + `%` + 단계/컷 상태 목록으로 확장한다. `App`은 `generate-video` 응답의 `progressJobId`로 2.5초 폴링(또는 기존 preview 폴링과 함께)해 진행률을 표시한다. `api.js`에 `getProgressApi(id)` 추가.

### D7. 0원 기본값·Windows 시작

- `backend/.env.example`: `LLM_PROVIDER=free_chain`, `IMAGE_PROVIDER=comfyui`, `VIDEO_PROVIDER=local`, `TTS_PROVIDER=off`, `GEMINI_API_KEY=`/`MINIMAX_API_KEY=`/`VERTEX_PROJECT_ID=` 빈 값, `STORYGEN_DATA_DIR`, `FFMPEG_PATH`, `VITE_API_BASE_URL=http://127.0.0.1:3005/api`.
- `models.js`: `autoProvider`의 MiniMax 자동 전환 제거(명시 설정만), 기본 image `comfyui`(워크플로 없으면 unavailable), video `local`(supported true), text 모델 기본 `manual`.
- `start_studio.ps1`: Node ≥22 확인 → `backend/node_modules`/`frontend/node_modules` 없으면 `npm ci` → `FFMPEG_PATH` 또는 `ffmpeg` 확인 → `STORYGEN_DATA_DIR` 기본 `<repo>\data` → backend(`127.0.0.1:3005`)·frontend(`127.0.0.1:5180`, `VITE_API_BASE_URL` 주입) 기동 → `/` 헬스 대기 → 브라우저 `http://127.0.0.1:5180` 오픈 → 실패 시 `logs\backend.log`/`logs\frontend.log` tail 출력 후 exit 1. `start_studio.bat`은 PowerShell 실행 래퍼.

## Risks / Trade-offs

- **ffmpeg kenburns 필터 차이**: zoompan의 프레임 계산이 입력 fps에 민감하다. `-loop 1 -framerate 30`과 `fps=30` 출력으로 고정하고 테스트에서 duration 허용오차 ±0.35초로 확인한다.
- **Python 가용성**: Windows에서 `python3` 대신 `python`/`py`일 수 있다. `FREE_LLM_PYTHON` env로 덮어쓰고 실패 시 에러 메시지에 해결 방법을 적는다.
- **진행률 인메모리**: 서버 재시작 시 진행률이 사라진다. 완료 결과는 `video_logs`가 계속 보존하므로 Phase 1에서는 인메모리로 충분하다.
- **K-EXAONE 지연**: 한 호출이 수십 초~분 단위다. 체인 타임아웃은 제공자별(기본 45초, exaone 180초 env)로 분리한다. 테스트는 모두 mock으로 네트워크 호출 0회.
- **유료 제공자 잔존**: 기본값·autoProvider에서는 차단되지만 코드는 남는다. `.env`에 유료 키를 넣지 않고 `start_studio.ps1`이 config 로그(imageProvider/videoProvider)를 출력해 확인한다.
