# Spec Delta

## Purpose

StoryGen-Atelier 포크의 프로젝트 핵심 동작(화면 비율 선택, 가변 컷 길이, 단일 SQLite WAL 연결, 로컬 still/kenburns 렌더, 0원 기본값과 Windows 시작)을 정의한다.

## ADDED Requirements

### Requirement: Aspect selection for shorts and longform

The project SHALL accept an `aspect` value of `9:16` (1080×1920, shorts) or `16:9` (1920×1080, longform) with a default of `9:16`. The aspect MUST persist with the project, be accepted by preview/render/import/export APIs, and drive local clip rendering dimensions and the editor stage aspect ratio.

#### Scenario: Default project uses vertical 9:16

- **WHEN** a client creates a project or requests preview without an aspect
- **THEN** the resolved aspect is `9:16` with width 1080 and height 1920

#### Scenario: Longform 16:9 is selectable and rendered

- **WHEN** a project declares `aspect: "16:9"` and renders a local hold clip
- **THEN** the produced clip probes as 1920×1080

#### Scenario: Unsupported aspect is rejected

- **WHEN** a request supplies `aspect: "4:3"`
- **THEN** the API responds with HTTP 400 and a validation message

### Requirement: Variable shot duration from 1 to 15 seconds

Shot durations SHALL be numbers from 1 to 15 in 0.5-second steps instead of the fixed 4/6/8 enum. Schema validation, director pacing, target-duration checks, video planning, project sanitizing, and the editor UI MUST all follow the same range and step.

#### Scenario: Fractional half-second duration is accepted

- **WHEN** a shot declares duration 3.5
- **THEN** schema validation and video planning accept it

#### Scenario: Out-of-range or off-step duration is rejected

- **WHEN** a shot declares duration 0.5, 16, or 3.3
- **THEN** validation rejects it with a duration error

#### Scenario: Odd target duration is distributed in half seconds

- **WHEN** seven shots request a target duration of 35 seconds
- **THEN** pacing returns seven durations whose sum is 35.0, each within 1–15 and on a 0.5 step

### Requirement: Single SQLite connection with WAL journal

All four SQLite-backed stores (gallery, clips, video logs, storyboard logs) SHALL share one `better-sqlite3` connection created in `db.js`, with `PRAGMA journal_mode = WAL` and a busy timeout enabled. No store module may construct its own database connection.

#### Scenario: Stores share one database instance

- **WHEN** the four store modules are loaded in one process with a temporary data directory
- **THEN** each resolves the same `db` object from `db.js`

#### Scenario: WAL journal mode is active

- **WHEN** `db.js` opens the gallery database
- **THEN** `PRAGMA journal_mode` returns `wal` and `busy_timeout` is at least 5000 ms

### Requirement: Local still and kenburns clip rendering

Local clip rendering SHALL produce project-sized vertical or horizontal clips at 30 fps using cover crop (`scale` increase + center crop), silent stereo AAC, and optional kenburns zoompan presets (`push_in`, `pull_out`, `pan_lr`, `shake`). `VIDEO_PROVIDER` MUST default to `local`, and in local mode every shot mode (hold/flow/cut) renders locally without any paid provider call.

#### Scenario: Hold clip matches 9:16 probe

- **WHEN** a 3-second hold clip is rendered for a 9:16 project
- **THEN** ffmpeg probing reports 1080×1920 and duration within 0.35 seconds of 3.0

#### Scenario: Kenburns preset renders a clip

- **WHEN** a shot has `motion.kind = "kenburns"` with preset `push_in`
- **THEN** rendering succeeds and its video stream differs from a static still output

#### Scenario: Default video provider is local and supported

- **WHEN** no `VIDEO_PROVIDER` environment variable is set
- **THEN** provider settings report provider `local` with `supported: true`

### Requirement: Zero-cost defaults and Windows start script

The fork SHALL ship zero-cost defaults (`LLM_PROVIDER=free_chain`, `IMAGE_PROVIDER=comfyui`, `VIDEO_PROVIDER=local`, `TTS_PROVIDER=off`, blank paid keys, no automatic MiniMax switch) and a Windows start script `start_studio.ps1` with `start_studio.bat` wrapper that verifies Node 22+, installs dependencies when missing, verifies ffmpeg, starts backend on 127.0.0.1:3005 and frontend on 127.0.0.1:5180, and opens the browser.

#### Scenario: Example environment disables paid providers

- **WHEN** `backend/.env.example` is inspected
- **THEN** `VIDEO_PROVIDER=local`, `TTS_PROVIDER=off`, and paid key fields are empty

#### Scenario: Start script fails fast on old Node

- **WHEN** `start_studio.ps1` runs on a machine without Node 22 or newer
- **THEN** it prints an error and exits non-zero before installing or starting servers

#### Scenario: Paid key does not auto-switch provider

- **WHEN** `MINIMAX_API_KEY` is set but `IMAGE_PROVIDER`/`VIDEO_PROVIDER` are not
- **THEN** defaults remain `comfyui` and `local` instead of MiniMax
