# Spec Delta

## Purpose

집 PC `short-maker` 워커가 로컬 StoryGen(`http://127.0.0.1:3005`)에 `shots.bridge.json`을 넣고 autopilot과 sian 내보내기를 한 줄로 실행할 수 있게 하는 연동 CLI와 프로젝트 조회 API를 정의한다.

## ADDED Requirements

### Requirement: run_autopilot.py imports a bridge and triggers autopilot

The repository SHALL provide `scripts/run_autopilot.py` using only the Python standard library. It MUST validate a `shots.bridge.json`, import it via `/api/bridge/import`, save it via `/api/gallery`, trigger `/api/projects/:id/autopilot`, and poll `/api/progress/:jobId` by default. It MUST support `--api`, `--kit`, `--short-maker`, `--project-id`, `--max-i2v`, `--no-wait`, `--timeout`, `--poll`, `--export-sian`, `--json`, and `--self-test`.

#### Scenario: Default API base is local StoryGen

- **WHEN** `--api` is omitted
- **THEN** the CLI calls `http://127.0.0.1:3005/api`

#### Scenario: Self-test validates payload builders

- **WHEN** `python3 scripts/run_autopilot.py --self-test` runs
- **THEN** it exits 0 and prints `self-test ok`

#### Scenario: Invalid bridge file exits with input error

- **WHEN** the CLI is given a bridge JSON that fails validation
- **THEN** it exits with code 2 and prints a Korean error message

#### Scenario: Kit assets are attached by content hash

- **WHEN** `--kit <studio_kit dir>` is given and a referenced assetId matches the SHA-256 of a kit image
- **THEN** that image is sent as a data URI in the import request so the saved project keeps ready images before autopilot

### Requirement: CLI waits for progress and optionally exports sian files

While waiting, the CLI SHALL print progress lines from the progress API and MUST exit 0 on `done`, non-zero on `error` or timeout. With `--export-sian` after a successful autopilot, it MUST call `POST /api/bridge/export-sian {projectId}` and print the resulting output directory and command.

#### Scenario: CLI completes end-to-end against local StoryGen and mock ComfyUI

- **WHEN** the CLI runs with the fixture against a local backend using a mock ComfyUI server
- **THEN** it exits 0, the saved project has seven generated shots, and with `--export-sian` the manifest files exist

#### Scenario: Autopilot error yields non-zero exit

- **WHEN** the progress job finishes with status `error`
- **THEN** the CLI exits with a non-zero code and prints the job error

### Requirement: Project lookup API

The backend SHALL expose `GET /api/projects/:id` returning `{ story }` for a saved gallery story (404 if missing) and `GET /api/projects/:id/autopilot` returning `{ run }` for the latest autopilot run summary or null.

#### Scenario: Saved project can be fetched by id

- **WHEN** a client requests `GET /api/projects/:id` for a saved story
- **THEN** the response is HTTP 200 with the story id, title, aspect, and storyboard
