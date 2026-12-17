# StoryGen-Atelier 포크 — Phase 3 실행 보고

- 일시: 2026-12-18 (KST)
- 위치: `/workspace/storygen-studio` (branch `main`, origin `jooyoul77/storygen-studio`)
- OpenSpec change: `phase3-all-in-one-bake-and-cancel` (`bake-pipeline`, `job-cancel`)
- 범위: **실행 중 `중지/취소` + StoryGen 내부 원클릭 `완제품 굽기`**. 유료 API·유튜브 업로드·외부 공개 없음.

## 1. 산출물

| 구분 | 경로 | 비고 |
|---|---|---|
| 취소 토큰 | `backend/src/services/cancellation.js` | 진행률 job id별 `AbortSignal` + 정리 훅(`onCancel`), `has/cancel/release` |
| ComfyUI 정리 | `backend/src/services/comfyControl.js` | 취소 시 `POST /interrupt` → `POST /queue {"clear":true}` (3초 타임아웃, 실패 무시) |
| 취소 API | `POST /api/progress/:id/cancel` (`progressController.js`, `progressRoutes.js`) | 404/409/200 `canceled`, 이미 끝난 작업은 200 `canceled:false` |
| 진행률 상태 | `backend/src/services/progress.js` | `status: 'canceled'` — 부분 % 유지, 실행 중 단계만 canceled, 활성 목록에서 제외 |
| 오토파일럿 취소 | `backend/src/services/autopilot.js`, `comfyBatch.js` | `runBatch`가 컷/단계 시작 전 `signal` 확인, 취소 시 갤러리 미저장·`run.status='canceled'` |
| 원클릭 굽기 | `backend/src/services/bake.js` | `export`(5) → `render`(85) → `register`(10), `kind: 'bake'`, `SHORT_MAKER_DIR` 검증, 서브프로세스 실행·종료 |
| 굽기 API | `POST /api/projects/:id/bake`, `GET /api/projects/:id/bake` | 202+jobId, 404/400/409, 최근 실행 요약 |
| 프론트엔드 | `frontend/src/App.jsx`, `Workspace.jsx`, `api.js` | 진행률 패널 **`중지`** 버튼(실행 중), 작업대 **`완제품 굽기`** 버튼, 완료·중지·오류 후 프로젝트/결과물 새로고침, `결과물` 탭에 `완제품(sian)` 표시 |
| 테스트 | `backend/test/bake.test.js`, `backend/test/cancel.test.js`, `backend/test/progress.test.js` | mock `scripts/sian_to_video.py` + mock ComfyUI HTTP 서버 + 임시 data dir |
| 설정 | `backend/.env.example` | `SIAN_PYTHON`, `BAKE_TIMEOUT_MS` 추가 |

## 2. API

| 메서드 | 경로 | 결과 |
|---|---|---|
| `POST` | `/api/projects/:id/bake` | 202 `{projectId, jobId, progressJobId, status:'running'}` · 404 없음 · 400 `SHORT_MAKER_DIR`/`sian_to_video.py` 오류 · 409 굽기/자동 실행 중 |
| `GET` | `/api/projects/:id/bake` | `{run}` — `status`, `video{file,url,bytes,duration}`, `gates`, `outDir`, `warnings`, `log`, `error` |
| `POST` | `/api/progress/:id/cancel` | 200 `{canceled:true, job, cleanup}` · 200 `{canceled:false, job}`(이미 종료) · 404 없음 · 409 취소 미지원 작업 |

## 3. 동작 규칙

- **취소**: `POST /api/progress/:id/cancel` → `AbortController.abort` → 정리 훅 실행(ComfyUI interrupt·큐 clear, 굽기 자식 프로세스 종료) → `finishJob(canceled)`. 오토파일럿은 **다음 컷/단계로 넘어가지 않고** 멈추며, 이번 실행 결과는 갤러리에 저장하지 않습니다(부분 이미지는 디스크에만 남음). 이미 제출된 ComfyUI 프롬프트는 `/interrupt`가 적용될 때까지 몇 초 더 돌 수 있습니다.
- **굽기 흐름**: ① `sianExport`로 `shots.json`·`text-overlays.json`·`visuals.json`·`export-manifest.json` 작성(`SIAN_EXPORT_DIR/<slug>`) → ② `SHORT_MAKER_DIR/scripts/sian_to_video.py`를 `SIAN_PYTHON`(기본 `python`)으로 `spawn`(cwd=short-maker) → ③ 로그 이정표(컷/모션 클립/자막/오디오/최종 mux)로 `render` % 갱신, 마지막 40줄 보관, `RESULT {json}` 파싱 → ④ 최종 MP4를 `data/videos/bake_<hash>.mp4`로 복사하고 프로젝트 `videos`에 `{url, poster, createdAt, kind:'bake', file, bytes, duration}` 추가 후 갤러리 저장.
- **오류**: `SHORT_MAKER_DIR` 미설정/폴더 없음/스크립트 없음은 작업 시작 전 400(한국어). 렌더러 비정상 종료·`ok:false`·MP4 없음은 진행률 `error` + 종료 코드·마지막 로그를 담은 메시지, 결과물 미등록. `BAKE_TIMEOUT_MS`(기본 30분) 초과 시 프로세스 종료 후 오류.
- **동시 실행 금지**: 같은 프로젝트에서 굽기와 자동 실행은 서로 409로 막습니다(오래된 이미지로 굽는 것 방지).
- **취소 시 굽기**: 자식 프로세스를 `SIGTERM`(win32 `taskkill /pid <pid> /T /F`)으로 끝내고 MP4를 등록하지 않습니다.

## 4. 게이트 결과 (2026-12-18)

- `npx -y @fission-ai/openspec validate --all --strict` → **4 passed, 0 failed**
- `cd backend && npm test` → **118 tests, 118 pass, 0 fail**
- `cd frontend && npm run build` → 성공 (vite 4.5.14, 761 modules)
- `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json` → `diff 0`
- `python3 scripts/run_autopilot.py --self-test` → `self-test ok`
- `node --test test/bake.test.js` → 5 pass (전체 굽기·MP4 등록·409·취소·렌더 실패·환경 오류)
- `node --test test/cancel.test.js` → 2 pass (오토파일럿 즉시 중지·interrupt/queue clear·404/409/멱등)
- 실 GPU·실모델·Edge TTS 실측은 하지 않았습니다(굽기 통합 테스트는 mock Python 렌더러).

## 5. 집 PC 사용 방법 (git pull 후)

```powershell
cd D:\storygen-studio
git pull origin main
# backend\.env 에 Phase 3 항목 추가 (아래 5-1)
.\start_studio.ps1
```

### 5-1. `backend\.env` 추가 값 (예)

```ini
SHORT_MAKER_DIR=D:\shorts-maker
SIAN_EXPORT_DIR=D:\shorts-bridge
SIAN_PYTHON=python
BAKE_TIMEOUT_MS=1800000
```

- `SIAN_PYTHON`은 `sian_to_video.py`를 실행할 파이썬입니다(venv면 `D:\shorts-maker\.venv\Scripts\python.exe`).
- `SHORT_MAKER_DIR`이 없거나 `scripts\sian_to_video.py`가 없으면 굽기 버튼은 400과 한국어 안내를 돌려줍니다.

### 5-2. UI

1. 프로젝트를 열고 **자동 실행**으로 이미지·i2v를 만듭니다.
2. **완제품 굽기**를 누르면 sian 번들 내보내기 → `sian_to_video.py` 실행 → 진행률 패널에 `내보내기 · sian 렌더 · 결과물 등록` 단계가 표시됩니다.
3. 실행 중에는 진행률 패널의 **`중지`** 버튼으로 즉시 멈출 수 있습니다(GPU 작업 interrupt, 굽기 프로세스 종료).
4. 완료되면 **결과물** 탭에 `완제품(sian)` 항목이 생기고, 재생·MP4 다운로드가 됩니다. 파일은 `data\videos\bake_<hash>.mp4`에도 남습니다.

## 6. 한계·다음 단계

- 굽기 진행률은 sian 로그 이정표 기반 근사치입니다(프레임 단위 정확 진행은 sian 쪽 수정 필요 — 비목표).
- 오토파일럿 취소 후 부분 결과는 저장하지 않습니다(재실행은 처음부터).
- 유튜브 업로드·외부 공개는 여전히 하지 않습니다.
