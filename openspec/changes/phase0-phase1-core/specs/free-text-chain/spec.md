# Spec Delta

## Purpose

Ollama·유료 모델 없이 0원 무료 텍스트 API 체인(Groq, NVIDIA, K-EXAONE)을 Python subprocess로 호출하고 실패 시 manual 편집으로 폴백하는 계약을 정의한다.

## ADDED Requirements

### Requirement: Python subprocess text chain with JSON stdout

When `LLM_PROVIDER=free_chain`, the backend SHALL invoke `scripts/free_llm_chain.py` as a subprocess with a JSON request on stdin and SHALL parse only JSON from stdout while treating stderr as logs. The chain MUST run with a per-provider timeout of 30–60 seconds (configurable), and every result MUST record the provider, model, schema version, and prompt.

#### Scenario: Successful chain result feeds storyboard validation

- **WHEN** the subprocess returns `{ok: true, provider: "groq", model: "openai/gpt-oss-120b", schemaVersion: "1", parsed: {...}}`
- **THEN** storyboard generation consumes `parsed`, validates it, and records provider/model/schemaVersion

#### Scenario: Malformed stdout is treated as failure

- **WHEN** the subprocess prints non-JSON text on stdout or exits non-zero without valid JSON
- **THEN** the service raises a chain error instead of returning partial data

#### Scenario: Timeout kills the subprocess

- **WHEN** a provider call exceeds the configured timeout
- **THEN** the subprocess is terminated and the error is reported to the caller

### Requirement: Provider order and regex JSON extraction

The free chain SHALL try providers in order Groq, NVIDIA NIM, then K-EXAONE, skipping providers without an API key. Providers that reject `response_format` MUST be retried once without the field, and responses that wrap JSON in code fences, reasoning tags, or prose MUST be parsed by extracting the first balanced JSON object/array via regex-based extraction.

#### Scenario: Fenced JSON is extracted

- **WHEN** a model returns a fenced block or prose surrounding a JSON object
- **THEN** the extractor returns the parsed JSON object

#### Scenario: K-EXAONE response_format rejection retries without the field

- **WHEN** K-EXAONE responds HTTP 400 mentioning `response_format`
- **THEN** the provider is retried once without `response_format` and the JSON is extracted by regex

#### Scenario: Missing keys are skipped and all-failure is reported

- **WHEN** no provider key exists or every provider fails
- **THEN** the chain returns `ok: false` with a list of provider attempts and errors, and performs no further network call

### Requirement: Manual fallback on chain failure

When the free chain fails or is unavailable, storyboard generation SHALL fall back to local `director.manual` when the input script has one line per requested shot, preserving authored order, speakers, and lines. If the script cannot be split per shot, the API MUST return an error without inventing content. Requests with `manual: true` MUST never invoke the subprocess.

#### Scenario: Line-per-shot script falls back to manual mode

- **WHEN** the free chain throws and the script has exactly `shotCount` lines
- **THEN** the response contains the manual storyboard with `fallback: "manual"` and preserved speakers and lines

#### Scenario: Prose script fails honestly

- **WHEN** the free chain throws and the script cannot be split into `shotCount` lines
- **THEN** the API responds 502 with the chain error and invents no shots

#### Scenario: Explicit manual request skips the chain

- **WHEN** the request sets `manual: true`
- **THEN** the storyboard is created locally and the Python subprocess is never started
