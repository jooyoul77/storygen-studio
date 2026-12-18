# Spec Delta

## Purpose

굽기(완제품 렌더)를 **확장 가능한 스킬 레지스트리**로 분리하고, 렌더러가 남긴 정상 MP4를 게이트 경고 때문에 잃지 않도록 등록 규칙을 정의한다. `cartoon`(sian)과 `news`(Remotion 뉴스판)가 같은 굽기·진행률·취소·등록 경로를 쓰고, 후속 스킬은 등록만으로 붙는다.

## ADDED Requirements

### Requirement: Skill registry contract

The backend SHALL provide a bake skill registry in `backend/src/services/bakeSkills/`. Each skill declares `id`, `label`, `templates`, `aspects`, optional `stages`, and the functions `check`, `prepare`, `command`, `collect`. `registerSkill(skill)` MUST reject an invalid id, a duplicate id, or a missing required function with a Korean error.

#### Scenario: Invalid and duplicate skills are rejected

- **WHEN** a skill with id `Bad Id`, a duplicate `cartoon`, or a missing `collect` is registered
- **THEN** registration throws a Korean error and the registry keeps its previous entries

### Requirement: Skill resolution by template

`resolveSkill({ template, skillId })` SHALL return the skill named by `skillId`. Without it, it MUST return the first registered skill whose `templates` contains the template, and MUST treat an absent template as `cartoon`.

#### Scenario: Default template resolves to the cartoon skill

- **WHEN** `resolveSkill({})` is called with the default registry
- **THEN** it returns the skill with id `cartoon`, and `resolveSkill({ template: 'news' })` returns `news`

#### Scenario: Unknown template is rejected

- **WHEN** `resolveSkill({ template: '3d' })` is called while no skill declares that template
- **THEN** it throws an error whose message names `3d` and the available skill ids

### Requirement: Bake runs the selected skill

`POST /api/projects/:id/bake` SHALL resolve the skill from the request `template`/`skill`, then the saved project `template`, then `cartoon`. It MUST run the skill's `check` before starting, create the progress job with the skill's stages (`export`/`render`/`register` by default), call `prepare`+`write`, spawn the skill's `command`, and finish through `collect`. The registered video entry SHALL record the skill id in `skill`.

#### Scenario: News project bakes through the news skill

- **WHEN** a project saved with `template: 'news'` is baked and the news renderer writes an MP4 and exits 0
- **THEN** the progress job uses kind `bake` and finishes `done`, and the project `videos` entry has `skill: 'news'`

#### Scenario: Skill check failure is reported before any render

- **WHEN** the selected skill's `check` throws because the short-maker installation is incomplete
- **THEN** the bake endpoint responds HTTP 400 with the Korean message and no progress job is created

### Requirement: Cancelling a bake stops the skill process

Cancelling the progress job of a running bake MUST stop the process spawned by the skill and MUST NOT register a video, whatever skill produced it.

#### Scenario: Cancelled news bake registers nothing

- **WHEN** a news bake is cancelled while the renderer is still running
- **THEN** the progress job and the run become `canceled`, the renderer process exits, and no `bake_` video is added

### Requirement: Skill catalog endpoint

The backend SHALL expose `GET /api/bake/skills` returning `{ skills: [{ id, label, templates, aspects, ready, reason }] }`, where `ready` reflects the skill's `check` result and `reason` carries its Korean message when not ready.

#### Scenario: Catalog lists cartoon and news

- **WHEN** a client gets `/api/bake/skills` with no short-maker configured
- **THEN** the response lists `cartoon` and `news` with `ready: false` and a Korean `reason`

### Requirement: Tolerant registration of a produced MP4

When the renderer exits non-zero but its report has `files.video` with a non-zero size and `G3_audio`/`G4_format` are not failing, the bake MUST register the MP4 and record every failed gate as a Korean warning. A missing or empty video, a failing audio/format gate, or a report with only `G0_render` MUST fail the bake without registering.

#### Scenario: Duration-only gate failure still registers the video

- **WHEN** the renderer exits 3 with a report where `G2_duration` failed (actual 59.93, expect 65.0), `G3_audio`/`G4_format` passed, and `files.video` exists
- **THEN** the job finishes `done`, the project `videos` gains the MP4, and `run.warnings` names `59.93` and `65`

#### Scenario: Missing video is not registered

- **WHEN** the renderer exits 3 with a report whose `files.video` path does not exist or is empty
- **THEN** the job finishes `error`, no `bake_` video is registered, and the error names the exit code

#### Scenario: Broken audio or format is not registered

- **WHEN** the report shows `G3_audio.ok === false` or `G4_format.ok === false` while a video file exists
- **THEN** the job finishes `error` and no video is registered

### Requirement: Bake report is located deterministically

The sian export SHALL pass `--json-out <renderDir>/<slug>_report.json` and record the same path in `manifest.files.report`. Report reading MUST tolerate a missing or unparsable file by returning null without aborting the bake.

#### Scenario: Manifest carries the report path

- **WHEN** a sian bundle is built for a project
- **THEN** `manifest.files.report` equals `<renderDir>/<slug>_report.json` and `--json-out` is present in the command args

### Requirement: Workspace renderer selection

The frontend workspace SHALL let the user pick the bake template (`카툰(sian)` / `뉴스(Remotion)`), persist it with the project, and send it with the bake request. The results list MUST label a news-rendered video as `완제품(뉴스)`.

#### Scenario: Selected template is sent with the bake

- **WHEN** the user selects `뉴스(Remotion)` and presses `완제품 굽기`
- **THEN** the request body contains `template: 'news'` and the project is saved with that template

### Requirement: Skill extension protocol

Adding a render skill MUST require only a module under `bakeSkills/` satisfying the skill contract, its registration in `bakeSkills/index.js`, and a new `templates` value. Bake orchestration, progress, cancellation, registration, API, and UI paths MUST NOT need changes, and the design document SHALL document the protocol.

#### Scenario: A future skill is selectable by template

- **WHEN** a test registers a stub skill with `templates: ['3d']` in an isolated registry and resolves `{ template: '3d' }`
- **THEN** the stub skill is selected without changing any other bake code
