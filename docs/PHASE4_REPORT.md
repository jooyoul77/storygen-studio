# StoryGen-Atelier 포크 — Phase 4 실행 보고

- 일시: 2026-12-18 (KST)
- 위치: `/workspace/storygen-studio` (branch `main`, origin `jooyoul77/storygen-studio`)
- OpenSpec change: `phase4-remotion-unified-bake` (`bake-skills`, `news-overlay`)
- 범위: **① 완제품 등록 안정화(exit 3 때문에 버려지던 MP4 살리기) ② 확장 가능한 굽기 스킬 레지스트리 ③ Remotion 뉴스판·차트 브리지/어댑터**. 유료 API·유튜브 업로드·외부 공개 없음.

## 1. 산출물

| 구분 | 경로 | 비고 |
|---|---|---|
| 스킬 레지스트리 | `backend/src/services/bakeSkills/registry.js` | `createRegistry/registerSkill/getSkill/listSkills/resolveSkill`, 계약 검증·중복·미지 template 한국어 오류 |
| 카툰 스킬 | `backend/src/services/bakeSkills/cartoon.js` | sian 어댑터(`check/prepare/command/collect`), `--json-out` 고정 |
| 뉴스 스킬 | `backend/src/services/bakeSkills/news.js` | Remotion `StoryGenNews` 렌더 어댑터, `REMOTION_BIN`/`NEWS_COMPOSITION`/`NEWS_ENTRY`/`NEWS_CONCURRENCY` |
| 뉴스 입력 | `backend/src/services/bakeSkills/newsProps.js` | 브리지 → `storygen_news_props_v1`(레이아웃·숫자 카드·차트·실사 컷·티커·자산 staging) |
| 기본 등록 | `backend/src/services/bakeSkills/index.js` | `cartoon`·`news` 등록 + `describeSkills()` |
| 등록 판정 | `backend/src/services/bakeReport.js` | report 읽기(없거나 깨져도 null)·실패 게이트·`G2_duration` 경고 판정 |
| 굽기 오케스트레이션 | `backend/src/services/bake.js` | 레지스트리 기반 실행, 스킬 stages, `videos.skill` 기록, 취소·타임아웃 유지 |
| sian 내보내기 | `backend/src/services/sianExport.js` | `manifest.files.report`·`--json-out`, 자산 리졸버 export(뉴스 재사용) |
| 브리지 계약(JS) | `backend/src/services/bridgeContract.js` | `project.template`·`project.news`·`shots[].news` 검증·왕복, `cleanTemplate/cleanShotNews/cleanProjectNews` |
| 브리지 계약(Python) | `scripts/sg_bridge.py` | 같은 규칙의 `_clean_template/_clean_shot_news/_clean_project_news`, 교차 검증 |
| 스키마 | `docs/specs/shots_bridge_v1.schema.json` | `template`, `news_project`, `news_shot`, `news_stat`, `news_chart` 정의 |
| 뉴스 props 스키마 | `docs/specs/news_props_v1.schema.json` | 좌표·숫자 카드·차트·실사 컷 포함 |
| 컴포지션 계약 | `docs/specs/news_composition_contract.md` | short-maker가 등록할 `StoryGenNews` 규격 |
| 픽스처 | `fixtures/nasdaq_20261218.bridge.json` | `template: "news"` + 프로젝트/컷 뉴스 메타 보강 |
| 저장 | `backend/src/services/galleryStore.js` | `stories.template`(기본 `cartoon`)·`stories.news` 컬럼(멱등 추가) |
| API | `POST /api/projects/:id/bake`(`template`/`skill`), `GET /api/bake/skills` | `backend/src/controllers/projectController.js`, `backend/src/routes/bakeRoutes.js` |
| 프론트엔드 | `frontend/src/{api.js,App.jsx,Workspace.jsx}` | 렌더러 선택(카툰/뉴스)·template 저장/전달, 결과물 `완제품(뉴스)` 표시 |
| 테스트 | `backend/test/bakeSkills.test.js`(신규 14), `bake.test.js`(+2), `bridgeContract.test.js`(+4), `sgBridge.test.js`(+2) | mock sian·mock `remotion` 실행 파일, 임시 data dir |
| 설정 | `backend/.env.example` | `NEWS_COMPOSITION`, `NEWS_ENTRY`, `NEWS_CONCURRENCY`, `REMOTION_BIN` |

## 2. ① 완제품 등록 안정화 (exit code 3 문제)

- 이제 `bake`가 렌더러의 `<renderDir>/<slug>_report.json`을 읽는다(경로는 `sianExport`가 `--json-out`으로 고정).
- 등록 규칙:
  1. `files.video`가 **실제로 있고 0바이트가 아님** — 필수.
  2. `G3_audio`·`G4_format`이 **실패하지 않음** — 필수(오디오/포맷이 깨진 결과는 등록하지 않음).
  3. `G0_render`만 있는 report(렌더 자체 실패)는 등록하지 않음.
  4. 위를 통과했는데 종료 코드가 0이 아니면 **등록 + 경고**. 실패 게이트를 모두 경고로 남긴다.
- `nasdaq_20261218` 실제 케이스(59.93초 / 계획 65.0초, `G2_duration`만 실패)는 이제 이렇게 남는다:
  - 진행률 `done`, `결과물` 탭 등록, `run.warnings`에
    `영상 길이가 계획과 다릅니다 (G2_duration: 59.93초 / 계획 65초) — 완제품은 등록했습니다`.
- `RESULT.ok === false`만으로 실패시키지 않는다(위 report 규칙을 먼저 적용).

## 3. ② 굽기 스킬 레지스트리 (확장 포인트)

- 어댑터 계약: `{ id, label, templates[], aspects[], stages?, check(ctx), prepare(ctx), command(manifest, ctx), collect(ctx) }`.
- 기본 등록: `cartoon`(`templates: ['cartoon']`), `news`(`templates: ['news']`).
- **새 영상 스킬 추가 방법(코드 수정 없이 굽기·진행률·취소·등록·API·UI 재사용)**:
  1. `backend/src/services/bakeSkills/<id>.js`에 위 계약 객체를 만든다.
  2. `backend/src/services/bakeSkills/index.js`에 `registerSkill(require('./<id>'))` 한 줄 추가.
  3. `templates`에 새 값(예: `'3d'`, `'voice_studio'`)을 선언한다.
  4. 브리지/프로젝트의 `project.template`만 그 값으로 바꾸면 그 스킬이 선택된다.
- `GET /api/bake/skills` → `{ skills: [{ id, label, templates, aspects, stages, ready, reason, warnings }] }`
  (`ready`는 각 스킬 `check()` 결과, 실패 사유는 한국어).
- 테스트 `a future skill only needs a module, a registration and a template value`가 이 규약을 고정한다(스텁 `3d` 스킬).

## 4. ③ Remotion 뉴스판·차트 브리지

- 브리지 옵션 필드(하위 호환):
  - `project.template`: `cartoon` | `news` (없으면 cartoon)
  - `project.news`: `brand`, `kicker`, `headline`, `ticker`(≤8), `source`
  - `shots[].news`: `headline`(≤90), `chiron`(≤40), `stats`(≤4: label/value/delta/tone), `chart`(kind line|bar, title≤40, unit, source≤80, series 2~24점), `photo`(`real`|`graphic`)
  - 규칙: news 블록은 `template: 'news'`일 때만 / news 템플릿에는 news 블록 1개 이상 필요.
- `fixtures/nasdaq_20261218.bridge.json`에 실제 값만으로 뉴스 메타를 넣었다:
  - 1컷 지수 숫자 카드(나스닥 24,384.68 / S&P 500 7,182.52 / 다우 48,893.14) + 상승률 바 차트(3.99 / 2.99 / 2.04 / 2.15)
  - 3컷 VIX 20.41(−14.14%) 카드 + 고점 대비 하락률 차트(−15 / −50)
  - 4컷 `photo: "real"`(비트코인·금·원유 실사 스트립)
  - 7컷 CTA 헤드라인, 프로젝트 티커 5줄·브랜드·출처
- 뉴스 굽기 흐름:
  1. `newsProps.build()` → `news-props.json`(`storygen_news_props_v1`, 1080×1920 / 1920×1080 레이아웃 좌표 확정)
  2. 컷 그림을 `<SHORT_MAKER_DIR>/studio/fusion/remotion/public/news_<slug>/`로 복사, `staticFile` 상대 경로로 기록
  3. `npx remotion render src/index.ts StoryGenNews <renderDir>/<slug>.mp4 --props=… --concurrency=50% --muted` (cwd=remotion 프로젝트)
  4. 종료 코드 0 + MP4 존재 → `결과물` 등록(`skill: "news"`), `storygen_news_render_v1` 보고서(`N1_render`/`N2_file`/`N3_props`) 기록
- **short-maker 쪽 남은 일(이 저장소 범위 밖)**: 세로 뉴스 컴포지션 `StoryGenNews` TSX 구현·`Root.tsx` 등록. 규격은 `docs/specs/news_composition_contract.md`에 고정했다. 현재 short-maker Remotion에는 `FusionVideo`(1920×1080)·`Econ3D`만 있고, `FusionVideo`의 배경 레이어가 1920×1080 고정이라 세로판을 그대로 쓸 수 없다. 컴포지션이 등록되면 StoryGen 쪽 수정 없이 렌더가 이어진다.

## 5. 게이트 결과 (2026-12-18)

- `npx -y @fission-ai/openspec validate --all --strict` → **5 passed, 0 failed**
- `cd backend && npm test` → **140 tests, 140 pass, 0 fail** (Phase 3: 118)
- `cd frontend && npm run build` → 성공 (vite 4.5.14, 761 modules)
- `python3 scripts/sg_bridge.py roundtrip fixtures/rabbit_bathroom_7.json` → `diff 0`
- `python3 scripts/sg_bridge.py roundtrip fixtures/nasdaq_20261218.bridge.json` → `diff 0`
- `python3 scripts/sg_bridge.py validate fixtures/nasdaq_20261218.bridge.json` → `valid`
- 신규 `node --test test/bakeSkills.test.js` → 14 pass (레지스트리·관대한 등록·뉴스 props/스키마·mock Remotion 전 구간)
- 실 Remotion 렌더·GPU·TTS는 실측하지 않았다(테스트는 mock 실행 파일).

## 6. 집 PC 사용 방법 (git pull 후)

```powershell
cd D:\storygen-studio
git pull origin main
# backend\.env 에 Phase 4 값 추가 (아래)
.\start_studio.ps1
```

```ini
SHORT_MAKER_DIR=D:\shorts-maker
NEWS_COMPOSITION=StoryGenNews
NEWS_ENTRY=src/index.ts
NEWS_CONCURRENCY=50%
# REMOTION_BIN=   # 비우면 npx / Windows npx.cmd
```

1. 작업대에서 `카툰(sian)` / `뉴스(Remotion)` 중 하나를 고른다(프로젝트에 저장된다).
2. `완제품 굽기` → 진행률 패널에 스킬 단계(`내보내기 → sian 렌더` 또는 `뉴스판 입력 → Remotion 렌더`)가 보인다.
3. 길이 경고가 있어도 완제품이 `결과물` 탭에 등록되며, 경고는 실행 요약에 남는다.
4. 뉴스를 고르면 `StoryGenNews` 컴포지션이 short-maker에 등록돼 있어야 렌더가 된다. 없으면 렌더를 시작하지 않고 `Remotion 컴포지션 StoryGenNews이 …Root.tsx에 없습니다 … 카툰(sian)으로 바꾸세요`라는 400 안내가 바로 나온다(수 분짜리 실패 렌더를 막는다).

## 7. 한계·다음 단계

- `StoryGenNews` 컴포지션(short-maker) 미구현 — 규격만 확정. 다음 작업은 short-maker에서 TSX 구현 + `qa.py` 게이트 재사용.
- 뉴스판은 `--muted` 렌더다. 나레이션 합성은 후속 `voice_studio` 스킬(레지스트리에 그대로 등록하면 된다).
- 취소 시 `npx` 아래 node 프로세스가 남을 수 있다(win32 `taskkill /T`, POSIX SIGTERM→SIGKILL 정책 유지).
- Remotion 진행률은 로그 이정표 기반 근사치다.
- 유튜브 업로드·외부 공개는 여전히 하지 않는다.
