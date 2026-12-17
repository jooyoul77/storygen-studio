# Spec Delta

## Purpose

진행 중인 `autopilot`·`bake` 작업을 사용자가 즉시 멈출 수 있게 한다. 취소는 `POST /api/progress/:id/cancel` 한 곳에서 처리하고, 진행률 작업은 `status: 'canceled'`로 남으며, ComfyUI 실행은 `/interrupt`와 큐 정리로, 굽기 서브프로세스는 프로세스 종료로 걷어낸다.

## ADDED Requirements

### Requirement: Cancel endpoint

The backend SHALL expose `POST /api/progress/:id/cancel`. An unknown job id MUST return 404. A running cancellable job MUST be aborted, its registered cleanup hooks awaited, its progress job finished with status `canceled`, and the response MUST be HTTP 200 with `canceled: true` and the updated job snapshot.

#### Scenario: Running autopilot job is canceled

- **WHEN** a client posts to `/api/progress/:jobId/cancel` while an autopilot job is running
- **THEN** the response is HTTP 200 with `canceled: true` and `GET /api/progress/:jobId` reports `status: "canceled"` with a percent below 100

#### Scenario: Unknown job is rejected

- **WHEN** a client posts to `/api/progress/does-not-exist/cancel`
- **THEN** the response is HTTP 404

### Requirement: Non-cancellable and finished jobs

A running job without a cancel token (for example a plain video render) MUST return 409 with a Korean message and stay running. An already finished job MUST return HTTP 200 with `canceled: false` and its current snapshot.

#### Scenario: Non-cancellable job is rejected

- **WHEN** a client posts to the cancel endpoint for a progress job created outside autopilot and bake
- **THEN** the response is HTTP 409 with a Korean message and the job stays running

#### Scenario: Finished job is not reported as canceled again

- **WHEN** a client posts to the cancel endpoint for a job that already finished
- **THEN** the response is HTTP 200 with `canceled: false` and the original status

### Requirement: Canceled progress state

A canceled progress job MUST report `status: "canceled"`, keep its partial percent, mark only the previously running stage as `canceled`, and MUST NOT appear in `GET /api/progress?active=1`.

#### Scenario: Canceled job leaves the active list

- **WHEN** an autopilot job is canceled
- **THEN** `GET /api/progress?active=1` no longer lists it and `GET /api/progress/:id` returns status `canceled`

### Requirement: Autopilot stops before the next shot

Autopilot MUST receive an `AbortSignal` per run and check it before each remaining image and i2v item. After cancellation it MUST NOT start another shot or phase, MUST NOT save the storyboard to the gallery, MUST set the run summary status to `canceled` with a Korean error message, and MUST keep the previously saved project unchanged.

#### Scenario: Cancellation stops the remaining shots

- **WHEN** an autopilot run for the seven-shot fixture is canceled after the first image request
- **THEN** fewer than seven image prompts are submitted, the run summary status is `canceled`, and the project storyboard has no `autopilot` saved state from this run

### Requirement: ComfyUI work is interrupted on cancel

When the autopilot run uses ComfyUI, cancellation MUST attempt `POST {COMFYUI_URL}/interrupt` and `POST {COMFYUI_URL}/queue` with `{"clear": true}` using a short timeout, and MUST ignore failures so the canceled state is always recorded.

#### Scenario: Mock ComfyUI receives interrupt and queue clear

- **WHEN** an autopilot run against a mock ComfyUI server is canceled
- **THEN** the mock server receives `POST /interrupt` and a `POST /queue` request with `clear: true`

### Requirement: Bake subprocess is terminated on cancel

When a bake run is canceled, the backend MUST terminate the renderer process (`SIGTERM` on POSIX, `taskkill /T /F` on win32), MUST finish the bake run as `canceled` without registering any video, and MUST NOT report a renderer failure as an error afterwards.

#### Scenario: Canceled bake registers nothing

- **WHEN** a bake against a slow mock renderer is canceled while the renderer sleeps
- **THEN** the run summary status is `canceled`, the progress job status is `canceled`, and the project `videos` list is unchanged
