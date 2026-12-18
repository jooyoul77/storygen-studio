# StoryGenNews — short-maker 쪽 Remotion 컴포지션 계약 (Phase 4)

StoryGen의 `news` 굽기 스킬은 **이미 존재하는** short-maker Remotion 프로젝트
(`SHORT_MAKER_DIR/studio/fusion/remotion`)에 입력 JSON을 넘기고 `remotion render`를 실행한다.
short-maker 쪽에서 아래 컴포지션 하나를 등록하면 StoryGen에서 뉴스 프로젝트를 그대로 구울 수 있다.

> 현재 short-maker에 등록된 컴포지션은 `FusionVideo`(1920×1080, 스토리보드 v2 기반)와 `Econ3D`(1920×1080)다.
> 세로(9:16) 뉴스판은 아직 없으므로, StoryGen은 `StoryGenNews`라는 **계약**을 먼저 고정하고
> 입력·실행·등록 경로를 붙여 둔다(mock 테스트로 경로 검증).

## 1. 컴포지션

| 항목 | 값 |
|---|---|
| `id` | `StoryGenNews` (환경 변수 `NEWS_COMPOSITION`으로 변경 가능) |
| entry | `src/index.ts` (환경 변수 `NEWS_ENTRY`) |
| 크기 | props의 `format.width` × `format.height` — `1080×1920`(9:16) 또는 `1920×1080`(16:9) |
| fps | props의 `format.fps` (StoryGen 기본 30) |
| 길이 | props의 `format.frames` (`calculateMetadata`로 props 기반 지정 권장) |
| 오디오 | 기본은 StoryGen이 `--muted`로 렌더한다. 프로젝트에 `voice` 트랙이 있으면 props `audio`가 `{ file: "voice_<slug>/dialogue.wav", muted: false, duration_s }`로 채워지고, WAV가 `<remotion>/public/voice_<slug>/`에 미리 복사된다(`docs/specs/voice_studio_contract.md` §7). 컴포지션이 `audio.file`을 `staticFile`로 읽어 재생하는 것은 short-maker 몫이다. |

`Root.tsx` 예:

```tsx
<Composition
  id="StoryGenNews"
  component={StoryGenNews}
  width={1080} height={1920} fps={30} durationInFrames={1950}
  defaultProps={defaultNewsProps}
  calculateMetadata={({props}) => ({
    durationInFrames: props.format.frames,
    width: props.format.width,
    height: props.format.height,
    fps: props.format.fps,
  })}
/>
```

## 2. 입력(props)

- 스키마: `docs/specs/news_props_v1.schema.json` (`storygen_news_props_v1`)
- 파일: `<export outDir>/news-props.json`, 렌더 명령의 `--props=<그 경로>`
- `layout`의 사각형 `[x, y, w, h]`은 **이미 확정된 좌표**다. 렌더러는 계산하지 말고 그대로 쓴다.
- 컷 배경: `assets[background.asset]` = Remotion `staticFile` 상대 경로(`news_<slug>/...`).
  파일은 StoryGen이 `<remotion>/public/` 아래에 미리 복사해 둔다.
- `shots[i].photo`: `"real"`(실사 사진 컷) / `"graphic"`(그래픽·도식 컷). 실사 컷은 사진을
  주인공으로(전면 배경 + 스크림 + 하단 치론), 그래픽 컷은 패널 위주로 구성한다.
- `shots[i].stats`: 숫자 카드(라벨·값·델타·상승/하락 색). `layout.stats` 안에 가로로 균등 배치.
- `shots[i].chart`: `kind` `line`|`bar`, `series` 2~24점, `source` 배지. 축 눈금·숫자는 그리지 않는다
  (기존 뉴스판 규칙: 축 숫자 금지, 출처만 표기).
- 프로젝트 공통: `headline`(상단 헤드라인 배너), `kicker`, `brand`, `ticker`(하단 흐르는 띠), `source`.
- `audio`: `{ file, url, muted, duration_s }`. `file`은 `public/` 기준 상대 경로(`voice_<slug>/dialogue.wav`)이고, `muted: false`면 렌더 명령의 `--muted`를 빼야 한다(StoryGen이 음성 트랙이 있을 때 조정). `file: null`이면 그대로 무음 렌더.

## 3. 렌더 명령 (StoryGen이 실행)

```
cwd = <SHORT_MAKER_DIR>/studio/fusion/remotion
npx remotion render src/index.ts StoryGenNews <renderDir>/<slug>.mp4 \
  --props=<outDir>/news-props.json --concurrency=50% --muted
```

- `REMOTION_BIN`으로 실행 파일을 바꿀 수 있다(테스트는 mock 스크립트를 쓴다).
- `NEWS_CONCURRENCY`(기본 `50%`) — Remotion이 `auto`를 거부하는 이슈 회피값.
- 종료 코드 0 + `<renderDir>/<slug>.mp4` 존재 → StoryGen이 `결과물` 탭에 등록한다.
- 실패 시 StoryGen은 종료 코드와 렌더 로그 마지막 줄을 한국어 오류로 보여 준다.

## 4. short-maker에서 할 일 (후속)

1. `src/components/StoryGenNews.tsx` 구현 — 위 props만 읽는 순수 컴포넌트
   (`layout` 좌표, `stats`, `chart`, `photo`, `ticker`, `chiron`).
2. `src/Root.tsx`에 `Composition id="StoryGenNews"` 등록 + `calculateMetadata`.
3. `studio/fusion/qa.py` 게이트를 뉴스판 기준으로 재사용(해상도·프레임 수·떨림·밀도).
4. 세로 9:16과 가로 16:9 두 레이아웃을 같은 컴포넌트로 처리(`layout`이 좌표를 모두 준다).
