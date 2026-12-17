# Spec Delta

## Purpose

StoryGen-Atelier 포크 편집기와 기존 Python 렌더러(`sian_to_video.py`) 사이를 잇는 `shots.bridge.json` v1 파일 계약과 무손실 왕복 변환을 정의한다.

## ADDED Requirements

### Requirement: Bridge document envelope and aspect presets

The bridge document SHALL declare `schema: shots_bridge_v1`, a `project` object (`slug`, `title`, `aspect`, `width`, `height`, `fps`, `duration_s`, optional `brand`/`style_lock`/`character_lock`), and a `shots` array of 1 to 12 entries. `aspect` MUST be `9:16` (1080×1920) or `16:9` (1920×1080), and `duration_s` MUST equal the sum of shot durations.

#### Scenario: 9:16 shorts project is valid

- **WHEN** a bridge document declares `aspect: "9:16"`, `width: 1080`, `height: 1920`, `fps: 30` and `duration_s: 35.0`
- **THEN** schema validation and cross-field validation pass

#### Scenario: 16:9 longform project is valid

- **WHEN** a bridge document declares `aspect: "16:9"`, `width: 1920`, `height: 1080`
- **THEN** schema validation passes for a longform project

#### Scenario: Dimensions disagree with the declared aspect

- **WHEN** a document declares `aspect: "9:16"` with `width: 1920` and `height: 1080`
- **THEN** validation fails with a dimension mismatch error

#### Scenario: Duration sum drifts from project.duration_s

- **WHEN** the sum of shot durations is 34.5 while `project.duration_s` is 35.0
- **THEN** validation fails with a duration sum error

### Requirement: Shot entry contract with extended fields

Each shot SHALL include `shot` (sequential from 1), `duration` (number 1–15 in 0.5 steps), `scene`, `scale`, `description`, `prompt`, `motion` (`kind` in still/kenburns/i2v with optional `preset`), `mode` (`hold`), `speaker`, `line`, and `visual`. It MAY include `start`, `end`, `subtitle`, `sfx`, and up to 4 `references` carrying `slot`, `kind`, `id`, `assetId`, plus `still`.

#### Scenario: Split before/after visual is accepted

- **WHEN** a shot has `visual: {"kind": "split", "files": ["before.png", "after.png"], "labels": ["전", "후"]}`
- **THEN** schema validation passes

#### Scenario: Kenburns motion with preset is accepted

- **WHEN** a shot has `motion: {"kind": "kenburns", "preset": "push_in"}`
- **THEN** schema validation passes

#### Scenario: Fractional duration outside the range is rejected

- **WHEN** a shot has duration `3.3`, `0.5`, or `16`
- **THEN** validation fails because duration must be 1–15 in 0.5 steps

#### Scenario: More than four references are rejected

- **WHEN** a shot lists 5 references
- **THEN** schema validation fails

#### Scenario: Non-hold mode is rejected in the zero-cost contract

- **WHEN** a shot declares `mode: "flow"` or `mode: "cut"`
- **THEN** schema validation fails because only local `hold` is allowed

### Requirement: Seven-shot bathroom fixture is the golden sample

The repository SHALL include `fixtures/rabbit_bathroom_7.json` with seven shots of durations 3, 4, 5, 4, 6, 6, 7 (total 35.0 s) at 9:16, 1080×1920, 30 fps. Shot 5 MUST carry a split before/after visual with labels `전`/`후`, shot 4 MUST carry a product composite still, and shot 7 MUST carry the closing CTA line.

#### Scenario: Fixture validates and totals 35 seconds

- **WHEN** the 7-shot fixture is validated
- **THEN** it passes schema and cross-field checks with `project.duration_s = 35.0`

#### Scenario: Fixture expresses product composite and before/after split

- **WHEN** shot 4 and shot 5 of the fixture are inspected
- **THEN** shot 4 has `visual.kind = "still"` with the product still source and shot 5 has `visual.kind = "split"` with labels `["전", "후"]`

### Requirement: Lossless round-trip between bridge and StoryGen project

`scripts/sg_bridge.py` and the backend bridge service SHALL convert a bridge document into a StoryGen v2 project and back without dropping `aspect`, `fps`, `slug`, `brand`, `style_lock`, `character_lock`, `motion`, `subtitle`, `sfx`, `visual`, `still`, or reference `slot`/`id` values, producing mathematically identical canonical JSON.

#### Scenario: Fixture round-trips through project with diff zero

- **WHEN** `fixtures/rabbit_bathroom_7.json` is converted to a StoryGen project and back to a bridge document
- **THEN** canonical JSON comparison reports diff 0

#### Scenario: Edited duration and lock survive round-trip

- **WHEN** an editor changes a shot duration to 2.5 and locks the shot, saves, reloads, and exports the bridge document
- **THEN** duration 2.5 and the lock state are preserved along with all extended fields

### Requirement: CleanShot preserves contract extension fields

The project sanitizer `cleanShot` SHALL accept numeric durations from 1 to 15 in 0.5 steps and preserve the contract extension fields (`motion` object or string, `subtitle`, `sfx`, `visual`, `still`, reference `slot` and `id`) while continuing to reject invalid ids, over-limit references, and untrusted fields.

#### Scenario: Extended fields survive cleanShot

- **WHEN** a shot carrying `subtitle`, `sfx`, `visual`, `still`, `motion` object and reference `slot`/`id` is sanitized
- **THEN** the sanitized shot contains the same extension values

#### Scenario: Invalid duration or reference count is rejected

- **WHEN** a shot has duration 3.3 or 16, or more than 4 references
- **THEN** `cleanShot` throws a validation error

#### Scenario: Untrusted fields are dropped

- **WHEN** an imported shot carries an arbitrary `imageUrl` or unknown key
- **THEN** the sanitized shot omits it

### Requirement: Bridge import and export HTTP endpoints

The backend SHALL expose `POST /api/bridge/import` to turn a bridge document into a StoryGen project, `POST /api/bridge/export` to turn a StoryGen project into a validated bridge document, and `POST /api/bridge/asset/import` to register a data-URI image.

#### Scenario: Import fixture returns a compatible project

- **WHEN** the 7-shot fixture is posted to `/api/bridge/import`
- **THEN** the response contains a version 2 project with 7 storyboard entries, `aspect: "9:16"`, and preserved extended fields

#### Scenario: Export project reproduces the fixture

- **WHEN** the imported project is posted to `/api/bridge/export`
- **THEN** the returned bridge document deep-equals the original fixture

#### Scenario: Invalid contract is rejected with 400

- **WHEN** a bridge document with an unsupported aspect or wrong dimension preset is posted to `/api/bridge/import`
- **THEN** the server responds with HTTP 400 and a Korean error message
