# Spec Delta

## Purpose

RTX 4070 12GB에서 이미지 생성과 Wan2.2 i2v가 VRAM을 다투지 않도록 ComfyUI 작업을 이미지 전 컷 → i2v 전 컷 순차 배치로 강제하고, 실패 컷 폴백과 워크플로 비율 슬롯을 정의한다.

## ADDED Requirements

### Requirement: Sequential GPU batch order for 12GB VRAM

The ComfyUI batch planner SHALL produce two ordered phases: all image generations first, then all i2v generations. Execution MUST run with concurrency 1, MUST NOT start any i2v job before every image job has completed, and MUST honor a `maxI2v` cap that limits the number of i2v jobs.

#### Scenario: All images run before any i2v

- **WHEN** seven shots are planned with image and i2v work
- **THEN** the plan has an `images` phase with 7 items followed by an `i2v` phase, and the runner finishes the last image before starting the first i2v

#### Scenario: Concurrency never exceeds one

- **WHEN** the batch runner executes image and i2v handlers
- **THEN** the observed peak concurrent handler calls is 1

#### Scenario: maxI2v limits i2v jobs

- **WHEN** `maxI2v` is 1 and five shots are i2v-eligible
- **THEN** exactly one i2v job is planned and executed

### Requirement: i2v failure falls back to zoompan still

If an i2v generation fails for a shot, the batch MUST mark that shot with `fallback: "zoompan"` and continue processing the remaining i2v jobs. Image failures MUST mark the shot as failed and exclude it from i2v work without aborting other shots.

#### Scenario: Failed i2v is marked zoompan and batch continues

- **WHEN** the i2v handler throws for shot index 1 of three planned i2v jobs
- **THEN** shot 1 records `fallback: "zoompan"`, and the remaining i2v jobs still execute

#### Scenario: Failed image excludes its i2v job

- **WHEN** the image handler fails for a shot whose motion is i2v
- **THEN** the shot is recorded as failed and no i2v job is planned for it

### Requirement: Aspect slots in ComfyUI workflow templates

The ComfyUI image client SHALL substitute optional `{{aspect}}`, `{{width}}`, and `{{height}}` placeholders in API-format workflow templates using the selected project aspect preset, and SHALL allow configuring the request/poll timeout via `COMFYUI_TIMEOUT_MS`. Existing `{{prompt}}`, `{{seed}}`, and `{{imageN}}` substitution MUST keep working.

#### Scenario: Aspect placeholders are substituted

- **WHEN** a workflow contains `{{aspect}}`, `{{width}}`, and `{{height}}` for a 9:16 project
- **THEN** they resolve to `9:16`, `1080`, and `1920`

#### Scenario: Templates without aspect placeholders still work

- **WHEN** a workflow has only `{{prompt}}` and optional `{{seed}}`
- **THEN** generation succeeds without requiring aspect placeholders

#### Scenario: Poll progress is reported

- **WHEN** the client waits for a ComfyUI history result
- **THEN** an optional progress callback receives attempt and max-attempt counts for the waiting shot
