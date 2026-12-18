# Spec Delta

## Purpose

음성·효과음을 **굽기 스킬 레지스트리의 한 스킬**(`voice_studio`)로 붙여, 프로젝트/브리지에서 컷별 음성을 만들고 길이를 실측해 컷과 맞춘 뒤 하나의 `dialogue.wav`와 보고서로 남긴다. 효과음 자산은 라이선스를 요구하고, 음성 트랙은 프로젝트에 남겨 news/cartoon이 재사용한다.

## ADDED Requirements

### Requirement: Voice skill registration

The backend SHALL register a bake skill `voice_studio` (`backend/src/services/bakeSkills/voiceStudio.js`) with `templates: ['voice_studio']`, `label`, `aspects`, `stages`, and the functions `check`, `prepare`, `command`, `collect`. The skill MUST satisfy the Phase 4 skill contract without changing bake orchestration, progress, cancellation, registration, API, or UI code paths.

#### Scenario: The voice skill is selectable by template

- **WHEN** `resolveSkill({ template: 'voice_studio' })` is called with the default registry
- **THEN** it returns the skill with id `voice_studio`, and `GET /api/bake/skills` lists it with its `templates`

#### Scenario: Skill list keeps the render skills

- **WHEN** `listSkills()` is called with the default registry
- **THEN** the ids are `['cartoon', 'news', 'voice_studio']` in registration order

### Requirement: Voice script contract

`prepare` SHALL build a `voice_script_v1` document from a project or a validated `shots_bridge_v1` bridge. Each shot MUST carry `index`, `id`, `speaker`, `text`, `cut_s`, `start_s`, `at_s`, and its WAV target. Shots whose `line` is empty or whose `speaker` is `silent` MUST be marked silent and MUST be excluded from synthesis and from the sync gate.

#### Scenario: A news bridge becomes a voice script

- **WHEN** the 7-shot `fixtures/nasdaq_20261218.bridge.json` is prepared
- **THEN** the script has 7 shots whose `cut_s` equal the bridge `duration`, the first `text` equals the bridge `line`, and `output.dialogue` ends with `voice/dialogue.wav`

#### Scenario: Invalid bridge is rejected

- **WHEN** a bridge with a 16-second cut is prepared
- **THEN** `prepare` throws a Korean error naming `duration` and writes no script

### Requirement: TTS backend adapters

The worker SHALL support three TTS backends: `edge` (Edge TTS CLI), `gptsovits` (local GPT-SoVITS HTTP `/tts` zero-shot), and `command` (an arbitrary existing TTS command template). Every result MUST be normalized to a 48kHz mono PCM WAV before it is measured or assembled.

#### Scenario: Mock command backend produces per-shot audio

- **WHEN** `VOICE_TTS_BACKEND=command` and `VOICE_TTS_CMD` runs a mock that writes a WAV to `{out}`
- **THEN** every speaking shot gets its own WAV under `voice/shots/` and the report lists them with `status: 'ok'`

### Requirement: Backend selection without silent fallback

The backend MUST be chosen from `VOICE_TTS_BACKEND`, then the profile `engine`, then the presence of `VOICE_TTS_CMD` (`command`), `VOICE_GPTSOVITS_URL` (`gptsovits`), and finally `edge`. When the chosen backend is not configured, the skill MUST fail with a Korean error and MUST NOT fall back to another backend.

#### Scenario: Chosen backend without configuration fails

- **WHEN** `VOICE_TTS_BACKEND=gptsovits` is set without a usable reference audio profile
- **THEN** `check` throws a Korean error and no other backend is used

#### Scenario: Missing GPT-SoVITS reference audio is rejected

- **WHEN** a profile with `engine: 'gptsovits'` has no existing `ref_wav`
- **THEN** `check` throws a Korean error naming the reference audio path

### Requirement: Per-cut measured duration

After normalization, the worker SHALL measure each shot's audio duration with ffmpeg and record `measured_s` and `delta_s = measured_s − cut_s` in the shot row and in the report.

#### Scenario: In-band delta passes

- **WHEN** a 3.0-second cut is synthesized to 3.1 seconds (delta +0.1)
- **THEN** `V2_sync.ok` is true and the shot row keeps `measured_s: 3.1`

### Requirement: Sync band gate and guidance

A delta outside `[-0.5, +0.3]` seconds MUST fail the run. A delta above `+0.3` seconds MUST report that the sentence should be split into two and regenerated; a delta below `-0.5` seconds MUST report that the line should be lengthened or the cut shortened.

#### Scenario: Overlong audio fails with a split instruction

- **WHEN** a 3.0-second cut is synthesized to 3.5 seconds (delta +0.5)
- **THEN** the run fails, the message names cut 3 and both durations and says to split the sentence, `V2_sync.failed[0].resolution` is `split_sentence`, and no `dialogue.wav` is written

#### Scenario: Short audio fails with a tighten instruction

- **WHEN** a 3.0-second cut is synthesized to 2.3 seconds (delta −0.7)
- **THEN** the run fails and the message says to lengthen the line or shorten the cut

### Requirement: No reverse speed compression

The worker MUST NOT apply reverse speed compression (`atempo` or `asetrate`) to fit audio into a cut. Length is corrected only by splitting a sentence or by changing the cut.

#### Scenario: No speed compression is used

- **WHEN** the worker builds any TTS or mixing command for an overlength shot
- **THEN** none of the spawned arguments contains `atempo` or `asetrate`

### Requirement: Local and CC0 sound effect license gate

The worker SHALL resolve `shots[].sfx` ids against `sfx_library.json` and emit mixing metadata events `{shot, index, id, file, at_s, gain_db, license, attribution}`. An asset MUST be blocked (excluded, not used) when its license is missing, is non-commercial (`cc-by-nc`/`nc`), is unknown, when the id is absent from the library, or when the file does not exist. A `cc-by` asset without `attribution` MUST be blocked. Blocked assets MUST be listed with a Korean reason and MUST NOT fail the run.

#### Scenario: CC0 and local assets become events

- **WHEN** a shot lists `sfx: ['whoosh', 'pop']` and the library has `whoosh` as `cc0` and `pop` as `local`
- **THEN** `sfx.events` has two entries with resolved files and licenses and `V3_sfx_license.blocked` is 0

#### Scenario: Non-commercial asset is blocked

- **WHEN** a shot lists `sfx: ['music_bed']` and the library marks it `cc-by-nc`
- **THEN** the asset appears in `sfx.blocked` with a Korean reason, no event references it, and the run still succeeds

#### Scenario: Missing license is blocked

- **WHEN** a library item has no `license` field
- **THEN** it is blocked with the reason that the license is not recorded

### Requirement: Voice track registration

When `collect` returns an `audioPath`, `bake` SHALL store the WAV as an audio asset, save `stories.voice` with `{ url, file, kind: 'voice', skill: 'voice_studio', bytes, duration_s, backend, shots, sfx, gates, report }`, and finish the progress job `done`. It MUST NOT register a video entry for a voice run.

#### Scenario: A voice bake registers a voice track

- **WHEN** `POST /api/projects/:id/bake` runs with `template: 'voice_studio'` and the mock TTS/ffmpeg produce an in-band WAV
- **THEN** the run finishes `done`, the project has `voice.file` ending with `.wav`, the asset file exists under `data/assets`, and `videos` is unchanged

#### Scenario: A failed sync gate registers nothing

- **WHEN** the same bake produces one overlength shot
- **THEN** the run finishes `error` with the split instruction, and the project `voice` stays empty

### Requirement: Report contract

The worker SHALL write `voice_report_v1` with the gates `V1_synth`, `V2_sync`, `V3_sfx_license`, `V4_peak`, `V5_format`, and the reserved `V6_asr` (`ok: null`). `collect` MUST read that report and MUST return `ok:false` with a Korean message when the report is missing or when `V1`/`V2`/`V5` fail.

#### Scenario: Missing report fails collection

- **WHEN** `collect` is called with a manifest whose report file does not exist
- **THEN** it returns `ok:false` and the error names the report path

#### Scenario: Peak above minus one dBFS only warns

- **WHEN** the assembled dialogue peaks at −0.4 dBFS
- **THEN** `V4_peak.ok` is true, the run succeeds, and a warning records the peak

### Requirement: Pre-voice contract for news and cartoon

`voiceStudio.voiceTrackFor(project)` SHALL normalize `stories.voice` to `{ file, path, url, duration_s, shots, sfx }`. The news props builder MUST set `audio` to `{ file: 'voice_<slug>/dialogue.wav', url, muted: false, duration_s }` and stage the WAV under the Remotion `public/voice_<slug>/` folder when the project has a voice track, and MUST keep `{ file: null, muted: true }` otherwise.

#### Scenario: News props carry the voice track

- **WHEN** a news project with a registered voice track is prepared
- **THEN** `props.audio.muted` is false, `props.audio.file` starts with `voice_`, and the staged WAV exists under `remotion/public/`

#### Scenario: News props stay muted without a track

- **WHEN** a news project without `voice` is prepared
- **THEN** `props.audio` is `{ file: null, muted: true }`
