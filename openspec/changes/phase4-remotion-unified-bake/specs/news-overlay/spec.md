# Spec Delta

## Purpose

표준 브리지(`shots_bridge_v1`)에 뉴스판 메타(`template`, `news` 블록)를 하위 호환으로 추가하고, 그 메타를 Remotion 뉴스판 입력(`storygen_news_props_v1`)과 렌더 명령으로 옮기는 계약을 정의한다.

## ADDED Requirements

### Requirement: News template field

The bridge document SHALL accept `project.template` with value `cartoon` or `news`, where an absent value means `cartoon`. Documents without the field MUST remain valid and unchanged.

#### Scenario: Existing cartoon fixture stays valid

- **WHEN** `fixtures/rabbit_bathroom_7.json` is validated and round-tripped
- **THEN** validation returns no errors and the canonical round-trip diff remains 0

### Requirement: News metadata blocks

The bridge SHALL accept an optional `project.news` object (`brand`, `kicker`, `headline`, `ticker` up to 8 items, `source`) and an optional `shots[].news` object (`headline`, `chiron`, `stats` up to 4, `chart`, `photo`). `news` blocks MUST be rejected when `project.template` is not `news`, and `template: 'news'` MUST be rejected when neither project nor shot news exists.

#### Scenario: News metadata round-trips

- **WHEN** a bridge with `template: 'news'` and news blocks is converted to a project and back
- **THEN** `template`, `project.news`, and every `shots[].news` survive unchanged

#### Scenario: News blocks under the cartoon template are rejected

- **WHEN** a document with `template: 'cartoon'` contains a `shots[].news` block
- **THEN** validation returns an error naming `template` and `news`

### Requirement: News block field limits

`stats[]` items SHALL carry `label` (max 20), `value` (max 24), optional `delta` (max 12), and optional `tone` (`up`, `down`, `flat`). `chart` SHALL carry `kind` (`line` or `bar`), `title` (max 40), optional `unit`, optional `source`, and `series` with 2 to 24 finite numeric points. Out-of-range counts, unknown enums, and non-finite values MUST be rejected with a Korean error.

#### Scenario: Too many stat cards are rejected

- **WHEN** a shot declares 5 stat cards
- **THEN** validation fails with a message naming `stats`

#### Scenario: Chart series needs at least two points

- **WHEN** a shot chart has a single series point
- **THEN** validation fails with a message naming `series`

### Requirement: Nasdaq fixture carries news metadata

`fixtures/nasdaq_20261218.bridge.json` SHALL declare `template: 'news'` with a project headline, kicker, brand ticker items, and per-shot news blocks: index number cards on the hook, a VIX line chart, a real-photo strip marked `photo: 'real'`, and the CTA cut. Every number used MUST already appear in the fixture text.

#### Scenario: Fixture validates in both validators

- **WHEN** `python3 scripts/sg_bridge.py validate fixtures/nasdaq_20261218.bridge.json` and the JS `validateBridge` run on the same file
- **THEN** both return no errors and the fixture round-trips with diff 0

### Requirement: News props document

The news skill SHALL build a `storygen_news_props_v1` document with `schema`, `generatedAt`, `template`, `renderer { entry, composition, propsFile, cwd }`, `format` (width, height, fps, frames, duration, aspect, transition frames), project text, `palette`, `layout` pixel rectangles, `shots[]`, `assets`, `audio`, and `warnings`. It MUST be valid against `docs/specs/news_props_v1.schema.json`.

#### Scenario: Nasdaq bridge produces a complete news props document

- **WHEN** the news skill prepares the Nasdaq bridge
- **THEN** the props have 7 shots whose `frames` tile the timeline, the hook shot carries the index stat cards, the VIX shot carries a line chart with 2+ points, the photo strip shot has `photo: 'real'`, and `renderer.composition` is `StoryGenNews`

### Requirement: News render command

The news skill SHALL run `remotion render <entry> <composition> <renderDir>/<slug>.mp4 --props=<propsFile> --concurrency=<NEWS_CONCURRENCY|50%> --muted` with `cwd` at `SHORT_MAKER_DIR/studio/fusion/remotion`, using `REMOTION_BIN` when set. `check` MUST require `SHORT_MAKER_DIR`, the remotion `package.json`, and `src/index.ts`.

#### Scenario: Render command targets the Remotion project

- **WHEN** the news skill prepares a project and builds its command
- **THEN** the args start with `remotion render`, name the entry and `StoryGenNews`, pass `--props=` pointing at the written props file, and `cwd` ends with `studio/fusion/remotion`

#### Scenario: Missing remotion project is reported in Korean

- **WHEN** `SHORT_MAKER_DIR` has no `studio/fusion/remotion/package.json`
- **THEN** `check` throws a Korean error naming `studio/fusion/remotion`

#### Scenario: Missing composition is reported before rendering

- **WHEN** `src/Root.tsx` exists but does not declare the requested composition
- **THEN** `check` throws a Korean error naming the composition and the composition contract document

### Requirement: Composition contract is documented

`docs/specs/news_composition_contract.md` SHALL document the `StoryGenNews` composition short-maker must register: id, dimensions, fps, props schema, element names, and the `--muted` audio contract.

#### Scenario: Contract names the required composition

- **WHEN** the document is read
- **THEN** it states the composition id `StoryGenNews`, accepts 1080×1920 and 1920×1080, and points at `docs/specs/news_props_v1.schema.json`
