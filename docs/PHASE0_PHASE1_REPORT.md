# StoryGen-Atelier 포크 — Phase 0+1 실행 보고

- 일시: 2026-12-18 (KST)
- 위치: `/workspace/storygen-studio` (upstream `0xsline/StoryGen-Atelier@5503c8c` 기반 로컬 포크, remote `upstream` 보존)
- 브랜치: `feat/phase0-phase1` → `main` (fast-forward)
- OpenSpec: `@fission-ai/openspec` 2.x 설치, `openspec init --tools claude --language ko`

## 1. 산출물

| 구분 | 경로 | 비고 |
|---|---|---|
| OpenSpec change 1 | `openspec/changes/add-bridge-contract/` | proposal/design/tasks + `specs/bridge-contract/spec.md` |
| OpenSpec change 2 | `openspec/changes/phase0-phase1-core/` | `project-core`, `free-text-chain`, `comfyui-batch`, `progress-tracker` 스펙 |
| 브리지 스키마 | `docs/specs/shots_bridge_v1.schema.json` | 9:16(1080×1920)/16:9(1920×1080), duration 1~15(0.5), visual split/clip/still |
| 7컷 골든 fixture | `fixtures/rabbit_bathroom_7.json` | 3/4/5/4/6/6/7 = 35.0초, 컷4 제품 still, 컷5 split(전/후), 컷7 CTA |
| Python 브리지 | `scripts/sg_bridge.py` | validate / to-project / to-bridge / roundtrip |
| 무료 텍스트 체인 | `scripts/free_llm_chain.py`, `backend/src/services/freeTextService.js` | Groq → NVIDIA → K-EXAONE, regex JSON 추출, response_format 400 재시도 |
| 진행률 | `backend/src/services/{progress,sianProgress}.js`, `routes/progressRoutes.js` | `GET /api/progress/:id`, `?active=1`, sian 로그 파서 |
| ComfyUI 순차 배치 | `backend/src/services/comfyBatch.js` | 이미지 전 컷 → i2v 전 컷, 동시성 1, maxI2v, i2v 실패 zoompan 폴백 |
| DB 단일화 | `backend/src/services/db.js` | WAL + busy_timeout 5000, 4개 저장소가 공유 |
| Windows 시작 | `start_studio.ps1`, `start_studio.bat`, `backend/.env.example` | Node≥22, npm ci, ffmpeg 확인, 3005/5180, 로그 tail |

## 2. 게이트 결과 (2026-12-18)

- `cd backend && npm test` → **91 tests, 91 pass, 0 fail**
- `cd frontend && npm run build` → **성공** (vite 4.5.14, 761 modules)
- `python3 scripts/sg_bridge.py validate fixtures/rabbit_bathroom_7.json` → `valid`
- `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json` → `diff 0`
- `python3 scripts/free_llm_chain.py --self-test` → `self-test ok`
- `openspec validate add-bridge-contract --strict` → valid
- `openspec validate phase0-phase1-core --strict` → valid
- `openspec validate --all --strict` → 2 passed, 0 failed

## 3. 커밋

```
1b5522d docs(openspec): init OpenSpec and add bridge-contract + phase0-phase1-core changes
ef9d9ac docs(openspec): complete phase0-phase1 tasks and align progress percentage scenario
d4477ec feat(bridge): shots.bridge.json v1 contract, 7-shot fixture, sg_bridge.py round-trip and cleanShot field preservation
29978d7 feat(core): 9:16/16:9 aspect, 1-15s durations, single WAL db, local hold/kenburns, zero-cost defaults and Windows start script
ec42b73 feat(free-llm): Groq->NVIDIA->K-EXAONE text chain with regex JSON extraction and manual fallback
73021ef feat(progress): sequential ComfyUI batch planner and render/ComfyUI/sian job progress API
d3f281b chore: ignore Python caches and runtime logs
```

## 4. 실행 방법 (집 PC Windows)

```powershell
cd D:\storygen-studio   # (이 포크를 복사한 위치)
# 필요 시: backend\.env.example → backend\.env 복사 후 유료 키는 빈 값 유지
.\start_studio.ps1
# 브라우저: http://127.0.0.1:5180
```

- `.env` 기본값: `LLM_PROVIDER=free_chain`, `IMAGE_PROVIDER=comfyui`, `VIDEO_PROVIDER=local`, `TTS_PROVIDER=off`, 유료 키 공백.
- 무료 텍스트 체인 키(`GROQ_API_KEY` 등)는 집 PC 환경변수/`.env`에만 넣는다. 키가 없으면 `manual` 폴백(줄당 1컷 스크립트)으로 계약·편집은 계속 동작한다.
- 브리지 왕복 CLI: `python scripts\sg_bridge.py roundtrip fixtures\rabbit_bathroom_7.json`

## 5. 남은 일 / 차단

- **GitHub 원격 푸시 미완**: 현재 GitHub 연결 토큰에 `createRepository` 권한이 없어 `jooyoul77/storygen-studio` 저장소를 만들지 못했다. 로컬 커밋은 준비되어 있고 `origin` URL은 `https://github.com/jooyoul77/storygen-studio.git`로 설정되어 있다. 저장소를 만든 뒤 `git push -u origin main` 한 번이면 된다.
- **PowerShell 실기동 검증 미수행**: 샌드박스에 PowerShell 런타임이 없어 `start_studio.ps1`은 정적 테스트(`backend/test/startScript.test.js`)로만 고정했다. 집 PC 첫 실행에서 확인 필요.
- **Phase 2 범위**: `/api/bridge/export-sian`(shots.json/text-overlays.json/visuals.json 쓰기)은 이번 change에 포함하지 않았다.
- **유료 제공자 코드 잔존**: 기본값·autoProvider에서 배제했고 테스트로 고정했지만 Vertex/MiniMax/Grok 코드 자체는 남아 있다(명시적 env 설정 시에만 동작).
- **UI 한국어**: 새로 만든 비율 선택·길이·브리지·진행률 라벨은 한국어로 넣었고, 업스트림의 나머지 UI 문구(중국어)는 전면 번역하지 않았다.
