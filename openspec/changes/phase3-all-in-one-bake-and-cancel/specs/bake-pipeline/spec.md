# Spec Delta

## Purpose

저장된 StoryGen 프로젝트를 버튼 한 번으로 ① `sian_to_video.py` 입력 번들(`shots.json`·`text-overlays.json`·`visuals.json`)로 내보내고 → ② `SHORT_MAKER_DIR/scripts/sian_to_video.py`를 직접 실행해 성우·자막·효과음·모션이 붙은 최종 1080p MP4를 만들고 → ③ `kind: 'bake'` 진행률 `%`를 노출하고 → ④ 최종 MP4를 StoryGen `data/videos/`와 프로젝트 `결과물`(`videos`)에 자동 등록하는 원클릭 굽기를 정의한다.

## ADDED Requirements

### Requirement: One-click bake endpoint

The backend SHALL expose `POST /api/projects/:id/bake` that loads the saved project, validates the short-maker installation, starts a progress job of kind `bake` with stages `export`, `render`, `register`, and responds with HTTP 202 containing `projectId`, `jobId`, and `progressJobId`. Unknown projects MUST return 404.

#### Scenario: Unknown project returns 404

- **WHEN** a client posts to `/api/projects/does-not-exist/bake`
- **THEN** the response is HTTP 404 with a Korean error message

#### Scenario: Starting a bake returns a bake progress job

- **WHEN** a client posts to `/api/projects/:id/bake` for a saved project and `SHORT_MAKER_DIR` points at a short-maker checkout
- **THEN** the response is HTTP 202 with `jobId` and `progressJobId` equal, and `GET /api/progress/:jobId` returns a job with kind `bake` and stages `export`, `render`, `register`

### Requirement: Bake conflicts and run summary

Starting a bake while a bake or autopilot run is active for the same project MUST return 409 with the active job id. `GET /api/projects/:id/bake` SHALL return the latest run summary or `null`.

#### Scenario: Duplicate bake or running autopilot is rejected

- **WHEN** a bake is still running for the project, or an autopilot run is running for it, and another bake is posted
- **THEN** the response is HTTP 409 with the active job id

#### Scenario: Run summary is returned

- **WHEN** a client gets `/api/projects/:id/bake` after a bake finished
- **THEN** the response is HTTP 200 with `run.status` and the final video URL

### Requirement: Bake output folder stays inside the export root

An optional `outDir` on the bake request MUST be rejected with HTTP 400 and a Korean message when it resolves outside `SIAN_EXPORT_DIR`.

#### Scenario: Outside outDir is rejected

- **WHEN** a client posts to `/api/projects/:id/bake` with an `outDir` outside the export root
- **THEN** the response is HTTP 400 and the error text names `SIAN_EXPORT_DIR`

### Requirement: Short-maker configuration errors are reported in Korean

Before starting work, the bake endpoint MUST reject with HTTP 400 and a Korean message when `SHORT_MAKER_DIR` is not set, when the folder does not exist, or when `scripts/sian_to_video.py` is missing inside it. The message MUST name `SHORT_MAKER_DIR`.

#### Scenario: Missing SHORT_MAKER_DIR is reported

- **WHEN** `SHORT_MAKER_DIR` is unset and a client posts to `/api/projects/:id/bake`
- **THEN** the response is HTTP 400 and the error text names `SHORT_MAKER_DIR`

#### Scenario: Missing script inside the folder is reported

- **WHEN** `SHORT_MAKER_DIR` points at an existing folder without `scripts/sian_to_video.py`
- **THEN** the response is HTTP 400 and the error text names `sian_to_video.py`

### Requirement: Export bundle before render

The bake pipeline MUST first write the sian input bundle with `sianExport` (shots, text overlays, visuals, manifest) into the export root and pass those exact file paths to the renderer. Unresolved assets MUST be recorded in the run warnings rather than aborting the bake.

#### Scenario: Bundle files exist before the renderer starts

- **WHEN** a bake starts for the seven-shot fixture
- **THEN** `shots.json`, `text-overlays.json`, `visuals.json`, and `export-manifest.json` exist under the export folder and the spawned renderer receives paths that exist

### Requirement: Direct sian_to_video.py execution with progress

The backend SHALL spawn the renderer process `python <SHORT_MAKER_DIR>/scripts/sian_to_video.py` with the manifest arguments (shots, overlays, visuals, out-dir, name, width, height, fps, motion, max-i2v), reading stdout line by line, and MUST update the `render` stage percent from sian log milestones while keeping the last 40 log lines in the run summary. The final `RESULT {json}` line MUST be parsed into the run summary.

#### Scenario: Renderer output is reflected in progress

- **WHEN** the mock renderer prints milestone lines and a `RESULT {"ok": true, ...}` line
- **THEN** the progress job passes through `export`, `render`, and `register` and finishes `done` at 100%

### Requirement: Final MP4 is registered in the videos tab

On success the bake MUST copy the produced final MP4 into the StoryGen video directory as `bake_<hash>.mp4`, append a `videos` entry `{ url, poster, createdAt, kind: 'bake', file, bytes, duration }` to the saved project, persist it through the gallery store, and mark the `register` stage done. The URL MUST be served by the existing `/videos` static route so the file plays and downloads in the browser.

#### Scenario: Bake result appears in the project videos

- **WHEN** the mock renderer exits 0 with `ok: true` and a final mp4
- **THEN** `GET /api/projects/:id` returns a `videos` entry whose `url` ends with `bake_<hash>.mp4`, `kind` is `bake`, the file exists in the video directory, and the run summary reports `status: done` with the video URL

### Requirement: Bake failures are reported without registration

When the renderer exits non-zero, reports `ok: false`, or leaves no final MP4, the bake MUST finish the progress job with status `error`, keep the project videos unchanged, and include the exit code and the last log line in the Korean error message.

#### Scenario: Renderer failure marks the job error

- **WHEN** the mock renderer exits 3 with an error line
- **THEN** the job finishes with status `error`, no `bake_` video is registered, and the error text contains the exit code

### Requirement: Workspace bake and stop controls

The frontend SHALL show a `완제품 굽기` button in the workspace actions that saves the project, posts to the bake endpoint, and displays the `bake` progress job, and MUST show a `중지` button in the progress panel while the job is running that calls the cancel endpoint and stops showing the job as running.

#### Scenario: Stop button is visible only while running

- **WHEN** a bake or autopilot progress job is running
- **THEN** the progress panel renders a `중지` button, and after the job is canceled, done, or errored the button is gone

### Requirement: Mock renderer integration without GPU

The backend test suite SHALL cover the full bake flow, bake cancellation, result registration, and short-maker configuration errors using a mock Python renderer script and temporary data directories, with no real GPU, ComfyUI, or paid API calls.

#### Scenario: Mock renderer drives the full bake test

- **WHEN** `SHORT_MAKER_DIR` points at a temporary folder containing a mock `scripts/sian_to_video.py`
- **THEN** the bake integration test completes without any external service and verifies progress, registration, and cancellation
