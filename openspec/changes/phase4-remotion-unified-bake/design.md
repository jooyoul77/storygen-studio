# Design: phase4-remotion-unified-bake

## Context

- Phase 3: `bake.js`가 `SHORT_MAKER_DIR/scripts/sian_to_video.py`를 고정 호출한다. 성공 조건은 종료 코드 0 + `RESULT.ok !== false` + 최종 MP4 존재다.
- `sian_to_video.py`(short-maker): `<out-dir>/<name>.mp4`와 `<out-dir>/<name>_report.json`을 만들고, 마지막 줄에 `RESULT {ok, video, duration, gates, bytes}`를 출력한다. 게이트는 `G1_plan`·`G2_duration`(계획 ±0.35초)·`G3_audio`·`G4_format`(h264·해상도)·`G5_overlays`·`G6_grid`다. 게이트 하나라도 실패하면 `main`이 3을 반환하지만 **report와 MP4는 이미 디스크에 남아 있다**. 즉 "게이트 실패"와 "결과물 없음"이 같은 종료 코드로 뭉쳐 있었다.
- 2026-12-18 실측: `nasdaq_20261218` 7컷(계획 65.0초)에서 실제 59.93초가 나왔다. TTS 합성 길이가 계획보다 짧아 `G2_duration`만 실패했고(나머지 게이트 통과), 종료 코드 3 → `bake` 실패 → `결과물` 미등록.
- short-maker의 Remotion 프로젝트는 `SHORT_MAKER_DIR/studio/fusion/remotion`에 있고, `src/index.ts`·`src/Root.tsx`에 컴포지션 `FusionVideo`(1920×1080, props 기반 cuts)와 `Econ3D`가 등록돼 있다. `FusionVideo` props는 `format`·`style`·`cuts[{type, background, elements, motion}]`·`assets`·`audio`·`facts` 구조이고, `studio/fusion/props.py`가 스토리보드 JSON에서 이를 만든다. **세로(9:16) 뉴스 컴포지션은 아직 없다** — Phase 4는 그 자리를 계약(`StoryGenNews`)으로 명시하고, 입력·실행·등록 경로를 먼저 붙인다.
- `bakeSkills`가 참조하는 뉴스판 입력 계약: `docs/specs/news_props_v1.schema.json`, `docs/specs/news_composition_contract.md`.

## Goals / Non-Goals

**Goals:**

- 렌더러가 남긴 정상 MP4를 잃지 않는다: `files.video` 존재 + `G3_audio` + `G4_format` 통과면 등록, `G2_duration`은 경고.
- 렌더러를 **스킬 레지스트리**로 분리해 `cartoon`·`news`를 같은 굽기/진행률/취소/등록 경로에 꽂고, 후속 스킬(`rife`·`3d`·`voice_studio` 등)을 코드 수정 없이 등록할 수 있게 한다.
- 표준 브리지에 `template`·`news`(헤드라인·숫자 카드·차트·실사 컷)를 하위 호환으로 추가하고 JS/Python이 같은 규칙으로 검증한다.
- 뉴스 스킬이 브리지 → `storygen_news_props_v1` → Remotion 렌더 명령 → MP4 등록까지 이어지게 한다(mock으로 전 구간 검증).
- 기존 118개 테스트와 게이트를 깨지 않는다.

**Non-Goals:**

- short-maker 저장소 수정과 세로 뉴스 컴포지션(`StoryGenNews`)의 TSX 구현. 이 저장소는 계약·입력·실행만 담당하고, 컴포지션은 short-maker에서 등록한다.
- TTS/성우 합성(`voice_studio`) 실제 구현, 유료 API, 유튜브 업로드·외부 공개.
- 실제 Remotion/GPU 렌더 실측. 테스트는 mock 실행 파일과 임시 폴더만 쓴다(0원 원칙).

## Decisions

### D1. 스킬 레지스트리 계약 (`backend/src/services/bakeSkills/registry.js`)

어댑터는 아래 형태의 객체이며 `registerSkill()`가 형식을 검증한다.

```
{
  id: 'cartoon' | 'news' | ...        // /^[a-z][a-z0-9_]*$/ , 중복 등록은 오류
  label: '카툰(sian)'                  // UI 표시
  templates: ['cartoon'],              // 이 스킬이 맡는 bridge/project template 값
  aspects: ['9:16', '16:9'],           // 지원 화면 비율 (preflight 안내용)
  stages?: [{id, label, weight}],      // 기본 export/render/register
  check(ctx) -> object,                // 사전 점검. 문제면 한국어 Error
  prepare(ctx) -> { manifest, write() },// 입력 파일 생성(메모리)과 기록
  command(manifest, ctx) -> { command, args, cwd, env?, shell? },
  collect(ctx) -> { ok, videoPath, gates, warnings, duration, error? }
}
```

- `ctx` = `{ project, bridge, template, skillId, shortMakerDir, outDir, assetPaths, options, deps }`.
- `resolveSkill({ template, skillId })`: `skillId`가 있으면 그 스킬, 없으면 `templates`에 `template`(기본 `'cartoon'`)이 있는 첫 스킬. 없으면 한국어 오류("template에 맞는 굽기 스킬이 없습니다").
- 기본 등록은 `bakeSkills/index.js`에서 `cartoon`·`news`를 넣는다. 테스트는 `createRegistry()`로 격리된 레지스트리를 쓴다.
- `listSkills()`는 `{ id, label, templates, aspects, ready, reason }`을 돌려준다. `ready`는 `check()`를 빈 `shortMakerDir` 컨텍스트로 시도해 성공 여부로 판정하고, 실패 사유를 그대로 노출한다. `GET /api/bake/skills`가 이를 그대로 서빙한다.
- **새 스킬 추가 규약**(주열님 "나중에 영상에 필요한 스킬 등을 패치해 확장"): ① `bakeSkills/<id>.js`에 위 객체를 만들어 export, ② `bakeSkills/index.js`에 `registerSkill(require('./<id>'))` 한 줄 추가, ③ `templates`에 새 template 문자열(예: `'3d'`)을 선언하면 브리지 `project.template`만 바꿔 그 스킬이 선택된다. 굽기·진행률·취소·등록·API·UI는 손대지 않는다.

### D2. 굽기 오케스트레이션 (`bake.js`)

- `beginBake(story, options)`는 `resolveSkill()` → `skill.check(ctx)` → 진행률 job(`kind: 'bake'`, 스킬의 `stages` 또는 기본 3단계) → `skill.prepare()`/`write()` → `skill.command()` 스폰 → `collect()` 순서로 진행한다.
- 진행률: 스테이지 가중치 기본 `export 5 / render 85 / register 10`. `news`는 `prepare 10 / remotion 80 / register 10`.
- 로그·`RESULT` 파싱·취소 훅·40줄 보관은 기존과 동일하게 `bake.js`가 공통 처리한다.
- `collect()`가 `ok: true`면 `bake.js`가 MP4를 `data/videos/bake_<hash>.mp4`로 복사하고 `videos`에 `{url, poster, createdAt, kind:'bake', file, bytes, duration, skill}`을 추가한다. `skill` 필드로 어떤 어댑터가 만들었는지 남긴다(`cartoon`은 기존 항목과 호환).
- `collect()`의 `error`가 있으면 그 메시지로 실패 처리한다. `warnings`는 `run.warnings`에 합친다.

### D3. 관대한 등록 (`bakeReport.js` + `cartoon.collect`)

- `sianExport`가 `--json-out <renderDir>/<slug>_report.json`을 넘기고 `manifest.files.report`에 같은 경로를 남긴다(렌더러 기본값과 동일하지만 경로를 고정해 추측을 없앤다).
- `bakeReport.read(path)`는 파일이 없거나 JSON이 깨져도 `null`을 돌려준다(굽기 전체를 죽이지 않는다).
- 등록 판정(`bakeReport.decideSianRegistration({ exitCode, result, report, videoPath, bytes })`):
  1. `videoPath`가 없거나 0바이트 → `{ ok:false }`(등록불가).
  2. `gates.G3_audio.ok` 또는 게이트 없음, `gates.G4_format.ok` 또는 게이트 없음 → 오디오/포맷이 깨진 결과는 등록하지 않는다. 실패면 `{ ok:false, error }`.
  3. `exitCode === 0 && result.ok !== false` → 등록.
  4. `exitCode !== 0`이지만 2·3이 통과 → **등록 + 경고**. 실패 게이트 목록과 `G2_duration`의 `actual`/`expect`를 한국어 경고로 만든다: `"영상 길이가 계획과 다릅니다 (G2_duration: 59.93초 / 계획 65.0초) — 완제품은 등록했습니다"`.
  5. `G2_duration` 외 게이트(`G1_plan`·`G5_overlays`·`G6_grid`)가 실패해도 MP4가 정상이면 등록하되 경고를 남긴다(사용자 결과를 살리는 쪽이 우선). 단 `G0_render`만 있는 report(렌더 자체 실패)면 등록하지 않는다.
- `RESULT.ok === false`만으로 실패시키지 않고 위 report 규칙을 먼저 적용한다(기존 `nasdaq` 케이스가 정확히 이 경우다).

### D4. 브리지 확장 (`template`·`news`, 하위 호환)

- `project.template`: `"cartoon" | "news"`, 없으면 `"cartoon"`. 프로젝트 컬럼에도 같은 이름으로 저장한다.
- `project.news`(선택): `{ brand?, kicker?, headline?, ticker?[≤8], source? }` — 뉴스판 공통 값.
- `shots[].news`(선택): `{ headline?, chiron?, stats?[≤4], chart?, photo? }`
  - `stats[]`: `{ label(≤20), value(≤24), delta?(≤12), tone?('up'|'down'|'flat') }`
  - `chart`: `{ kind('line'|'bar'), title(≤40), unit?(≤12), source?(≤80), series[{label(≤12), value(number)}] (2~24점) }`
  - `photo`: `'real' | 'graphic'` — 이 컷이 실사진인지 그래픽 컷인지 구분(기본 `real`).
- 규칙: `template`이 `"cartoon"`인데 `project.news`/`shots[].news`가 있으면 오류(`news 블록은 template: 'news'일 때만 씁니다`). `template: 'news'`인데 `news` 블록이 전혀 없으면 오류(빈 뉴스판 금지).
- 변환: `bridgeToProject`가 `project.template`·`project.news`·`shots[].news`를 프로젝트로 옮기고, `projectToBridge`가 그대로 되돌린다(왕복 canonical diff 0). 값 정규화는 JS `cleanNews`/Python `_clean_news`가 같은 상한·기본값을 쓴다.
- 스키마: `docs/specs/shots_bridge_v1.schema.json`에 `template`·`news` 정의를 추가한다(`additionalProperties: false` 유지, 기존 픽스처는 그대로 통과).
- `fixtures/nasdaq_20261218.bridge.json`: `template: "news"`, 프로젝트 `news`(브랜드·킥커·티커·출처)와 컷별 `news`(1컷 지수 숫자 카드, 3컷 VIX 라인 차트, 4컷 실사 스트립=`photo: real`, 7컷 CTA)를 보강한다. 숫자는 픽스처 본문(24,384.68 / 3.99% / 20.41 / −14.14% / 5,153.66 / 1,340.62)만 쓴다.

### D5. 뉴스 입력 `storygen_news_props_v1` (`bakeSkills/newsProps.js`)

- 출력: `{ schema, generatedAt, template:'news', renderer{entry, composition, propsFile, cwd}, format{width,height,fps,frames,duration_s,aspect,transition_frames}, brand, kicker, headline, ticker[], source, palette{}, layout{}, shots[], assets{}, audio{}, warnings[] }`.
- `layout`은 화면 비율별 고정값(1080×1920 / 1920×1080)으로 헤드라인 배너·킥커·숫자 카드 행·차트 패널·치론·티커·출처 자리의 `[x,y,w,h]`를 담는다. 렌더러는 좌표를 계산하지 않고 그대로 그린다.
- `shots[]`: `{ index, id, start, end, duration, frames:[s,e], headline, chiron, stats[], chart, photo, background{kind,asset,kenburns}, line, subtitle }`.
- 자산: 컷 그림(실사/그래픽)을 `SHORT_MAKER_DIR/studio/fusion/remotion/public/news_<slug>/`로 복사하고 `assets[assetId] = "news_<slug>/<file>"`(Remotion `staticFile` 상대 경로)로 적는다. 해석은 `sianExport`의 자산 리졸버(명시 경로 → StoryGen `data/assets` → studio_kit)를 재사용한다. 해석 실패 자산은 `warnings`에 남기고 굽기를 중단하지 않는다.
- `audio`는 `{ file: null, muted: true }` — 나레이션 합성은 후속 `voice_studio` 스킬 몫이다(현재 Remotion 렌더는 `--muted`).

### D6. 뉴스 렌더 명령 (`bakeSkills/news.js`)

- `check(ctx)`: `SHORT_MAKER_DIR` 필수, `studio/fusion/remotion/package.json`·`src/index.ts` 존재 확인. 없으면 한국어 오류. `Root.tsx`가 있는데 요청 컴포지션 id를 선언하지 않으면 **렌더 전에 중단**하고, 컴포지션·계약 문서 경로를 담은 한국어 오류를 돌려준다(수 분짜리 doomed 렌더 방지). `Root.tsx`가 아예 없으면 경고만 남긴다.
- `command()`: `cwd=<remotion>`, `command=REMOTION_BIN || (win32 ? 'npx.cmd' : 'npx')`, `args=['remotion','render',entry,composition,<renderDir>/<slug>.mp4,'--props=<propsFile>','--concurrency='+(NEWS_CONCURRENCY||'50%'),'--muted']`, `shell=win32`(npx.cmd 해석), `env`에 `REMOTION_PROPS_DIR`·`PYTHONIOENCODING` 병합.
- `collect()`: `exitCode === 0`이고 MP4가 존재·비어있지 않으면 `ok`. 아니면 한국어 오류(종료 코드 + 마지막 로그). `<renderDir>/<slug>_report.json`에 `storygen_news_render_v1` 보고서(입력 props 경로·게이트 `N1_render`/`N2_file`/`N3_props`·경고)를 남겨 다른 스킬과 같은 방식으로 추적한다.
- 취소는 `bake.js`의 공통 `stopProcess`가 처리한다(win32 `taskkill /T`, POSIX SIGTERM→SIGKILL).

### D7. API·저장·프론트엔드

- `stories`에 `template TEXT DEFAULT 'cartoon'`·`news TEXT` 컬럼을 멱등 추가하고 `toStory`/`saveStory`가 읽고 쓴다.
- `POST /api/projects/:id/bake` body `{ template?, skill? }` — 저장된 프로젝트 값보다 요청 값이 우선한다. `GET /api/bake/skills` = `{ skills:[{id,label,templates,aspects,ready,reason}] }`.
- 프론트: `App`이 `template` 상태를 갖고 `open()`/`persist()`에 포함한다. `Workspace`는 작업대 버튼 줄에 `카툰(sian)`/`뉴스(Remotion)` 선택(저장된 template 기본)을 두고, `완제품 굽기`는 선택값을 `bakeProjectApi(id, { template })`로 보낸다. 결과물 카드 제목은 `video.skill === 'news'`면 `완제품(뉴스)`.

## Risks / Trade-offs

- **관대한 등록의 위험**: 길이가 계획과 다른 영상을 등록하면 사용자가 잘린 결과를 받을 수 있다. 그래서 `G3_audio`·`G4_format`·파일 존재를 필수로 두고, 길이 차이는 초 단위 수치와 함께 경고로 화면·run 요약에 남긴다(조용한 통과 없음).
- **뉴스 컴포지션 부재**: short-maker에 세로 뉴스 컴포지션이 없으면 실제 렌더는 그 단계에서 실패한다. 실패는 한국어 오류 + 렌더 로그 마지막 줄로 표면화되고, 무엇을 등록해야 하는지는 `docs/specs/news_composition_contract.md`에 적어 둔다. mock 테스트로 실행 경로 자체는 검증한다.
- **short-maker `public/` 쓰기**: Remotion `staticFile` 제약 때문에 자산을 `public/news_<slug>/`에 복사한다. `public/`은 이미 props.py가 쓰는 생성 폴더이며, `<slug>` 폴더만 만든다(기존 `plates/` 불변).
- **npx 프로세스 트리**: 취소 시 `npx` 아래 node가 남을 수 있다. win32는 `taskkill /T`, POSIX는 SIGTERM 후 5초 뒤 SIGKILL로 기존 정책을 그대로 따르고, 한계로 기록한다.
- **폴링/대기 없음**: Remotion 진행률은 로그 이정표 기반 근사치(현재 sian과 같은 수준)다.

## Migration

- 기존 프로젝트 행: `template` 컬럼이 없으면 `'cartoon'`으로 읽힌다. `news`는 `null`.
- 기존 브리지 문서: `template`·`news`가 없으므로 `cartoon`으로 해석되고 검증·왕복 결과는 이전과 같다(`fixtures/rabbit_bathroom_7.json` canonical diff 0 유지).
- 기존 `videos` 항목: `skill` 필드가 없어도 `kind: 'bake'`로 재생된다.
