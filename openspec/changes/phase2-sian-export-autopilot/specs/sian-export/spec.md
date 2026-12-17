# Spec Delta

## Purpose

StoryGen 프로젝트(또는 `shots.bridge.json`)를 `short-maker/scripts/sian_to_video.py`가 바로 소비하는 입력 3종(`shots.json`, `text-overlays.json`, `visuals.json`)과 에셋 경로 매핑·실행 명령이 담긴 `export-manifest.json`으로 내보내는 기능을 정의한다.

## ADDED Requirements

### Requirement: Export-sian document bundle from project or bridge

The backend SHALL convert a StoryGen project or a validated `shots.bridge.json` document into `shots.json`, `text-overlays.json`, and `visuals.json` consumable by `sian_to_video.py`. The conversion MUST be identical for a project and its exported bridge form, and each shot MUST carry sequential ids `shot_01`…, cumulative `start`/`end` seconds, `duration`, `beat`, `framing`, `motion` camera preset, `subject`, `vo`, and `sfx`.

#### Scenario: Seven-shot fixture exports shots and overlays

- **WHEN** the `fixtures/rabbit_bathroom_7.json` bridge is exported
- **THEN** `shots.json` has 7 shots `shot_01`…`shot_07` with cumulative starts 0, 3, 7, 12, 16, 22, 28 and ends ending at 35.0, and `text-overlays.json` has 7 overlays whose `content` matches each shot subtitle text

#### Scenario: Overlay timing stays inside the shot

- **WHEN** a shot spans 3.0–7.0 seconds with a subtitle
- **THEN** its overlay has `enter.at` ≥ 3.0 and `exit.at` ≤ 7.0 and `exit.at` > `enter.at`

#### Scenario: Split visual maps to a split entry with labels

- **WHEN** the fifth fixture shot has `visual.kind: "split"` with labels `["전","후"]`
- **THEN** `visuals.json` entry `shot_05` contains a `split` array of two paths and `labels: ["전","후"]`

#### Scenario: Motion presets map to sian camera names

- **WHEN** a shot has `motion: {kind: "kenburns", preset: "shake"}` or `{kind: "i2v"}`
- **THEN** its visuals entry has `camera: "handheld"` for shake and an `i2v_prompt` field for the i2v shot

### Requirement: Asset path resolution and manifest

The exporter SHALL resolve referenced assets in order: explicit `assetPaths`, the StoryGen data assets directory, and a SHA-256 hash index of the `studio_kit` directory. Paths inside `SHORT_MAKER_DIR` MUST be emitted relative to it with `/` separators; other existing paths MUST be emitted as absolute `/` normalized paths. Unresolved inputs MUST be listed in `manifest.unresolved`.

#### Scenario: Studio kit hashes resolve to kit-relative paths

- **WHEN** the fixture is exported with `SHORT_MAKER_DIR` pointing at a short-maker checkout and no explicit `assetPaths`
- **THEN** the mini rabbit still resolves to `assets/studio_kit/characters/mini_rabbit/sheet.png` with `source: "studio_kit"` and `exists: true`

#### Scenario: Missing asset is recorded instead of failing silently

- **WHEN** a shot references an assetId that exists in neither the data directory nor the studio kit index
- **THEN** the export still succeeds and `manifest.unresolved` contains that assetId

### Requirement: Export-sian API writes files and returns the command

The backend SHALL expose `POST /api/bridge/export-sian` accepting `{ project }`, `{ bridge }`, or `{ projectId }`. It MUST write the four export files under `SIAN_EXPORT_DIR/<slug>/` unless `write: false`, and the manifest `command` MUST carry `sian_to_video.py` with `--shots`, `--overlays`, `--visuals`, `--out-dir`, `--width`, `--height`, `--fps`, `--motion`, and `--max-i2v` matching the project.

#### Scenario: API export for 9:16 returns 1080×1920 command

- **WHEN** a client posts the imported fixture project to `/api/bridge/export-sian`
- **THEN** the response is HTTP 200 with `manifest.files` paths that exist on disk and `manifest.command.args` containing `--width 1080 --height 1920 --fps 30`

#### Scenario: Custom outDir stays inside the export root

- **WHEN** a client passes an `outDir` outside `SIAN_EXPORT_DIR`
- **THEN** the response is HTTP 400 with a Korean error message and nothing is written

#### Scenario: Invalid input is rejected

- **WHEN** a client posts neither a valid project nor a valid bridge
- **THEN** the response is HTTP 400 with a Korean error message

#### Scenario: Exported files pass sian dry-run

- **WHEN** `sian_to_video.py --shots … --overlays … --visuals … --dry-run` runs on exported fixture files with split files supplied via `assetPaths`
- **THEN** the command exits 0 and its JSON reports `ok: true` with an empty `missing` list

### Requirement: CLI export script

The repository SHALL provide `backend/scripts/exportSian.js` that accepts a bridge or StoryGen project JSON file path, `--out`, `--kit`, `--short-maker`, and repeatable `--asset <name>=<path>` overrides, writes the same bundle, and prints the manifest JSON including the runnable command.

#### Scenario: CLI writes bundle from a bridge file

- **WHEN** the CLI runs with `fixtures/rabbit_bathroom_7.json` and `--out <tempdir>`
- **THEN** it exits 0 and `<tempdir>/shots.json`, `text-overlays.json`, `visuals.json`, and `export-manifest.json` exist

### Requirement: Frontend export button

The project header SHALL show a "완제품 영상 내보내기" button that saves the project, calls the export-sian API, and shows the export directory, files, runnable command, and unresolved asset warnings in a modal.

#### Scenario: Export button surfaces the command

- **WHEN** the user presses "완제품 영상 내보내기"
- **THEN** the modal displays the output directory and the `sian_to_video.py` command with a copy action
