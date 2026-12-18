# Proposal: phase5-voice-studio-plugin

## Why

Phase 4까지 StoryGen은 `cartoon`(sian)·`news`(Remotion) 두 렌더 스킬을 굽기 레지스트리에 올렸고, 뉴스판 입력(`storygen_news_props_v1`)의 `audio`는 `{ file: null, muted: true }`로 비워 두었다. 그 자리를 채우는 것이 `voice_studio` 스킬이다.

지금 음성은 두 갈래로 새고 있다. ① `backend/src/services/speech.js`의 `dub()`가 macOS `say`/MiniMax로 대본 전체를 한 번에 합성하며, 컷보다 긴 음성을 `atempo`(최대 1.4배)로 **역방향 압축**한다. 12-12 주열님이 "목소리가 다른 것으로 변형된 것처럼 들려"라고 잡아낸 그 지점이고, 12-18 오디오 자문 3곳도 "역방향 압축 금지, 초과 시 문장 분할"로 일치했다. ② 효과음은 `shots[].sfx`가 문자열 id 목록뿐이라 **라이선스(CC0/CC-BY/비상업) 기록 없이** 붙는다. 오디오 자문의 만장일치 실패 조건이 "자산의 출처·라이선스를 회수하지 못하는 것"이었다.

오디오 자문(`downloads/audio_studio_debate.md`)의 MVP 판정은 "Edge TTS 자리에 캐릭터 TTS 1개 교체 + 발음·길이 게이트", 통합 자문(`downloads/unified_studio_debate.md`)은 "음성을 길이의 정본으로 먼저 고정"이다. Phase 5는 이 두 판정 중 **어댑터 계약·길이 실측·효과음 라이선스** 세 가지만 코드로 깔고, GPT-SoVITS zero-shot 교체는 같은 계약 뒤에서 백엔드 하나를 바꾸는 일로 남긴다.

## What Changes

- **`voice_studio` 굽기 스킬 추가**: `backend/src/services/bakeSkills/voiceStudio.js`가 `id: 'voice_studio'`, `templates: ['voice_studio']`로 등록되고, `check`/`prepare`/`command`/`collect` 계약을 만족한다. 굽기·진행률·취소 API는 Phase 4 레지스트리를 그대로 쓴다.
- **TTS 백엔드 3종 호환 어댑터**: ① `edge`(Edge TTS CLI, 기본 `ko-KR-SunHiNeural`) ② `gptsovits`(로컬 GPT-SoVITS HTTP `/tts`, zero-shot 참조 음성) ③ `command`(기존 TTS/`say`/`espeak`/임의 CLI 호환, `{out}`·`{text_file}`·`{voice}`·`{index}` 치환). 백엔드는 `VOICE_TTS_BACKEND` 또는 `voice_profiles.json`의 프로필 `engine`으로 고른다. **LLM/Ollama는 런타임 필수 요소가 아니다** (오디오 자문 만장일치).
- **컷별 길이 실측 + 싱크 게이트**: 컷마다 합성 음성을 48kHz mono PCM으로 정규화하고 `ffmpeg`로 실측해 `measured_s`를 남긴다. `delta = measured_s − cut_s`가 **[-0.5, +0.3]초**를 벗어나면 실패로 멈추고, 길면 "문장을 2개로 나눠 다시 생성", 짧으면 "대사 보강/컷 축소"를 한국어로 안내한다. **`atempo` 역방향 압축은 코드에 넣지 않는다**.
- **CC0/로컬 효과음 계약**: `sfx_library.json`(id·file·license·source_url·tags)에서 `shots[].sfx` id를 해석해 `sfx` 이벤트 믹싱 메타(`{shot, id, file, at_s, gain_db, license, attribution?}`)를 만든다. 라이선스가 없거나 `cc-by-nc`인 자산은 **자동 차단**하고 `sfx_blocked`에 사유를 남긴다.
- **음성 트랙 등록**: `bake.js`가 스킬이 `audioPath`를 돌려주면 MP4 대신 WAV 음성 트랙으로 등록한다(`storeAudio` → `data/assets`). 결과는 `stories.voice`(JSON 컬럼)에 `{url, file, duration_s, backend, shots[], sfx[], gates}`로 남고, `GET /api/projects/:id`로 그대로 읽힌다.
- **news/cartoon 사전 음성 연동 계약**: news 스킬은 프로젝트에 음성 트랙이 있으면 `storygen_news_props_v1.audio`를 `{ file: 'voice_<slug>/dialogue.wav', muted: false, duration_s }`로 채우고 WAV를 Remotion `public/`으로 스테이징한다. cartoon(sian) 쪽은 `VOICE_DIALOGUE_WAV` 환경변수 계약만 문서로 남기고(short-maker 수정 금지), 컷별 `measured_s`는 `stories.voice.shots`에서 꺼내 쓴다.
- **테스트**: mock TTS 실행 파일(mock `edge-tts`/`command`)·mock `ffmpeg`·mock GPT-SoVITS HTTP 서버로 전 구간을 GPU·유료 API 없이 검증한다.

## Capabilities

### New Capabilities

- `voice-studio`: `voice_studio` 굽기 스킬, TTS 백엔드 3종 어댑터, `voice_script_v1`/`voice_report_v1` 계약, 컷별 `measured_s`와 `[-0.5, +0.3]` 싱크 게이트, `sfx_library` 라이선스 게이트와 효과음 이벤트 메타, 음성 트랙 등록과 news/cartoon 사전 음성 연동 계약.

### Modified Capabilities

- `bake-skills`: 스킬이 MP4 대신 음성 트랙을 낼 수 있다(`collected.audioPath` → `stories.voice` 등록, 진행률·취소 경로 동일). `GET /api/bake/skills`가 `voice_studio`를 함께 노출한다.

## Impact

- 코드: 신규 `backend/src/services/bakeSkills/voiceStudio.js`, 수정 `backend/src/services/bakeSkills/index.js`·`backend/src/services/bake.js`·`backend/src/services/galleryStore.js`·`backend/src/services/bakeSkills/newsProps.js`, 신규 `backend/test/voiceStudio.test.js`, 수정 `backend/test/bakeSkills.test.js`(스킬 목록 기대값), 문서 `docs/PHASE5_REPORT.md`·`docs/specs/voice_*.md`·`README.md`.
- 데이터: `stories.voice` TEXT 컬럼(멱등 추가). 기존 행은 `null`.
- 비범위: short-maker 저장소 수정(`sian_to_video.py`의 `VOICE_DIALOGUE_WAV` 소비는 후속), GPT-SoVITS 실제 설치·가중치·참조 음성 녹음, 실제 효과음 믹싱(ffmpeg amix 실행), 유료 API, 유튜브 업로드·외부 공개, 프론트엔드 음성 버튼.
