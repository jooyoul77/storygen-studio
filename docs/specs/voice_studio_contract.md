# voice_studio 음성·효과음 계약 (Phase 5)

`voice_studio`는 StoryGen 굽기 스킬 레지스트리의 음성 스킬이다. 프로젝트(또는 `shots_bridge_v1` 브리지)에서
컷별 음성을 만들고, 길이를 실측해 컷과 맞춘 뒤 하나의 `dialogue.wav`와 `voice_report_v1` 보고서를 남긴다.
효과음은 `sfx_library.json`의 라이선스를 통과한 자산만 **믹싱 메타**로 낸다(실제 믹싱은 다음 단계).

- 스킬: `backend/src/services/bakeSkills/voiceStudio.js` (`id: "voice_studio"`, `templates: ["voice_studio"]`)
- 실행: `POST /api/projects/:id/bake` body `{ "template": "voice_studio" }` → 진행률 `kind: "bake"`
- 결과: `GET /api/projects/:id`의 `story.voice` (`kind: "voice"`, WAV 자산 URL·컷별 실측·효과음 계획·게이트)
- 설계: `openspec/changes/phase5-voice-studio-plugin/design.md`

## 1. 파이프라인

```text
project | bridge
  → voice_script_v1        (<outDir>/voice_script.json)
  → TTS(edge | gptsovits | command) → 컷별 WAV 48kHz mono 16bit
  → ffmpeg 실측(measured_s) → 싱크 게이트 [-0.5, +0.3]초
  → dialogue.wav (컷 시작+0.15초에 각 컷 음성을 그대로 복사)
  → voice_report_v1        (<outDir>/voice_report.json)
  → bake.js 등록            (data/assets/<sha256>.wav, stories.voice)
```

기본 출력 폴더는 `SIAN_EXPORT_DIR/<slug>_voice`다.

## 2. 백엔드 (`VOICE_TTS_BACKEND`)

| 값 | 실행 | 필수 환경 변수 |
|---|---|---|
| `edge` (기본) | `edge-tts --voice <voice> --text <text> --write-media <tmp.mp3>` | `VOICE_EDGE_TTS_BIN`(기본 `edge-tts`), `edge-tts` 설치 |
| `gptsovits` | `POST <VOICE_GPTSOVITS_URL>` JSON `{text, text_lang:"ko", ref_audio_path, prompt_text, prompt_lang:"ko", media_type:"wav"}` | `VOICE_GPTSOVITS_URL`(기본 `http://127.0.0.1:9880/tts`), 프로필 `ref_wav` |
| `command` | `VOICE_TTS_CMD` 템플릿 실행(셸) | `VOICE_TTS_CMD`, 선택 `VOICE_TTS_RAW_EXT`(기본 `wav`) |

- 선택 순서: `VOICE_TTS_BACKEND` > 프로필 `engine` > (`VOICE_TTS_CMD` 있으면 `command`) > (`VOICE_GPTSOVITS_URL` 있으면 `gptsovits`) > `edge`.
- **고른 백엔드가 준비되지 않았으면 한국어 오류로 멈춘다. 다른 백엔드로 조용히 넘어가지 않는다.**
- `VOICE_TTS_CMD` 치환자: `{out}`(출력 파일), `{text_file}`(대사 UTF-8), `{voice}`, `{speaker}`, `{index}`(1부터), `{speed}`.
  예: `VOICE_TTS_CMD=say -v Yuna -o {out} -f {text_file}` / `VOICE_TTS_CMD=espeak-ng -v ko -f {text_file} -w {out}`
- 합성 결과는 항상 ffmpeg로 `-ar 48000 -ac 1 -c:a pcm_s16le`로 정규화한 뒤 실측한다.
  ffmpeg는 `VOICE_FFMPEG_BIN` > `FFMPEG_PATH` > `ffmpeg-static` > `ffmpeg` 순으로 찾는다.
- **합성 후 배속 압축(`atempo`/`asetrate`)은 쓰지 않는다.** 길이는 문장 분할·컷 조정으로만 맞춘다.

## 3. 음성 프로필 (`voice_profiles.json`)

경로: `VOICE_PROFILES` > `<SHORT_MAKER_DIR>/audio_studio/config/voice_profiles.json` > 내장 기본값.

```jsonc
{
  "default": "narrator",
  "profiles": {
    "narrator": { "engine": "edge", "voice": "ko-KR-SunHiNeural", "speed": 1.0, "license": "n/a" },
    "minitoki": { "engine": "gptsovits", "ref_wav": "D:/voices/minitoki_ref.wav",
                  "ref_text": "참조 음성에서 실제로 말한 문장", "speed": 1.0,
                  "license": "self", "license_note": "본인 녹음" }
  }
}
```

- 컷의 `speaker`가 프로필에 없으면 `default`(없으면 `narrator`)로 합성하고 경고를 남긴다.
- `ref_wav`는 **본인 녹음 또는 서면 허락을 받은 음성**만 쓴다(실존 아나운서 복제 금지). `license`/`license_note`에 근거를 남긴다.

## 4. 효과음 라이브러리 (`sfx_library.json`)

경로: `VOICE_SFX_LIBRARY` > `project.voice.sfx_library` > `<outDir>/sfx_library.json`.

```jsonc
{
  "schema": "sfx_library_v1",
  "items": [
    { "id": "whoosh", "file": "whoosh_01.wav", "license": "cc0",
      "source_url": "https://...", "tags": ["transition"], "attribution": null }
  ]
}
```

- 허용: `cc0`, `public-domain`/`pd`, `cc-by`(+`attribution` 필수), `local`(직접 녹음·제작).
- 차단(사용하지 않고 `blocked`에 사유 기록): `cc-by-nc`·`nc` 등 비상업, 라이선스 미기록, 허용 목록 밖, 라이브러리에 없는 id, 파일 없음.
- 컷의 `sfx`는 문자열 id 배열(최대 8) 또는 `{id, at, gain_db}` 객체다. 기본 `at` 0.4초, `gain_db` −6.
- 산출 `sfx.events[]`: `{shot, index, id, file, at_s(컷 기준), mix_at_s(트랙 기준), gain_db, license, attribution, source_url, tags}`.
- `sfx.mix_hint`: ffmpeg `adelay`+`amix` 예시 문자열. **Phase 5는 믹싱을 실행하지 않는다.**

## 5. 게이트

| 게이트 | 내용 | 실패 시 |
|---|---|---|
| `V1_synth` | 합성한 컷 수 = 합성 대상 컷 수 | 실패 |
| `V2_sync` | `delta_s = measured_s − cut_s ∈ [-0.5, +0.3]` | 실패, `dialogue.wav` 없음 |
| `V3_sfx_license` | 사용한 효과음이 모두 라이선스 통과 | 차단은 경고(실패 아님) |
| `V4_peak` | 조립한 음성 피크 ≤ −1 dBFS 권장 | 경고(자동 압축 없음) |
| `V5_format` | 48kHz·mono·16bit, 프로젝트 길이와 0.1초 이내 | 실패 |
| `V6_asr` | 발음 재인식(CER) 자리 — 아직 `null` | — |

싱크 안내 문구:
- 길면: `컷 3: 음성이 컷보다 0.5초 깁니다 (측정 3.5초 / 컷 3초) — 문장을 2개로 나눠 다시 생성하거나 컷을 늘리세요 (배속 압축 금지)` → `resolution: "split_sentence"`
- 짧으면: `컷 5: 음성이 컷보다 0.7초 짧습니다 (측정 2.3초 / 컷 3초) — 대사를 보강하거나 컷을 줄이세요` → `resolution: "tighten_cut"`

실패가 여러 컷이어도 **모든 컷을 끝까지 합성한 뒤** 전부 보고한다(한 번에 고칠 수 있게).

## 6. `voice_script_v1` / `voice_report_v1`

- 스크립트: `schema`, `project{id,title,slug,aspect,width,height,fps,template,duration_s}`, `backend`, `sample_rate`, `lead_s`, `sync_band`, `profiles`, `default_profile`, `shots[]{index,id,speaker,text,cut_s,start_s,at_s,sfx[],wav,profile,backend}`, `sfx{library,planned,blocked}`, `output{script,dialogue,report,shotsDir}`, `warnings`.
- 보고서: `schema`, `project`, `backend`, `sample_rate`, `lead_s`, `profiles`, `shots[]{...,measured_s,delta_s,status,guidance,message,wav}`, `dialogue{file,bytes,duration_s,peak_dbfs}`, `sfx{library,events,blocked,mix_hint}`, `gates{V1..V6}`, `files`, `warnings`.
- `status`: `ok` / `fail` / `silent`(대사 없음 또는 `speaker:"silent"`).

## 7. news·cartoon 사전 음성 연동

- 음성 굽기를 먼저 하고, 뉴스/카툰 굽기를 이어서 누른다(자동 체이닝 없음).
- **news**: 프로젝트에 `voice`가 있으면 `storygen_news_props_v1.audio = { file: "voice_<slug>/dialogue.wav", url, muted: false, duration_s }`가 되고, WAV가 `<remotion>/public/voice_<slug>/dialogue.wav`로 복사된다. `audio.file`을 실제로 읽는 것은 short-maker의 `StoryGenNews` 컴포지션 몫이다(`news_composition_contract.md`).
- **cartoon(sian)**: `voiceTrackFor(project).path`를 `VOICE_DIALOGUE_WAV` 환경 변수로 넘기는 계약만 둔다. `sian_to_video.py`가 그 변수를 읽는 구현은 short-maker 쪽 후속이다(이 저장소는 short-maker를 수정하지 않는다). 컷별 `measured_s`는 `stories.voice.shots`에서 읽는다.

## 8. 환경 변수 요약

```text
VOICE_TTS_BACKEND=edge|gptsovits|command
VOICE_TTS_CMD=                      # command 백엔드 명령 템플릿
VOICE_TTS_RAW_EXT=wav               # command 백엔드 원본 확장자
VOICE_EDGE_TTS_BIN=edge-tts
VOICE_GPTSOVITS_URL=http://127.0.0.1:9880/tts
VOICE_GPTSOVITS_TEXT_LANG=ko
VOICE_GPTSOVITS_PROMPT_LANG=ko
VOICE_PYTHON=python                 # (예약) 파이썬 기반 TTS 확장용
VOICE_PROFILES=                     # voice_profiles.json 경로
VOICE_SFX_LIBRARY=                  # sfx_library.json 경로
VOICE_FFMPEG_BIN=                   # ffmpeg 경로(기본 ffmpeg-static)
```
