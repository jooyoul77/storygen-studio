# StoryGen-Atelier 포크 — Phase 5 실행 보고

- 일시: 2026-12-18 (KST)
- 위치: `/workspace/storygen-studio` (branch `main`, origin `jooyoul77/storygen-studio`)
- OpenSpec change: `phase5-voice-studio-plugin` (`voice-studio`)
- 범위: **① TTS 백엔드 3종(`edge`/`gptsovits`/`command`) 음성 어댑터 ② 컷별 음성 길이 실측·`[-0.5, +0.3]`초 싱크 게이트(배속 압축 금지) ③ CC0/로컬 효과음 라이선스 계약(믹싱 메타)**. 유료 API·유튜브 업로드·외부 공개 없음. short-maker 수정 없음.

## 1. 산출물

| 구분 | 경로 | 비고 |
|---|---|---|
| 음성 스킬 | `backend/src/services/bakeSkills/voiceStudio.js` | `id: voice_studio`, `templates: ['voice_studio']`, `check/prepare/command/collect` + 워커(`--run`) |
| 기본 등록 | `backend/src/services/bakeSkills/index.js` | `cartoon`·`news`·`voice_studio` (등록 순서 유지) |
| 굽기 음성 분기 | `backend/src/services/bake.js` | `collected.audioPath` → `storeAudio` → `stories.voice` 등록(진행률·취소·타임아웃 동일) |
| 저장 | `backend/src/services/galleryStore.js` | `stories.voice` TEXT 컬럼(멱등 추가), `toStory`/`saveStory` |
| 뉴스 연동 | `backend/src/services/bakeSkills/newsProps.js` | 음성 트랙이 있으면 `audio { file, url, muted:false, duration_s }` + `public/voice_<slug>/` 스테이징 |
| 뉴스 렌더 명령 | `backend/src/services/bakeSkills/news.js` | 음성 트랙이 있으면 `--muted` 제거 |
| 계약 문서 | `docs/specs/voice_studio_contract.md` | 스크립트·보고서·프로필·효과음·게이트·연동 |
| 뉴스 계약 갱신 | `docs/specs/news_composition_contract.md` | `audio` props 행·`--muted` 조건 |
| 테스트 | `backend/test/voiceStudio.test.js`(신규 21) | mock TTS·mock ffmpeg·mock GPT-SoVITS HTTP·굽기 API |
| 기존 테스트 수정 | `backend/test/bakeSkills.test.js` | 스킬 목록 기대값에 `voice_studio` 추가(2곳) |
| 설정 | `README.md` | `VOICE_*` 환경 변수 절 |

## 2. ① TTS 백엔드 어댑터

- 선택 순서: `VOICE_TTS_BACKEND` > 프로필 `engine` > `VOICE_TTS_CMD`(→`command`) > `VOICE_GPTSOVITS_URL`(→`gptsovits`) > `edge`.
- `edge`(기본): `edge-tts --voice ko-KR-SunHiNeural --text ... --write-media <tmp.mp3>` → ffmpeg 정규화.
- `gptsovits`: 로컬 `/tts` HTTP(zero-shot 참조 음성) → WAV 응답 저장 → ffmpeg 정규화. `ref_wav`가 없으면 `check()`에서 한국어 오류.
- `command`: `VOICE_TTS_CMD` 셸 템플릿(`{out}`/`{text_file}`/`{voice}`/`{speaker}`/`{index}`/`{speed}`)으로 기존 TTS(`say`·`espeak`·사내 스크립트) 호환.
- **조용한 폴백 없음**: 고른 백엔드가 준비되지 않았으면 한국어 오류로 멈춘다.
- 모든 결과는 `48kHz mono PCM 16bit`로 정규화한 뒤 실측한다(단위 통일).

## 3. ② 컷별 실측과 싱크 게이트

- 컷마다 `measured_s`(ffmpeg `Duration:` 파싱, ffprobe 의존 없음)와 `delta_s = measured_s − cut_s`를 남긴다.
- 통과 범위 `[-0.5, +0.3]`초. 벗어나면 실패이고 `dialogue.wav`를 만들지 않는다.
  - 길면: `컷 1: 음성이 컷보다 0.5초 깁니다 (측정 3.5초 / 컷 3초) — 문장을 2개로 나눠 다시 생성하거나 컷을 늘리세요 (배속 압축 금지)` (`split_sentence`)
  - 짧으면: `... 0.7초 짧습니다 ... — 대사를 보강하거나 컷을 줄이세요` (`tighten_cut`)
- **`atempo`/`asetrate` 역방향 압축은 코드에 없다** — 테스트가 mock TTS/ffmpeg의 실제 인자 로그에서 두 문자열을 검사한다.
- 여러 컷이 실패해도 **끝까지 합성한 뒤 전부 보고**한다(한 번에 고칠 수 있게).
- 조립은 ffmpeg `amix` 대신 JS에서 PCM을 `at_s = start_s + 0.15` 위치에 복사한다(위상·리샘플 왜곡 없음, 컷 경계 보존).

## 4. ③ 효과음 라이선스 계약

- `sfx_library.json`(id·file·license·source_url·tags·attribution)에서 `shots[].sfx`를 해석한다.
- 허용: `cc0`, `public-domain`/`pd`, `cc-by`(+attribution 필수), `local`.
- 차단(사용 안 함, 사유 기록): `cc-by-nc`·`nc` 등 비상업, 라이선스 미기록, 허용 목록 밖, 라이브러리에 없는 id, 파일 없음.
- 산출: `sfx.events[]`(`at_s` 컷 기준, `mix_at_s` 트랙 기준, `gain_db`, `license`, `attribution`) + `sfx.blocked[]` + `sfx.mix_hint`(ffmpeg `adelay`+`amix` 예시).
- **믹싱은 실행하지 않는다**(Phase 5는 메타까지). 차단은 실패가 아니라 경고다.

## 5. 등록과 연동

- `POST /api/projects/:id/bake { "template": "voice_studio" }` → 진행률 `kind: bake`, 단계 `음성 대본 / TTS 합성 / 음성 트랙 등록`.
- 성공: `data/assets/<sha256>.wav` + `stories.voice = { url, file, kind:'voice', skill, bytes, duration_s, backend, shots[], sfx, gates, report }`. **`videos`에는 아무것도 넣지 않는다**(음성은 영상이 아니다).
- news: `storygen_news_props_v1.audio`가 채워지고 WAV가 Remotion `public/voice_<slug>/`로 복사되며, 렌더 명령에서 `--muted`가 빠진다.
- cartoon: `voiceTrackFor(project).path`를 `VOICE_DIALOGUE_WAV`로 넘기는 계약만 둔다(short-maker 수정 금지, 후속).

## 6. 검증

| 게이트 | 결과 |
|---|---|
| `npx -y @fission-ai/openspec validate --all --strict` | 6개 change 전부 통과 |
| `cd backend && npm test` | **161개 통과 / 0 실패** (기존 140 + 음성 21) |
| `cd frontend && npm run build` | 성공 (761 modules, 8초) |
| 실제 TTS·GPU·유료 API | 사용하지 않음(mock TTS 실행 파일·mock ffmpeg·mock GPT-SoVITS HTTP 서버) |

## 7. 남은 일(후속)

1. **실제 백엔드 1회 측정**: `edge-tts` 설치 후 20문장 세트로 생성·재인식(CER)·VRAM 실측 → `V6_asr` 채우기. GPT-SoVITS는 Windows `eunjeon`/mecab-ko 함정 확인 후 별도 conda 환경.
2. **short-maker 소비**: `StoryGenNews`가 `audio.file`을 `staticFile`로 재생, `sian_to_video.py`가 `VOICE_DIALOGUE_WAV`를 받아 자체 TTS 대신 사용.
3. **프론트엔드 음성 버튼**: 작업대에 `음성(voice_studio)` 선택·음성 결과 재생 카드(현재는 API로만 실행 가능).
4. **효과음 실제 믹싱**: `sfx.mix_hint`를 실행하는 단계(ffmpeg amix) — 피크·라이선스 게이트 유지.
5. **자동 체이닝**: 음성 → 뉴스/카툰 굽기를 한 번에 잇는 오케스트레이션(현재는 두 번 누른다).
