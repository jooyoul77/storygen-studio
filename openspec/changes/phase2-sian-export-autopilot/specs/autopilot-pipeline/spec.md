# Spec Delta

## Purpose

저장된 StoryGen 프로젝트를 버튼/CLI 한 번으로 ① ComfyUI 이미지 전 컷 생성 → ② Wan2.2 i2v 설정 컷 순차 실행 → ③ 진행률 `%` 실시간 갱신 → ④ 준비 완료 상태 저장까지 수행하는 Autopilot 파이프라인을 정의한다.

## ADDED Requirements

### Requirement: Autopilot start endpoint

The backend SHALL expose `POST /api/projects/:id/autopilot` that loads the saved gallery project, rejects unknown ids with 404 and already-running projects with 409, starts a progress job of kind `autopilot`, and responds with HTTP 202 containing `projectId`, `jobId`, and `progressJobId`. The optional request option `maxI2v` MUST cap the number of i2v shots.

#### Scenario: Unknown project returns 404

- **WHEN** a client posts to `/api/projects/missing-id/autopilot`
- **THEN** the response is HTTP 404 with a Korean error message

#### Scenario: Starting returns a progress job id

- **WHEN** a client posts to `/api/projects/:id/autopilot` for a saved seven-shot project
- **THEN** the response is HTTP 202 with `jobId` and `progressJobId` equal, and `GET /api/progress/:jobId` returns a job with kind `autopilot`

#### Scenario: Duplicate start while running returns 409

- **WHEN** an autopilot run is still active for the project and another start is posted
- **THEN** the response is HTTP 409 with the active job id

### Requirement: Sequential image then i2v execution

The autopilot pipeline SHALL generate images for every shot first using the configured image provider (ComfyUI) with concurrency 1, then run Wan2.2 i2v only for shots whose `motion.kind` is `i2v` sequentially, capped by `maxI2v`. Shots that are locked and already have a resolvable asset MUST be preserved without regeneration. Progress MUST update the `images`, `i2v`, and `save` stages with weights 60/30/10 and per-shot status/percent through `progress.js`.

#### Scenario: Seven images complete before i2v begins

- **WHEN** the seven-shot fixture with two i2v shots runs through autopilot against a mock ComfyUI server
- **THEN** seven image generations complete before the first i2v request, and the job reaches `done` with percent 100 and every shot status completed

#### Scenario: Polling progress rises while running

- **WHEN** the client polls `GET /api/progress/:jobId` during the run
- **THEN** it observes intermediate percent values below 100 and the active stage moving from `images` to `i2v` to `save`

### Requirement: i2v failure falls back to zoompan and continues

When an i2v generation fails, autopilot MUST record `i2vClip: {status: 'fallback', fallback: 'zoompan', error}` on that shot, continue with the remaining i2v shots, and finish the run as `done` when all images succeeded.

#### Scenario: Failed i2v is marked fallback without aborting

- **WHEN** the i2v handler throws for one configured shot
- **THEN** that shot has `i2vClip.fallback === 'zoompan'` and the other i2v shots still complete

### Requirement: Ready state is saved to the gallery

After all phases, autopilot SHALL save the updated storyboard back to the gallery: completed shots gain `assetId`, `imageUrl`, `status: 'ready'`, `still` pointing at the generated asset, and `autopilot` metadata; i2v results are saved in `i2vClip`. `GET /api/projects/:id` MUST return the saved project and `GET /api/projects/:id/autopilot` MUST return the latest run summary (or null).

#### Scenario: Saved storyboard contains generated images and clips

- **WHEN** autopilot finishes for the fixture project
- **THEN** `GET /api/projects/:id` returns seven shots with existing asset files, both configured i2v shots have `i2vClip.status === 'completed'` with a video URL, and the run summary reports `images.generated === 7`

### Requirement: Image failure is recorded and marks run error

If image generation fails for a shot, autopilot MUST mark that shot `status: 'failed'` with the error message, skip its i2v job, save the successful shots, and finish the job with status `error`.

#### Scenario: One image failure marks the run error

- **WHEN** the image handler throws for one of seven shots
- **THEN** the job finishes with status `error`, that shot has status `failed`, its i2v is skipped, and the other six shots are saved as ready

### Requirement: ComfyUI i2v client

The backend SHALL provide `comfyI2v.generateI2v(shot, asset, options)` that requires `COMFYUI_I2V_WORKFLOW`, substitutes `{{prompt}}`, `{{negative}}`, `{{image1}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{length}}`, and `{{fps}}` in the workflow template, uploads the start image to `/upload/image`, submits `/prompt`, polls `/history/:id` with progress callbacks, downloads the video from `/view`, and stores it as `data/videos/i2v_<hash>.mp4`.

#### Scenario: Missing workflow template is rejected

- **WHEN** `COMFYUI_I2V_WORKFLOW` is not set and `generateI2v` is called
- **THEN** it rejects with a Korean message naming `COMFYUI_I2V_WORKFLOW`

#### Scenario: Mock ComfyUI returns a video for the i2v template

- **WHEN** a valid template is configured and the mock ComfyUI reports a `SaveVideo` mp4 output
- **THEN** `generateI2v` resolves with `{file, url, bytes}` and the mp4 exists in the video directory

### Requirement: Mock ComfyUI integration for the seven-shot fixture

The backend test suite SHALL include an end-to-end autopilot test driven by `fixtures/rabbit_bathroom_7.json` and a local mock ComfyUI HTTP server, with no real network or GPU calls.

#### Scenario: Fixture completes full autopilot against mock ComfyUI

- **WHEN** the fixture bridge is imported, saved to the gallery, and autopilot is started while a mock ComfyUI HTTP server serves image and video workflow responses
- **THEN** the progress job finishes `done` at 100% and the saved project has seven generated images and completed i2v clips for the configured shots
