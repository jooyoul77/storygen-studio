# Spec Delta

## Purpose

영상 작업이 완료될 때까지 단계별·컷별 상태와 진행률을 사용자에게 보이도록 공통 진행률 서비스, API, ComfyUI·sian_to_video 진행 노출, 프론트 진행 바를 정의한다.

## ADDED Requirements

### Requirement: Job progress model with stage and shot percentages

The backend SHALL expose a progress service that tracks each video job with an overall percent from 0 to 100, weighted stages, per-shot statuses, message, error, and timestamps. Starting, updating, and finishing a job MUST update the snapshot atomically and keep recent finished jobs queryable by id.

#### Scenario: Overall percent follows weighted stages

- **WHEN** stages with weights 10, 80, 10 are at 0%, 50%, and 0%
- **THEN** the job percent is 40 and the stage and shot statuses are returned in the snapshot

#### Scenario: Finishing a job reaches 100 percent

- **WHEN** `finishJob` is called without error
- **THEN** the job status is `done`, percent is 100, and `updatedAt` advances

### Requirement: Progress API for polling clients

The backend SHALL expose `GET /api/progress/:id` returning the job snapshot and `GET /api/progress?active=1` returning currently running jobs, and video render responses MUST include a `progressJobId` that clients can poll while clips render and stitch.

#### Scenario: Polling a running job returns snapshot

- **WHEN** a client requests `GET /api/progress/:id` for an existing job
- **THEN** the response is HTTP 200 with id, status, percent, stage, stages, and shots

#### Scenario: Unknown job returns 404

- **WHEN** a client requests a progress id that does not exist
- **THEN** the response is HTTP 404 with an error message

### Requirement: Video render reports stage and per-shot progress

`videoService.render` SHALL create a progress job, report planning, per-shot clip completion, and stitching progress with per-shot statuses, and mark the job done or error on completion. Local hold clips MUST advance per-shot progress so a seven-shot render shows shot-by-shot completion.

#### Scenario: Seven-shot render advances shot progress

- **WHEN** a seven-shot local storyboard is rendered
- **THEN** the progress job transitions each shot to completed and reports stitch stage before reaching 100 percent

#### Scenario: Render failure marks job error

- **WHEN** a clip render throws
- **THEN** the progress job status becomes `error` with the error message and percent stays below 100

### Requirement: ComfyUI queue and step progress is exposed

The ComfyUI batch runner and image client SHALL report progress into the job: phase (images or i2v), current item index and total, percent within the phase, and poll attempt progress for a waiting image generation.

#### Scenario: Batch completion updates phase percent

- **WHEN** the first of four image items completes
- **THEN** the images phase progress is 25 percent with the item status updated

#### Scenario: Poll attempts update the current shot percent

- **WHEN** the ComfyUI history poll callback receives attempt 150 of 300
- **THEN** the current shot progress reflects about 50 percent within its waiting range

### Requirement: sian_to_video assembly progress parser

The backend SHALL provide a parser and runner wrapper that interprets `sian_to_video.py` `[sian]` log lines into stage and percent updates (shot count, motion clips, subtitles, silent video, audio mix, completion) so final assembly progress can be shown when the external renderer runs.

#### Scenario: Motion clip line updates progress

- **WHEN** a log line says `모션 클립 3/7개 완료`
- **THEN** the parser returns the motion stage with percent scaled by 3/7

#### Scenario: Completion line reaches 100 percent

- **WHEN** a log line says `완료: out/final.mp4 (35.00초, 12.3MB)`
- **THEN** the parser returns the final stage at 100 percent with status done

#### Scenario: Unknown log line is ignored safely

- **WHEN** the parser receives an unrelated `[sian]` line
- **THEN** it returns null without throwing

### Requirement: Editor shows progress bar with stage and shot states

The frontend SHALL show render progress as a percentage bar with the current stage label and per-shot status, updating by polling the progress API while a video render is in flight, in Korean labels.

#### Scenario: Progress bar reflects polling data

- **WHEN** the progress API returns 43 percent in the clips stage with shot 3 of 7 completed
- **THEN** the workspace displays the percent, stage label, and per-shot states without reloading the page

#### Scenario: Progress panel clears on completion

- **WHEN** the progress job reaches done
- **THEN** the progress bar shows 100 percent and the completed clip previews appear
