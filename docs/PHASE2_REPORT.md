# StoryGen-Atelier 포크 — Phase 2 실행 보고

- 일시: 2026-12-18 (KST)
- 위치: `/workspace/storygen-studio` (branch `main`, origin `jooyoul77/storygen-studio`)
- OpenSpec change: `phase2-sian-export-autopilot` (`sian-export`, `autopilot-pipeline`, `shortmaker-integration`)
- 범위: **자동 배치(Autopilot) + `sian_to_video.py` 내보내기 연동**. 유료 API·유튜브 업로드·외부 공개 없음.

## 1. 산출물

| 구분 | 경로 | 비고 |
|---|---|---|
| sian 내보내기 서비스 | `backend/src/services/sianExport.js` | project/bridge → `shots.json` + `text-overlays.json` + `visuals.json` + `export-manifest.json` |
| 내보내기 API | `POST /api/bridge/export-sian` (`bridgeController.js`, `bridgeRoutes.js`) | `project`/`bridge`/`projectId`, `outDir`(SIAN_EXPORT_DIR 내부), `assetPaths`, `write:false` |
| 내보내기 CLI | `backend/scripts/exportSian.js` | 브리지/프로젝트 JSON 파일 → 번들 작성 + manifest JSON 출력 |
| ComfyUI i2v 클라이언트 | `backend/src/services/comfyI2v.js` | `COMFYUI_I2V_WORKFLOW` 템플릿 → `/upload/image` → `/prompt` → `/history` 폴링 → `/view` → `data/videos/i2v_<hash>.mp4` |
| i2v 예시 워크플로 | `backend/workflows/wan2_2_i2v.example.json` | Wan2.2 TI2V 5B (UNETLoader→…→Wan22ImageToVideoLatent→KSampler→VAEDecodeTiled→CreateVideo→SaveVideo) |
| Autopilot 파이프라인 | `backend/src/services/autopilot.js` | 이미지 전 컷(동시성 1) → i2v 설정 컷(`maxI2v`) → 진행률 → 준비 완료 저장 |
| 프로젝트 API | `GET /api/projects/:id`, `GET/POST /api/projects/:id/autopilot` (`projectController.js`, `projectRoutes.js`) | 202+jobId, 404/409, 최근 실행 요약 |
| 집 PC 연동 CLI | `scripts/run_autopilot.py` | 브리지 검증→import→gallery 저장→autopilot→진행률 폴링→선택적 export-sian (`--kit`, `--self-test`) |
| 프론트엔드 | `frontend/src/App.jsx`, `Workspace.jsx`, `api.js` | 헤더 **"완제품 영상 내보내기"** 버튼·결과 모달, 작업대 **"자동 실행"** 버튼·진행률·완료 후 새로고침 |
| 테스트 | `backend/test/{sianExport,comfyI2v,autopilot,runAutopilotCli}.test.js` | mock ComfyUI HTTP 서버 + `fixtures/rabbit_bathroom_7.json` |
| 예시 이미지 워크플로 | `backend/workflows/comfy_image.example.json` | `{{prompt}}`/`{{seed}}`/`{{width}}`/`{{height}}` 슬롯 |

## 2. 게이트 결과 (2026-12-18)

- `openspec validate --all --strict` → 3 passed, 0 failed
- `cd backend && npm test` → **110 tests, 110 pass, 0 fail** (3회 연속 동일)
- 참고: 기존 `progress.test.js`가 같은 밀리초에 `updatedAt`이 같아 간헐 실패하던 문제를 `progress.js` `nextIso()`로 근본 수정했다.
- `cd frontend && npm run build` → 성공 (vite 4.5.14, 761 modules)
- `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json` → `diff 0`
- `python3 scripts/run_autopilot.py --self-test` → `self-test ok`
- `sian_to_video.py --dry-run` (export-sian 산출물) → `ok: true`, `missing: []`

## 3. 집 PC 사용 방법 (git pull 후)

```powershell
cd D:\storygen-studio
git pull origin main
# backend\.env 에 Phase 2 항목 추가 (아래 3-1)
.\start_studio.ps1
```

### 3-1. `backend\.env` 추가 값 (예)

```ini
SHORT_MAKER_DIR=D:\shorts-maker
SIAN_EXPORT_DIR=D:\shorts-bridge
COMFYUI_WORKFLOW=D:\storygen-studio\backend\workflows\my_comfy_image.json
COMFYUI_I2V_WORKFLOW=D:\storygen-studio\backend\workflows\wan2_2_i2v.example.json
COMFYUI_I2V_WIDTH=480
COMFYUI_I2V_HEIGHT=832
COMFYUI_I2V_FPS=24
COMFYUI_I2V_SECONDS=2.5
```

- `COMFYUI_WORKFLOW`(이미지)에는 `{{prompt}}`(필수)와 `{{seed}}`/`{{aspect}}`/`{{width}}`/`{{height}}`(선택) 슬롯이 있어야 합니다.
- `COMFYUI_I2V_WORKFLOW`에는 `{{prompt}}`와 `{{image1}}`이 반드시 있어야 하며 `{{negative}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{length}}`, `{{fps}}`를 선택적으로 씁니다. 예시 파일은 Wan2.2 TI2V 5B 모델 파일명 기준이므로 집 PC의 파일명과 맞는지 확인하세요.
- 참조 이미지 워크플로(`COMFYUI_REFERENCE_WORKFLOW`)는 템플릿의 `{{imageN}}` 슬롯 수와 참조 수가 맞아야 합니다. 불일치하면 autopilot이 참조 없이 1회 자동 재시도합니다.

### 3-2. 한 줄 자동 실행 (집 PC 워커용)

```powershell
cd D:\storygen-studio
python scripts\run_autopilot.py ..\..\shots.bridge.json --kit D:\shorts-maker\assets\studio_kit --export-sian --json
```

- 기본 API: `http://127.0.0.1:3005/api` (`--api` 로 변경)
- `--kit`: `studio_kit` 파일을 SHA-256으로 찾아 `assetId`와 일치하는 자산을 import 시 함께 업로드합니다.
- `--export-sian`: 완료 후 `/api/bridge/export-sian`을 호출해 `SIAN_EXPORT_DIR\<slug>\`에 `shots.json`·`text-overlays.json`·`visuals.json`·`export-manifest.json`을 만들고, 이어서 실행할 `sian_to_video.py` 명령(`manifest.command.shell`)을 출력합니다.
- `--no-wait`: 트리거만 하고 종료. `--max-i2v N`: Wan2.2 i2v 최대 컷 수. `--project-id <id>`: 기존 프로젝트 덮어쓰기.
- 종료 코드: 0 성공 / 1 실행 실패·타임아웃 / 2 입력 오류. 로그는 stderr, `--json` 요약은 stdout.

### 3-3. UI 버튼

- **자동 실행**(작업대): 현재 프로젝트를 저장한 뒤 `POST /api/projects/:id/autopilot`을 호출하고, 진행률 바·컷별 상태를 폴링해 보여줍니다. 완료되면 갱신된 스토리보드를 다시 불러옵니다.
- **완제품 영상 내보내기**(헤더): 프로젝트를 저장하고 export-sian을 호출해 결과 폴더·파일 목록·실행 명령을 모달로 보여줍니다("명령 복사" 버튼 포함). 미해결 자산이 있으면 경고로 나열합니다.
- 최종 영상 조립은 출력된 명령을 `short-maker` 폴더에서 실행하거나 `manifest.command.shell`을 그대로 붙여넣어 실행합니다:

```powershell
cd D:\shorts-maker
python D:\storygen-studio\...\scripts\sian_to_video.py ... # manifest.command.shell 그대로
```

## 4. 동작 규칙 요약

- **내보내기 자산 경로**: ① `assetPaths`(수동 매핑) ② `<STORYGEN_DATA_DIR>\assets\<assetId>` ③ `<studio_kit>` SHA-256 인덱스. `SHORT_MAKER_DIR` 내부 파일은 상대 경로(`assets/studio_kit/...`), 외부 파일은 절대 경로로 `visuals.json`에 기록하고 `export-manifest.json`의 `assetPaths`·`unresolved`에 남깁니다.
- **자막**: `subtitle`이 있는 컷마다 `text-overlays.json` 1개. 첫 컷은 `display`/`center`/액센트 `#E1683C`, 그 외는 `headline`(20자 초과 시 `body`)/`lower-third`/`#2E2A26`.
- **Autopilot**: `kind: 'autopilot'`, 단계 `images`(60) → `i2v`(30) → `save`(10). 잠긴 컷은 기존 자산을 유지합니다. 이미지 생성 실패가 있으면 run 상태 `error`(성공한 컷은 저장), i2v 실패는 `i2vClip: {status:'fallback', fallback:'zoompan'}`으로 표시하고 계속합니다. 컷에는 `autopilot`, `i2vClip`, `still`이 저장됩니다.
- **한계**: 실제 GPU/Wan2.2 실측은 집 PC에서 확인해야 합니다(샌드박스는 mock ComfyUI HTTP 서버로만 검증). sian의 i2v 예산은 beat 순서로 소비되므로 `--max-i2v`는 설정된 i2v 컷 수를 넘기며, 최종 품질 보증은 `sian_to_video.py` 게이트 G1~G6가 담당합니다.
