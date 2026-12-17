# Design: phase3-all-in-one-bake-and-cancel

## Context

- Phase 2 산출물: `progress.js`(단계 가중치+컷별 %), `autopilot.js`(이미지→i2v 비동기 실행, `runs`/`active` Map), `comfyBatch.js`(`runBatch` 순차 실행·진행 이벤트), `sianExport.js`(프로젝트→`shots.json`/`text-overlays.json`/`visuals.json`/`export-manifest.json` + `command.argv`), `galleryStore.js`(`getStory`/`saveStory`, `videos` 컬럼).
- `short-maker/scripts/sian_to_video.py`(1,120줄)는 `--shots/--overlays/--visuals/--out-dir/--name/--width/--height/--fps/--motion/--max-i2v`를 받아 `<out-dir>/<name>.mp4`·`<name>_report.json`을 만들고, 마지막 줄에 `RESULT {json}`(`ok`, `video`, `duration`, `gates`, `bytes`)을 출력한다. 종료 코드는 성공 0, 게이트 실패 3, 인터럽트 130이다.
- `progress.js` 작업은 인메모리이며 `status: 'running' | 'done' | 'error'`만 다룬다. `finishJob`은 `done`일 때만 단계·컷을 100%로 만든다.
- `assets.js`가 `videoDir`(`<STORYGEN_DATA_DIR>/videos`)·`publicUrl('videos', file)`을 제공하고 `app.js`가 `/videos`를 정적 서빙한다. `stories.videos` 항목은 `{ url, poster, createdAt }` 형태다.
- `comfyI2v`/`comfyImage`는 `COMFYUI_URL`(기본 `http://127.0.0.1:8188`)로 `/prompt`·`/history`를 폴링한다. ComfyUI는 `POST /interrupt`, `POST /queue {"clear":true}`로 실행 중 작업을 멈춘다.

## Goals / Non-Goals

**Goals:**

- 진행 중 `autopilot`·`bake` 작업을 `POST /api/progress/:id/cancel`로 즉시 멈추고 `status: 'canceled'`로 남긴다.
- `POST /api/projects/:id/bake` 한 번으로 sian 번들 → `sian_to_video.py` → 진행률 → 최종 MP4 `결과물` 등록까지 끝낸다.
- mock Python 스크립트와 mock ComfyUI로 전체 흐름·취소·등록을 GPU 없이 검증한다.
- 프론트에 `중지`·`완제품 굽기` 버튼을 붙이고 완료 후 `결과물` 탭을 갱신한다.

**Non-Goals:**

- `sian_to_video.py`·short-maker 저장소 수정, 유료 API 호출, 유튜브 업로드·외부 공개.
- 영상 렌더(`kind: 'video'`)·이미지 단건 생성의 취소(취소 대상은 `autopilot`·`bake`만).
- 작업 재개(resume)나 취소 후 부분 결과 저장. 취소는 "지금 상태 그대로 멈춤"이다.
- 실 GPU·실모델 실측. 테스트는 mock만 쓴다.

## Decisions

### D1. 취소 토큰 (`cancellation.js`)

- `create(jobId)` → `{ jobId, signal, canceled, throwIfCanceled(), onCancel(fn) }`. 내부 Map `jobId → {controller, hooks}`.
- `cancel(jobId, {reason})`은 `controller.abort(reason)` 후 등록된 훅(ComfyUI 정리, 자식 프로세스 종료)을 `Promise.allSettled`로 기다린다. 훅 오류는 무시하고 취소 상태는 항상 반영한다. 이미 취소된 작업이면 다시 abort하지 않고 `true`.
- `has(jobId)`로 취소 지원 여부를 구분한다. 토큰이 없는(=`autopilot`/`bake`가 아닌) 작업은 취소 API가 409로 거절한다.
- `release(jobId)`는 실행 종료 시 토큰을 지운다(메모리 누수 방지).

### D2. 진행률 `canceled` 상태 (`progress.js`)

- `finishJob(jobId, { status: 'canceled', error })`는 `done`과 달리 단계·컷 퍼센트를 100으로 올리지 않고, 실행 중(`running`) 단계만 `canceled`로 바꾸며 메시지를 `중지됨`으로 둔다. 전체 `percent`는 마지막 값(부분 진행)을 유지한다.
- `listJobs({active:true})`는 이미 `status === 'running'`만 반환하므로 취소 작업은 활성 목록에서 빠진다.
- 취소 API는 `progress.getJob`이 없으면 404, `cancellation.has`가 false면 409, 이미 끝난 작업이면 200 `{canceled:false}`(멱등)를 돌려준다.

### D3. 오토파일럿 취소 (`comfyBatch`+`autopilot`)

- `runBatch(plan, handlers, { signal })`: 이미지·i2v 각 항목 **시작 전**에 `signal.aborted`를 확인하고, 취소면 남은 항목을 실행하지 않고 `canceled: true`를 붙여 반환한다. 이미 시작한 ComfyUI 요청은 끝까지 기다리되 다음 단계로 넘어가지 않는다.
- `beginAutopilot`은 `progress.startJob` 직후 토큰을 만들고, `execute`에 넘긴다. `execute`는 결과가 취소면 ① 갤러리에 저장하지 않고 ② `run.status='canceled'`, `error='사용자가 중지했습니다'`로 남기고 ③ `finishJob(canceled)`를 부른다(이미 취소 API가 상태를 바꿨으면 다시 덮지 않는다).
- ComfyUI 정리 훅은 `IMAGE_PROVIDER=comfyui`이거나 `COMFYUI_URL`이 설정된 경우에만 등록한다. `comfyControl.interruptComfy()`가 `POST /interrupt` → `POST /queue {clear:true}`를 3초 타임아웃으로 시도하고 결과를 돌려주며, 실패는 삼킨다(취소 상태는 유지).
- 취소 후 늦게 도착한 진행 이벤트가 메시지를 덮지 않도록, `execute`의 단계 갱신은 `token.canceled`가 아닐 때만 한다.

### D4. 굽기 파이프라인 (`bake.js`)

- `beginBake(story, options, deps)`는 먼저 `checkShortMaker()`로 `SHORT_MAKER_DIR`을 검증한다(미설정/폴더 없음/`scripts/sian_to_video.py` 없음 → 한국어 `Error`). 컨트롤러가 이 오류를 400으로 돌려준다.
- 진행률 job: `kind: 'bake'`, `title: '완제품 굽기'`, 단계 `export`(5) `내보내기` → `render`(85) `sian 렌더` → `register`(10) `결과물 등록`. 실행 요약은 `runs` Map에 프로젝트별로 둔다(`GET /api/projects/:id/bake`).
- 실행 순서:
  1. `sianExport.buildSianExport({ project: story, shortMakerDir })` + `writeSianExport` → `manifest.outDir`(기본 `SIAN_EXPORT_DIR/<slug>`), 미해결 자산은 `run.warnings`에 남긴다.
  2. `spawn(python, [script, ...manifest.command.args], { cwd: SHORT_MAKER_DIR })`. `python`은 `options.python || SIAN_PYTHON || 'python'`, `env`에 `PYTHONIOENCODING=utf-8`.
  3. stdout/stderr를 줄 단위로 읽어 마지막 40줄을 `run.log`에 남기고, `모션 클립`/`오디오 믹스`/`최종 mux`/`완료:` 같은 로그 이정표와 줄 수로 `render` 퍼센트를 5→94 범위에서 올린다. `RESULT {json}`을 파싱해 `run.result`에 둔다.
  4. 종료 코드 0 + `result.ok` + 최종 MP4 존재일 때만 성공. 최종 파일은 `RESULT.video`(없으면 `<renderDir>/<slug>.mp4`)를 읽어 `data/videos/bake_<sha256 앞 24자>.mp4`로 복사한다.
  5. `story.videos`에 `{ url, poster(첫 컷 이미지), createdAt, kind: 'bake', file, bytes, duration }`를 더해 `galleryStore.saveStory`로 저장하고 `register` 단계를 완료한다.
- 실패(비정상 종료·`ok:false`·MP4 없음)는 `run.status='error'`, `progress.finishJob(error)`로 남기고 등록하지 않는다. 오류 메시지에는 종료 코드와 로그 마지막 줄을 포함한다.
- `BAKE_TIMEOUT_MS`(기본 30분) 초과 시 프로세스를 종료하고 오류로 끝낸다.

### D5. 굽기 취소

- `token.onCancel`에 자식 종료 훅을 등록한다. win32는 `taskkill /pid <pid> /T /F`를 spawn, 그 외는 `child.kill('SIGTERM')` 후 5초 뒤에도 살아 있으면 `SIGKILL`.
- 종료 핸들러에서 `token.canceled`면 성공/실패 처리 대신 `run.status='canceled'`, `progress.finishJob(canceled)`만 하고 MP4 등록을 하지 않는다.

### D6. 프론트엔드

- `api.js`: `bakeProjectApi(id, options)`, `getBakeApi(id)`, `cancelProgressApi(id)` 추가.
- `App.jsx`: `bakeLoading` 상태와 `startBake`(저장 → `POST bake` → `kind:'bake'` 진행률 job) 추가. 기존 오토파일럿 완료 effect를 `autopilotLoading || bakeLoading` 공통으로 바꾸고 `done`/`error`/`canceled` 모두에서 로딩을 풀고 프로젝트를 새로고침한다. `stopJob`은 `cancelProgressApi(progressJob.id)` 결과로 진행률을 갱신하고 "작업을 중지했습니다"를 알린다.
- `Workspace.jsx`: 작업대 버튼 줄에 `완제품 굽기`, 진행률 패널 헤더에 실행 중일 때만 `중지` 버튼(로딩 표시). `busy`에 `bakeLoading` 포함.

## Risks / Trade-offs

- **취소 지연**: 이미 제출된 ComfyUI 프롬프트는 `/interrupt`가 먹기 전까지 GPU에서 몇 초 더 돌 수 있다. 진행률 job은 즉시 `canceled`가 되므로 UI는 바로 멈춘 것처럼 보이고, 남은 결과는 버린다.
- **굽기 시간**: 실제 7컷 1080p 렌더는 수 분~수십 분 걸린다. 진행률은 sian 로그 이정표 기반의 근사치이며, 정확한 프레임 단위 진행은 sian 쪽 수정이 필요하다(비목표).
- **동시 실행**: 굽기와 오토파일럿이 동시에 돌면 내보낸 이미지가 오래된 것이 될 수 있어, 한쪽이 실행 중이면 다른 쪽 시작을 409로 막는다.
- **취소 후 상태**: 갤러리에 부분 결과를 저장하지 않으므로 취소 시 이번 실행에서 만든 이미지는 화면에 반영되지 않는다(디스크에는 남음). 재실행은 처음부터 다시 한다.
- **Windows 프로세스 트리**: `python`이 ffmpeg 자식을 만들 수 있어 win32는 `taskkill /T`로 트리 전체를 종료한다.
