# Design: phase5-voice-studio-plugin

## Context

- Phase 4의 `bakeSkills/registry.js`가 `check`·`prepare`·`command`·`collect` 계약과 `templates` 선택을 정의했고, `bake.js`는 스킬이 돌려준 `videoPath`를 MP4로 등록한다. `stories`에는 `template`·`news` JSON 컬럼이 이미 있다.
- 뉴스판 입력 `storygen_news_props_v1`의 `audio`는 `{ file: null, muted: true }`이고, Remotion 렌더 명령에는 `--muted`가 붙는다. 뉴스 컴포지션(`StoryGenNews`)은 short-maker 쪽 후속 작업이다.
- 기존 음성 경로 `backend/src/services/speech.js`의 `dub()`는 컷보다 긴 음성을 `atempo`(최대 1.4배)로 압축한다. 12-18 오디오 자문 3곳은 "역방향 압축 금지"로 일치했고, 주열님이 실제로 잡아낸 음색 변형의 원인이다.
- 오디오 자문 판정: TTS는 `edge`로 시작해 `gptsovits` zero-shot으로 교체, 효과음은 무료 샘플+라이선스 DB, 게이트는 생성 성공·재인식 CER·길이·피크·라이선스.
- 통합 자문 판정: 음성을 **길이의 정본**으로 먼저 고정하고, 어댑터는 `manifest`로 무엇을 먹고 버렸는지 증명하며, 실패 시 자동 잘라내기·자동 폴백 없이 멈춘다.

## Goals / Non-Goals

**Goals:**

- `voice_studio` 스킬 하나로 프로젝트/브리지 → 컷별 음성 → 이어 붙인 `dialogue.wav` + `voice_report.json`까지 GPU·유료 API 없이 완주한다.
- 컷별 `measured_s`를 실측하고 `[-0.5, +0.3]`초 싱크 게이트로 **조용한 열화 없이** 멈춘다.
- 효과음 자산마다 라이선스를 요구하고, 미기록·비상업 자산은 쓰지 않는다.
- 음성 트랙을 프로젝트에 남겨 news/cartoon이 같은 컷 길이·오디오를 재사용한다.
- 기존 118개 테스트와 Phase 4 게이트를 깨지 않는다.

**Non-Goals:**

- short-maker 수정, `sian_to_video.py`의 음성 소비 구현, GPT-SoVITS·Edge TTS 실제 설치와 참조 음성 녹음.
- 실제 효과음 믹싱(ffmpeg `amix` 실행). Phase 5는 **믹싱 메타**까지만 낸다.
- 발음 재인식(faster-whisper CER) 자동 검수. 게이트 슬롯(`V6_asr`)만 비워 두고 값은 `null`.
- 프론트엔드 음성 버튼, 유료 API, 유튜브 업로드·외부 공개.

## Decisions

### D1. 스킬 등록과 실행 경로

```
voiceStudio = {
  id: 'voice_studio',
  label: '음성·효과음(voice_studio)',
  templates: ['voice_studio'],
  aspects: ['9:16', '16:9'],
  stages: [
    { id: 'export', label: '음성 대본', weight: 10 },
    { id: 'render', label: 'TTS 합성', weight: 80 },
    { id: 'register', label: '음성 트랙 등록', weight: 10 },
  ],
  check, prepare, command, collect,
}
```

- `bakeSkills/index.js`의 기존 루프(`for (const skill of [cartoon, news])`)에 `voiceStudio`를 더해 등록한다. 굽기·진행률·취소·API는 손대지 않는다.
- `check(ctx)`는 **SHORT_MAKER_DIR를 요구하지 않는다**(음성은 단독으로 돈다). 대신 TTS 백엔드 설정을 점검한다.
  - `edge`: `VOICE_EDGE_TTS_BIN`(기본 `edge-tts`) 사용, 설치 확인은 실행 전 경고로 남긴다(플랫폼별 실행 파일 탐색을 흉내내지 않는다).
  - `gptsovits`: `VOICE_GPTSOVITS_URL`(기본 `http://127.0.0.1:9880/tts`)이 있어야 하고, 참조 음성(`ref_wav`)이 실제 파일이어야 한다. 없으면 한국어 오류.
  - `command`: `VOICE_TTS_CMD`가 있어야 한다. 없으면 한국어 오류.
  - 백엔드 결정 순서: `VOICE_TTS_BACKEND` > 프로필 `engine` > (`VOICE_TTS_CMD` 있으면 `command`) > (`VOICE_GPTSOVITS_URL` 있으면 `gptsovits`) > `edge`.
- `command(manifest, ctx)`는 자기 자신을 워커로 띄운다: `process.execPath <voiceStudio.js> --run <script.json>`. 워커는 `require.main === module`일 때만 돈다(테스트에서 모듈로 불러도 부작용 없음). 이렇게 하면 Windows/POSIX에서 별도 실행 파일 없이 굽기 프로세스·취소(`taskkill /T`)·로그 경로를 Phase 4 그대로 탄다.
- 워커는 요약 한 줄 `RESULT {ok, audio, duration, gates, bytes}`를 출력하고, 실패면 종료 코드 3을 돌려준다(`bake.js`가 로그 마지막 줄과 함께 한국어 오류로 표면화).

### D2. `voice_script_v1` (prepare가 쓰는 입력)

```jsonc
{
  "schema": "voice_script_v1",
  "generatedAt": "2026-12-18T...",
  "project": { "id": "...", "title": "...", "slug": "...", "aspect": "9:16", "template": "news", "duration_s": 65.0 },
  "backend": "edge",
  "sample_rate": 48000,
  "lead_s": 0.15,                    // 컷 시작 뒤 첫 발성까지 여백
  "profiles": { "narrator": { "engine": "edge", "voice": "ko-KR-SunHiNeural", "speed": 1.0,
                              "ref_wav": null, "ref_text": null, "license": "n/a" } },
  "shots": [
    { "index": 0, "id": "shot_01", "speaker": "narrator", "text": "...",
      "cut_s": 13.0, "start_s": 0.0, "at_s": 0.15,
      "sfx": ["whoosh"],
      "wav": "<outDir>/voice/shots/shot_01.wav" }
  ],
  "sfx_library": "<sfx_library.json 경로 또는 null>",
  "output": { "dialogue": "<outDir>/voice/dialogue.wav",
              "report": "<outDir>/voice_report.json",
              "shotsDir": "<outDir>/voice/shots" },
  "warnings": []
}
```

- 입력은 `project`(StoryGen 저장 행) 또는 `bridge`(`shots_bridge_v1`)다. 브리지는 `validateBridge`를 통과해야 하고, 컷 `duration`을 `cut_s`로 쓴다. `projectToBridge`로 정규화하므로 어느 쪽이든 같은 샷 행이 나온다.
- `text`는 `shot.line`, `speaker`는 `shot.speaker`(기본 `narrator`), `sfx`는 `shot.sfx`(문자열 배열, 최대 8)다.
- `line`이 비었거나 `speaker === 'silent'`인 컷은 **무음 컷**으로 표시하고 합성·싱크 게이트에서 제외한다(대신 `status: 'silent'`).
- 프로필: `project.voice.profiles` > `VOICE_PROFILES` 파일 > `<SHORT_MAKER_DIR>/audio_studio/config/voice_profiles.json` > 내장 기본값(`narrator` = edge/`ko-KR-SunHiNeural`). 컷별 화자 이름이 프로필에 없으면 `default`(또는 `narrator`)로 떨어지고 경고를 남긴다.
- 출력 폴더 기본값은 `SIAN_EXPORT_DIR/<slug>_voice`(news 스킬과 같은 규칙).

### D3. TTS 어댑터 3종

| 백엔드 | 실행 | 필요한 것 | 실패 시 |
|---|---|---|---|
| `edge` | `edge-tts --voice <voice> --text <text> --write-media <tmp.mp3>` → ffmpeg 정규화 | `edge-tts` 설치(파이썬 패키지) | 한국어 오류, 다른 백엔드 자동 폴백 없음 |
| `gptsovits` | `POST <VOICE_GPTSOVITS_URL>` JSON `{text, text_lang:'ko', ref_audio_path, prompt_text, prompt_lang:'ko', media_type:'wav'}` → 응답 바이트를 WAV로 저장 | 로컬 GPT-SoVITS API(`api_v2.py`) 실행, 참조 WAV | HTTP 상태·본문 앞부분을 담은 한국어 오류 |
| `command` | `VOICE_TTS_CMD` 템플릿을 `spawn(..., {shell:true})`로 실행. 치환: `{out}`(원본 출력 경로), `{text_file}`(대사 UTF-8 파일), `{voice}`, `{speaker}`, `{index}`, `{speed}` | 임의의 기존 TTS(`say`, `espeak`, 사내 스크립트) | 종료 코드 + 마지막 출력 |

- 모든 백엔드의 결과는 ffmpeg로 `-ar 48000 -ac 1 -c:a pcm_s16le` WAV로 정규화한 뒤 실측한다. 그래야 `measured_s`·피크·이어 붙이기가 같은 단위를 쓴다.
- 속도는 백엔드 고유 옵션으로만 준다(`edge --rate=+0%`, GPT-SoVITS `speed_factor`). **합성 후 `atempo`/`asetrate` 압축은 쓰지 않는다** — 길이를 맞추는 수단은 문장 분할과 컷 조정뿐이다.
- ffmpeg 실행 파일은 `VOICE_FFMPEG_BIN` > `FFMPEG_PATH` > `ffmpeg-static` > `ffmpeg` 순으로 찾는다. 테스트는 `VOICE_FFMPEG_BIN`에 mock을 꽂는다.

### D4. 실측과 싱크 게이트 `V2_sync`

- 컷마다 ffmpeg `-hide_banner -i <wav> -f null -`의 `Duration:` 줄을 파싱해 `measured_s`(소수 2자리)를 낸다.
- `delta_s = measured_s − cut_s`.
- 판정: `-0.5 ≤ delta_s ≤ +0.3` → `ok`. 벗어나면 `fail`이고 사유를 둘로 나눈다.
  - `delta_s > +0.3`: `"컷 3: 음성이 컷보다 0.5초 깁니다 (측정 3.5초 / 컷 3.0초) — 문장을 2개로 나눠 다시 생성하거나 컷을 늘리세요 (배속 압축 금지)"`, `resolution: 'split_sentence'`
  - `delta_s < -0.5`: `"컷 5: 음성이 컷보다 0.7초 짧습니다 (측정 2.3초 / 컷 3.0초) — 대사를 보강하거나 컷을 줄이세요"`, `resolution: 'tighten_cut'`
- 실패가 하나라도 있으면 워커는 **모든 컷을 끝까지 합성한 뒤** 보고서에 전부 남기고 종료 코드 3으로 끝난다(첫 실패에서 멈추면 사용자가 한 번에 한 컷씩 고쳐야 한다). `dialogue.wav`는 만들지 않는다.
- `cut_s`는 브리지가 이미 0.5초 스텝으로 고정하므로 **길이를 저장하지 않고 검증만** 한다(통합 자문 §7의 "길이는 계산값" 원칙과 충돌하지 않는다). 음성에서 컷을 다시 파생하는 일은 Phase 6 후보로 남긴다.

### D5. 효과음 라이선스 계약 `V3_sfx_license`

`sfx_library.json`(경로: `VOICE_SFX_LIBRARY` > `project.voice.sfx_library` > `<outDir>/sfx_library.json`):

```jsonc
{
  "schema": "sfx_library_v1",
  "items": [
    { "id": "whoosh", "file": "whoosh_01.wav", "license": "cc0",
      "source_url": "https://...", "tags": ["transition"], "attribution": null },
    { "id": "pop", "file": "pop.wav", "license": "local", "source_url": "self-recorded" }
  ]
}
```

- 허용 라이선스: `cc0`, `public-domain`/`pd`, `cc-by`(저작자 표시 필요 → `attribution` 없으면 차단), `local`(직접 녹음·제작).
- 차단: `cc-by-nc`/`nc`/`noncommercial`, 라이선스 미기록, 라이브러리에 없는 id, 파일 없음.
- 산출: `sfx.events[] = { shot, index, id, file, at_s, gain_db, license, attribution? }`, `sfx.blocked[] = { shot, index, id, reason }`. `at_s`는 컷 시작 기준 상대 초(기본 0.4초), `gain_db`는 기본 −6dB(컷 `sfx`가 객체 `{id, at, gain_db}`를 주면 그 값을 쓴다).
- 차단은 **실패가 아니라 제외**다(오디오 자문 Duck.ai 게이트). `V3_sfx_license.ok`는 사용된 이벤트가 전부 라이선스를 가질 때 true, 차단 건수는 경고로 남긴다.
- 실제 믹싱은 하지 않는다. `dialogue.wav`는 음성만이고, `sfx.events`가 믹싱 입력 계약이다(ffmpeg `adelay`+`amix` 명령 예시를 보고서 `sfx.mix_hint`에 문자열로 남긴다).

### D6. 이어 붙이기와 피크 `V4_peak`·`V5_format`

- 정규화된 16bit mono PCM WAV를 JS에서 파싱해 `at_s = start_s + lead_s` 위치에 그대로 복사하고, 전체 길이(`project.duration_s`)만큼 무음 버퍼를 만든 뒤 WAV 헤더를 써서 `dialogue.wav`를 만든다. ffmpeg `amix`를 쓰지 않으므로 컷 경계에서 위상·리샘플 왜곡이 없다.
- `V4_peak`: 샘플 최대 절댓값 → dBFS. `> -1 dBFS`면 경고(음량 조정은 백엔드·프로필 몫, 자동 정규화는 하지 않는다).
- `V5_format`: 48kHz·mono·16bit·길이가 `duration_s`와 0.1초 이내인지 확인. 아니면 실패.

### D7. `voice_report_v1`와 등록

```jsonc
{
  "schema": "voice_report_v1",
  "createdAt": "...",
  "project": { "id": "...", "slug": "...", "template": "news" },
  "backend": "edge", "sample_rate": 48000, "lead_s": 0.15,
  "shots": [{ "index":0, "id":"shot_01", "speaker":"narrator", "text":"...",
              "cut_s":13.0, "start_s":0.0, "at_s":0.15,
              "measured_s":12.82, "delta_s":-0.18, "status":"ok", "wav":"..." }],
  "dialogue": { "file":"...", "bytes":123456, "duration_s":65.0, "peak_dbfs":-9.4 },
  "sfx": { "library":"...", "events":[...], "blocked":[...], "mix_hint":"..." },
  "gates": {
    "V1_synth": { "ok": true, "ok_count": 7, "shot_count": 7 },
    "V2_sync": { "ok": true, "band": [-0.5, 0.3], "failed": [] },
    "V3_sfx_license": { "ok": true, "events": 2, "blocked": 0 },
    "V4_peak": { "ok": true, "dbfs": -9.4 },
    "V5_format": { "ok": true, "sample_rate": 48000, "channels": 1, "duration_s": 65.0 },
    "V6_asr": { "ok": null, "cer": null }
  },
  "files": { "script": "...", "dialogue": "...", "report": "..." },
  "warnings": []
}
```

- `collect()`는 보고서가 없으면 `{ ok:false, error:'음성 보고서를 찾을 수 없습니다: ...' }`. `V1`·`V2`·`V5`가 모두 true일 때만 `audioPath`를 돌려준다. `V2` 실패는 `failed[].message`를 그대로 오류로 올린다.
- `collect()`가 함께 돌려주는 `track`은 `{ backend, sample_rate, duration_s, shots:[{index,id,cut_s,measured_s,delta_s,start_s,at_s}], sfx:{events,blocked}, report }`다.

### D8. 굽기 오케스트레이션의 음성 분기 (`bake.js`)

- `collect()`가 `audioPath`를 돌려주면 MP4 등록 대신 음성 트랙으로 등록한다.
  - `storeAudio(bytes)`(기존 media 서비스)로 `data/assets/<sha256>.wav`에 저장하고 `publicUrl('assets', id)`를 만든다.
  - `stories.voice` 컬럼(JSON, 멱등 추가)에 `{ url, file, createdAt, kind:'voice', skill:'voice_studio', bytes, duration_s, backend, shots, sfx, gates, report }`를 저장하고 run에 `voice`를 남긴다.
  - 진행률 스테이지(`register`)·취소·실패 표면화는 MP4 경로와 같다. `video`는 비우고 `voice`만 채운다.
- MP4 경로(`videoPath`)는 기존 그대로여서 `cartoon`·`news`의 동작은 바뀌지 않는다.

### D9. news/cartoon 사전 음성 연동 계약

- `voiceStudio.voiceTrackFor(project)`가 `story.voice`를 정규화해 `{ file, path, url, duration_s, shots[], sfx }`로 돌려준다(`path`는 `data/assets/<file>` 절대 경로, 없으면 null).
- **news**: `newsProps.build()`가 프로젝트에 음성 트랙이 있으면 `audio: { file: 'voice_<slug>/dialogue.wav', url, muted: false, duration_s }`를 넣고, `stageAssets()`가 `data/assets/<file>`을 Remotion `public/voice_<slug>/dialogue.wav`로 복사한다. 트랙이 없으면 지금처럼 `{ file: null, muted: true }`다. (컴포지션이 `audio.file`을 읽는 구현은 short-maker 후속 — `news_composition_contract.md`에 한 줄로 남긴다.)
- **cartoon(sian)**: `voiceStudio.voiceTrackFor(project)`의 `path`를 `VOICE_DIALOGUE_WAV` 환경변수로 넘기는 계약만 문서화한다. `sian_to_video.py` 쪽 소비는 short-maker 수정 금지 원칙에 따라 이번 범위 밖이다. 컷별 `measured_s`는 `stories.voice.shots`에서 읽는다.
- 사전 순서: `음성(voice_studio) → 시안/뉴스 렌더`. 굽기 API는 스킬 하나만 돌리므로, 사용자는 음성 굽기를 먼저 하고 뉴스/카툰 굽기를 이어서 누른다(자동 체이닝은 Phase 6 후보).

## Risks / Trade-offs

- **Edge TTS 의존**: 설치돼 있지 않으면 첫 실행에서 실패한다. `check()`는 경고만 남기고(설치 확인을 흉내내지 않음), `command` 프로필로 대체 경로를 항상 열어 둔다.
- **GPT-SoVITS 한국어 전처리 함정**: Windows `eunjeon`/mecab-ko·경로 공백 문제는 이 저장소 밖(설치) 문제다. 참조 음성 라이선스는 `profiles[].license`·`license_note`로 기록만 하고, 실존 아나운서 복제 금지는 문서·리뷰 규칙으로 남긴다.
- **무음 컷**: `line`이 비면 음성이 없으므로 싱크 게이트에서 빠진다. 대사 없는 컷이 길면 자막 없이 무음이 흐르는 것이므로 경고를 남긴다.
- **자동 정규화 없음**: 피크가 높아도 자동 압축하지 않는다(음색 변형 방지). 경고만 남기고 사용자가 프로필 음량으로 조정한다.
- **sian 미연동**: cartoon은 아직 음성 트랙을 먹지 않는다(short-maker 수정 금지). news는 props까지 붙는다.

## Migration

- 기존 프로젝트: `voice` 컬럼이 없으면 `null`로 읽힌다. 뉴스/카툰 굽기 결과는 이전과 같다.
- 기존 브리지: `voice`/`sfx_library` 필드를 추가하지 않았으므로 검증·왕복 결과는 이전과 같다(브리지 스키마 무변경).
- 기존 테스트: `GET /api/bake/skills`와 `listSkills()`의 기대 목록에 `voice_studio`가 더해진다. 그 두 단언만 갱신한다.
