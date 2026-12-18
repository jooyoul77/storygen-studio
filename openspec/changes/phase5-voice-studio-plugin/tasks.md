# Tasks

> 1파일·1테스트 단위. 각 태스크는 허용 파일과 검증 명령을 가진다. 검증이 실패하면 다음 태스크로 넘어가지 않는다. 실제 TTS 설치·유료 API·GPU·유튜브 업로드는 하지 않는다(mock TTS 실행 파일·mock ffmpeg·mock GPT-SoVITS HTTP 서버·임시 data dir만 사용).

## 1. OpenSpec 설계

- [x] 1.1 `openspec/changes/phase5-voice-studio-plugin/` 작성 — proposal/design(어댑터·싱크·효과음·연동 계약)/tasks + `voice-studio` 스펙. 검증: `npx -y @fission-ai/openspec validate phase5-voice-studio-plugin --strict`.

## 2. 음성 스킬

- [x] 2.1 `backend/src/services/bakeSkills/voiceStudio.js` 추가 — `check`(백엔드 점검)·`prepare`(`voice_script_v1`)·`command`(자기 워커 실행)·`collect`(`voice_report_v1` 판정), 프로필 해석, 효과음 라이브러리 해석, WAV 이어 붙이기, 워커(`--run`). 허용: 해당 파일. 검증: `cd backend && node --test test/voiceStudio.test.js`.
- [x] 2.2 `backend/src/services/bakeSkills/index.js` 수정 — `voice_studio` 등록·export. 허용: 해당 파일. 검증: `cd backend && node --test test/voiceStudio.test.js`.

## 3. 등록·연동

- [x] 3.1 `backend/src/services/bake.js` 수정 — `collect().audioPath`면 MP4 대신 음성 트랙 등록(`storeAudio`·run.voice·진행률·취소 유지). 허용: 해당 파일. 검증: `cd backend && node --test test/voiceStudio.test.js test/bake.test.js`.
- [x] 3.2 `backend/src/services/galleryStore.js` 수정 — `voice` 컬럼(멱등)과 읽기/쓰기. 허용: 해당 파일. 검증: `cd backend && node --test test/db.test.js test/voiceStudio.test.js`.
- [x] 3.3 `backend/src/services/bakeSkills/newsProps.js` 수정 — 음성 트랙이 있으면 `audio { file, url, muted:false, duration_s }`와 public 스테이징. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js test/voiceStudio.test.js`.

## 4. 테스트·문서·게이트

- [x] 4.1 `backend/test/voiceStudio.test.js` 추가 — 스킬 계약·스크립트 생성·mock command/edge TTS·mock GPT-SoVITS HTTP·싱크 게이트(통과/+0.3 초과/−0.5 미만)·효과음 라이선스(cc0/local/cc-by-nc/미기록 차단)·`atempo` 부재·굽기 API 음성 등록·실패 미등록·보고서 누락·news props 오디오. 허용: 해당 파일. 검증: `cd backend && node --test test/voiceStudio.test.js`.
- [x] 4.2 `backend/test/bakeSkills.test.js` 수정 — `listSkills()`·`GET /api/bake/skills` 기대 목록에 `voice_studio` 추가. 허용: 해당 파일. 검증: `cd backend && node --test test/bakeSkills.test.js`.
- [x] 4.3 `docs/PHASE5_REPORT.md`, `docs/specs/voice_studio_contract.md`, `README.md` 갱신 — 계약·환경 변수·게이트. 허용: 위 3파일. 검증: `cd backend && node --test test/startScript.test.js`.
- [x] 4.4 게이트: `npx -y @fission-ai/openspec validate --all --strict`, `cd backend && npm test`, `cd frontend && npm run build`.
- [x] 4.5 `main` 커밋 후 `git push origin main`, 보고서 작성.
