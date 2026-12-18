#!/usr/bin/env python3
"""StoryGen-Atelier 포크 ↔ short-maker 사이의 파일 계약 브리지.

`shots.bridge.json` v1을 검증하고 StoryGen v2 프로젝트 JSON으로/부터 변환한다.
표준 라이브러리만으로 동작하며, jsonschema가 있으면 스키마 검증에 사용한다.
런타임 HTTP 호출은 하지 않는다.
"""
from __future__ import annotations

import argparse
import copy
import difflib
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = ROOT / "docs" / "specs" / "shots_bridge_v1.schema.json"

ASPECTS = {
    "9:16": {"width": 1080, "height": 1920},
    "16:9": {"width": 1920, "height": 1080},
}
DEFAULT_ASPECT = "9:16"
SCHEMA_ID = "shots_bridge_v1"
TEMPLATES = ("cartoon", "news")
TONES = ("up", "down", "flat")
CHART_KINDS = ("line", "bar")
PHOTO_KINDS = ("real", "graphic")
MAX_TICKER = 8
MAX_STATS = 4
MIN_SERIES = 2
MAX_SERIES = 24


class BridgeError(ValueError):
    """계약 위반."""


def _half_step(value) -> float:
    """1~15초, 0.5초 스텝 숫자로 정규화한다."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise BridgeError(f"duration must be a number, got {value!r}")
    number = float(value)
    if not math.isfinite(number) or number < 1 or number > 15:
        raise BridgeError(f"duration out of range (1-15): {value!r}")
    if abs(number * 2 - round(number * 2)) > 1e-9:
        raise BridgeError(f"duration must be on a 0.5 step: {value!r}")
    return round(number, 1)


def _tenth(value: float) -> float:
    return round(float(value) + 1e-9, 1)


def _schema_validate(doc: dict) -> list[str]:
    try:
        import jsonschema  # type: ignore
    except Exception:
        return _fallback_schema_errors(doc)
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    validator = jsonschema.Draft202012Validator(schema)
    errors = []
    for err in sorted(validator.iter_errors(doc), key=lambda e: list(e.path)):
        loc = "/".join(str(p) for p in err.path) or "(root)"
        errors.append(f"schema: {loc}: {err.message}")
    return errors


def _fallback_schema_errors(doc: dict) -> list[str]:
    """jsonschema가 없는 환경에서 핵심 규칙만 검사한다."""
    errors = []
    if doc.get("schema") != SCHEMA_ID:
        errors.append("schema: must be shots_bridge_v1")
    project = doc.get("project")
    if not isinstance(project, dict):
        return errors + ["schema: project missing"]
    aspect = project.get("aspect")
    if aspect not in ASPECTS:
        errors.append(f"schema: /project/aspect: unsupported aspect {aspect!r}")
    else:
        preset = ASPECTS[aspect]
        if project.get("width") != preset["width"] or project.get("height") != preset["height"]:
            errors.append("schema: /project: dimensions disagree with aspect")
    shots = doc.get("shots")
    if not isinstance(shots, list) or not (1 <= len(shots) <= 12):
        errors.append("schema: /shots: must contain 1 to 12 items")
        return errors
    for i, shot in enumerate(shots):
        try:
            _half_step(shot.get("duration"))
        except BridgeError as exc:
            errors.append(f"schema: /shots/{i}/duration: {exc}")
        if shot.get("mode") != "hold":
            errors.append(f"schema: /shots/{i}/mode: only hold is allowed")
        if len(shot.get("references") or []) > 4:
            errors.append(f"schema: /shots/{i}/references: maxItems 4")
    return errors


def validate_bridge(doc: dict) -> list[str]:
    """스키마 + 교차 필드 검증. 오류 문자열 목록을 돌려준다."""
    if not isinstance(doc, dict):
        return ["document must be a JSON object"]
    errors = _schema_validate(doc)
    if errors:
        return errors
    project = doc.get("project") or {}
    aspect = project.get("aspect")
    if aspect not in ASPECTS:
        return [f"project.aspect: must be one of {sorted(ASPECTS)}"]
    preset = ASPECTS[aspect]
    if project.get("width") != preset["width"] or project.get("height") != preset["height"]:
        errors.append(
            f"project: {aspect} requires {preset['width']}x{preset['height']}, "
            f"got {project.get('width')}x{project.get('height')}"
        )
    shots = doc.get("shots") or []
    total = 0.0
    for i, shot in enumerate(shots):
        if shot.get("shot") != i + 1:
            errors.append(f"shots[{i}].shot: expected {i + 1}, got {shot.get('shot')!r}")
        try:
            duration = _half_step(shot.get("duration"))
        except BridgeError as exc:
            errors.append(f"shots[{i}].duration: {exc}")
            continue
        start = _tenth(total)
        end = _tenth(total + duration)
        if "start" in shot and abs(float(shot["start"]) - start) > 1e-6:
            errors.append(f"shots[{i}].start: expected {start}, got {shot['start']}")
        if "end" in shot and abs(float(shot["end"]) - end) > 1e-6:
            errors.append(f"shots[{i}].end: expected {end}, got {shot['end']}")
        total = end
    declared = project.get("duration_s")
    if not isinstance(declared, (int, float)) or abs(float(declared) - _tenth(total)) > 1e-6:
        errors.append(
            f"project.duration_s: expected {_tenth(total)} from shot sum, got {declared!r}"
        )
    template = None
    try:
        template = _clean_template(project.get("template"))
    except BridgeError as exc:
        errors.append(f"project.template: {exc}")
    if template == "news" and not _has_news_blocks(doc):
        errors.append("project.template: a news template needs at least one news block")
    if template != "news" and _has_news_blocks(doc):
        errors.append("project.template: news blocks are only allowed with template 'news'")
    if "news" in project:
        if not isinstance(project["news"], dict):
            errors.append("project.news: must be an object")
        else:
            try:
                _clean_project_news(project["news"])
            except BridgeError as exc:
                errors.append(f"project.news: {exc}")
    for i, shot in enumerate(shots):
        if "news" not in shot:
            continue
        if not isinstance(shot["news"], dict):
            errors.append(f"shots[{i}].news: must be an object")
            continue
        try:
            _clean_shot_news(shot["news"])
        except BridgeError as exc:
            errors.append(f"shots[{i}].news: {exc}")
    return errors


def _clean_motion(motion):
    if isinstance(motion, dict):
        out = {"kind": motion.get("kind") or "still"}
        if out["kind"] not in ("still", "kenburns", "i2v"):
            raise BridgeError(f"unsupported motion.kind: {out['kind']!r}")
        if motion.get("preset"):
            if motion["preset"] not in ("push_in", "pull_out", "pan_lr", "shake"):
                raise BridgeError(f"unsupported motion.preset: {motion['preset']!r}")
            out["preset"] = motion["preset"]
        if out["kind"] == "kenburns" and "preset" not in out:
            out["preset"] = "push_in"
        if motion.get("i2v_prompt"):
            out["i2v_prompt"] = str(motion["i2v_prompt"])[:2000]
        return out
    if isinstance(motion, str) and motion.strip():
        return {"kind": "still"}
    return {"kind": "still"}


def _clean_subtitle(subtitle):
    if not isinstance(subtitle, dict) or not subtitle.get("text"):
        return None
    out = {"text": str(subtitle["text"])[:120]}
    emphasis = subtitle.get("emphasis")
    if isinstance(emphasis, list) and emphasis:
        out["emphasis"] = [str(x)[:40] for x in emphasis[:8]]
    return out


def _clean_sfx(sfx):
    if not isinstance(sfx, list):
        return None
    items = [str(x)[:80] for x in sfx if isinstance(x, str) and x.strip()][:8]
    return items or None


def _clean_references(refs):
    if not isinstance(refs, list):
        return None
    out = []
    for i, ref in enumerate(refs[:4]):
        if not isinstance(ref, dict) or not ref.get("assetId"):
            continue
        slot = ref.get("slot") or f"S{i + 1}"
        kind = ref.get("kind") if ref.get("kind") in ("character", "scene", "prop") else "character"
        rid = ref.get("id") or ref.get("name") or kind
        out.append({
            "slot": slot,
            "kind": kind,
            "id": str(rid)[:80],
            "assetId": str(ref["assetId"]),
        })
    return out or None


def _clean_still(still):
    if not isinstance(still, dict) or not still.get("assetId"):
        return None
    source = still.get("source")
    if source not in ("studio_kit", "upload", "comfyui"):
        source = "upload"
    return {"assetId": str(still["assetId"]), "source": source}


def _clean_visual(visual):
    if not isinstance(visual, dict):
        return {"kind": "still"}
    kind = visual.get("kind")
    if kind == "split":
        files = visual.get("files")
        labels = visual.get("labels")
        if not (isinstance(files, list) and len(files) == 2 and isinstance(labels, list) and len(labels) == 2):
            raise BridgeError("split visual requires 2 files and 2 labels")
        return {"kind": "split", "files": [str(f) for f in files], "labels": [str(l) for l in labels]}
    if kind == "clip":
        if not visual.get("file"):
            raise BridgeError("clip visual requires file")
        return {"kind": "clip", "file": str(visual["file"])}
    return {"kind": "still"}


def _text(value, limit: int):
    """앞뒤 공백을 지우고 상한까지 자른 표시 문자열. 비어 있으면 None."""
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed[:limit] if trimmed else None


def _clean_template(value):
    if value is None or value == "":
        return None
    if value not in TEMPLATES:
        raise BridgeError(f"unsupported template: {value!r}")
    return value


def _clean_stats(stats):
    if not isinstance(stats, list) or not stats:
        return None
    if len(stats) > MAX_STATS:
        raise BridgeError(f"stats allows at most {MAX_STATS} items")
    out = []
    for i, item in enumerate(stats):
        if not isinstance(item, dict):
            raise BridgeError(f"stats[{i}] must be an object")
        label = _text(item.get("label"), 20)
        value = _text(item.get("value"), 24)
        if not label:
            raise BridgeError(f"stats[{i}].label is empty")
        if not value:
            raise BridgeError(f"stats[{i}].value is empty")
        entry = {"label": label, "value": value}
        delta = _text(item.get("delta"), 12)
        if delta:
            entry["delta"] = delta
        if "tone" in item:
            if item["tone"] not in TONES:
                raise BridgeError(f"stats[{i}].tone must be one of {TONES}")
            entry["tone"] = item["tone"]
        out.append(entry)
    return out


def _clean_chart(chart):
    if not isinstance(chart, dict):
        return None
    kind = chart.get("kind") or "line"
    if kind not in CHART_KINDS:
        raise BridgeError(f"chart.kind must be one of {CHART_KINDS}")
    title = _text(chart.get("title"), 40)
    if not title:
        raise BridgeError("chart.title is empty")
    series = chart.get("series")
    if not isinstance(series, list) or not (MIN_SERIES <= len(series) <= MAX_SERIES):
        raise BridgeError(f"chart.series must have {MIN_SERIES} to {MAX_SERIES} points")
    points = []
    for i, point in enumerate(series):
        if not isinstance(point, dict):
            raise BridgeError(f"chart.series[{i}] must be an object")
        label = _text(point.get("label"), 12)
        value = point.get("value")
        if not label:
            raise BridgeError(f"chart.series[{i}].label is empty")
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            raise BridgeError(f"chart.series[{i}].value must be a finite number")
        points.append({"label": label, "value": float(value)})
    out = {"kind": kind, "title": title, "series": points}
    unit = _text(chart.get("unit"), 12)
    if unit:
        out["unit"] = unit
    source = _text(chart.get("source"), 80)
    if source:
        out["source"] = source
    return out


def _clean_shot_news(news):
    if not isinstance(news, dict):
        return None
    out = {}
    headline = _text(news.get("headline"), 90)
    if headline:
        out["headline"] = headline
    chiron = _text(news.get("chiron"), 40)
    if chiron:
        out["chiron"] = chiron
    stats = _clean_stats(news.get("stats"))
    if stats:
        out["stats"] = stats
    chart = _clean_chart(news.get("chart"))
    if chart:
        out["chart"] = chart
    if "photo" in news:
        if news["photo"] not in PHOTO_KINDS:
            raise BridgeError(f"news.photo must be one of {PHOTO_KINDS}")
        out["photo"] = news["photo"]
    return out or None


def _clean_project_news(news):
    if not isinstance(news, dict):
        return None
    out = {}
    for key, limit in (("brand", 80), ("kicker", 60), ("headline", 90), ("source", 120)):
        value = _text(news.get(key), limit)
        if value:
            out[key] = value
    ticker = news.get("ticker")
    if ticker is not None:
        if not isinstance(ticker, list) or len(ticker) > MAX_TICKER:
            raise BridgeError(f"news.ticker allows at most {MAX_TICKER} items")
        items = [t for t in (_text(x, 80) for x in ticker) if t]
        if items:
            out["ticker"] = items
    return out or None


def _has_news_blocks(doc):
    project = doc.get("project") if isinstance(doc.get("project"), dict) else {}
    if isinstance(project.get("news"), dict):
        return True
    return any(isinstance(s, dict) and isinstance(s.get("news"), dict) for s in (doc.get("shots") or []))


def bridge_shot_to_project(shot: dict, index: int) -> dict:
    """브리지 컷 → StoryGen 스토리보드 컷."""
    duration = _half_step(shot.get("duration"))
    out = {
        "shot": index + 1,
        "mode": "hold",
        "duration": duration,
        "description": shot.get("description") or "",
        "shotStory": shot.get("description") or "",
        "prompt": shot.get("prompt") or shot.get("description") or "",
        "scene": shot.get("scene") or "",
        "scale": shot.get("scale") or "medium",
        "speaker": shot.get("speaker") or "narrator",
        "line": shot.get("line") or "",
        "motion": _clean_motion(shot.get("motion")),
        "visual": _clean_visual(shot.get("visual")),
    }
    subtitle = _clean_subtitle(shot.get("subtitle"))
    if subtitle:
        out["subtitle"] = subtitle
    sfx = _clean_sfx(shot.get("sfx"))
    if sfx:
        out["sfx"] = sfx
    refs = _clean_references(shot.get("references"))
    if refs:
        out["references"] = refs
    still = _clean_still(shot.get("still"))
    if still:
        out["still"] = still
        out["assetId"] = still["assetId"]
    news = _clean_shot_news(shot.get("news"))
    if news:
        out["news"] = news
    return out


def to_project(bridge: dict) -> dict:
    """`shots.bridge.json` → StoryGen v2 프로젝트(확장 필드 포함)."""
    errors = validate_bridge(bridge)
    if errors:
        raise BridgeError("; ".join(errors))
    project = bridge["project"]
    aspect = project.get("aspect") or DEFAULT_ASPECT
    preset = ASPECTS[aspect]
    out = {
        "version": 2,
        "title": project.get("title") or "Untitled",
        "style": project.get("style_lock") or "",
        "aspect": aspect,
        "width": preset["width"],
        "height": preset["height"],
        "fps": int(project.get("fps") or 30),
        "slug": project.get("slug") or "storygen_project",
        "storyboard": [
            bridge_shot_to_project(shot, i) for i, shot in enumerate(bridge.get("shots") or [])
        ],
    }
    for key in ("brand", "style_lock", "character_lock"):
        if project.get(key):
            out[key] = project[key]
    template = _clean_template(project.get("template"))
    if template:
        out["template"] = template
    news = _clean_project_news(project.get("news"))
    if news:
        out["news"] = news
    out["duration_s"] = project.get("duration_s")
    return out


def project_shot_to_bridge(shot: dict, index: int, start: float) -> dict:
    """StoryGen 스토리보드 컷 → 브리지 컷."""
    duration = _half_step(shot.get("duration", 6))
    description = shot.get("description") or shot.get("shotStory") or ""
    out = {
        "shot": index + 1,
        "duration": duration,
        "start": _tenth(start),
        "end": _tenth(start + duration),
        "scene": shot.get("scene") or "1",
        "scale": shot.get("scale") if shot.get("scale") in ("wide", "medium", "close", "detail") else "medium",
        "description": description,
        "prompt": shot.get("prompt") or description,
        "motion": _clean_motion(shot.get("motion")),
        "mode": "hold",
        "speaker": shot.get("speaker") or "narrator",
        "line": shot.get("line") or "",
        "visual": _clean_visual(shot.get("visual")),
    }
    subtitle = _clean_subtitle(shot.get("subtitle"))
    if subtitle:
        out["subtitle"] = subtitle
    sfx = _clean_sfx(shot.get("sfx"))
    if sfx:
        out["sfx"] = sfx
    refs = _clean_references(shot.get("references"))
    if refs:
        out["references"] = refs
    still = _clean_still(shot.get("still"))
    if not still and isinstance(shot.get("assetId"), str) and len(shot["assetId"]) > 10:
        still = {"assetId": shot["assetId"], "source": "upload"}
    if still:
        out["still"] = still
    news = _clean_shot_news(shot.get("news"))
    if news:
        out["news"] = news
    return out


def to_bridge(project: dict) -> dict:
    """StoryGen v2 프로젝트(또는 storyboard 배열) → `shots.bridge.json`."""
    if isinstance(project, list):
        project = {"storyboard": project}
    storyboard = project.get("storyboard")
    if not isinstance(storyboard, list) or not storyboard:
        raise BridgeError("project.storyboard is required")
    if len(storyboard) > 12:
        raise BridgeError("a bridge document supports at most 12 shots")
    aspect = project.get("aspect") or DEFAULT_ASPECT
    if aspect not in ASPECTS:
        raise BridgeError(f"project.aspect: unsupported aspect {aspect!r}")
    preset = ASPECTS[aspect]
    shots = []
    cursor = 0.0
    for i, shot in enumerate(storyboard):
        item = project_shot_to_bridge(shot, i, cursor)
        cursor = item["end"]
        shots.append(item)
    meta = {
        "slug": project.get("slug") or "storygen_project",
        "title": project.get("title") or "Untitled",
        "aspect": aspect,
        "width": preset["width"],
        "height": preset["height"],
        "fps": int(project.get("fps") or 30),
        "duration_s": _tenth(cursor),
    }
    for key in ("brand", "style_lock", "character_lock"):
        value = project.get(key)
        if not value and key == "style_lock":
            value = project.get("style")
        if value:
            meta[key] = value
    template = _clean_template(project.get("template"))
    if template:
        meta["template"] = template
    news = _clean_project_news(project.get("news"))
    if news:
        meta["news"] = news
    doc = {"schema": SCHEMA_ID, "project": meta, "shots": shots}
    errors = validate_bridge(doc)
    if errors:
        raise BridgeError("; ".join(errors))
    return doc


def _numeric(value):
    """35와 35.0처럼 JSON 숫자 표기만 다른 값을 같은 숫자로 맞춘다."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: _numeric(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_numeric(v) for v in value]
    return value


def canonical(doc: dict) -> str:
    """키 순서와 숫자 표기를 고정한 비교용 문자열."""
    return json.dumps(_numeric(doc), ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def roundtrip(bridge: dict) -> tuple[bool, str, dict]:
    project = to_project(bridge)
    result = to_bridge(project)
    if canonical(result) == canonical(bridge):
        return True, "diff 0", result
    a = json.dumps(bridge, ensure_ascii=False, sort_keys=True, indent=2).splitlines()
    b = json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2).splitlines()
    diff = "\n".join(difflib.unified_diff(a, b, fromfile="fixture", tofile="roundtrip", lineterm=""))
    return False, diff, result


def _load(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _dump(doc: dict, out: str | None) -> None:
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    if out:
        Path(out).parent.mkdir(parents=True, exist_ok=True)
        Path(out).write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="shots.bridge.json v1 ↔ StoryGen v2 project bridge")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_validate = sub.add_parser("validate", help="bridge 문서 검증")
    p_validate.add_argument("path")

    p_to_project = sub.add_parser("to-project", help="bridge → StoryGen 프로젝트")
    p_to_project.add_argument("path")
    p_to_project.add_argument("-o", "--out")

    p_to_bridge = sub.add_parser("to-bridge", help="StoryGen 프로젝트 → bridge")
    p_to_bridge.add_argument("path")
    p_to_bridge.add_argument("-o", "--out")

    p_roundtrip = sub.add_parser("roundtrip", help="bridge → 프로젝트 → bridge diff 확인")
    p_roundtrip.add_argument("path")
    p_roundtrip.add_argument("--project-out")

    args = parser.parse_args(argv)
    try:
        if args.cmd == "validate":
            doc = _load(args.path)
            errors = validate_bridge(doc)
            if errors:
                print("\n".join(errors))
                return 1
            print("valid")
            return 0
        if args.cmd == "to-project":
            project = to_project(_load(args.path))
            _dump(project, args.out)
            return 0
        if args.cmd == "to-bridge":
            doc = to_bridge(_load(args.path))
            _dump(doc, args.out)
            return 0
        if args.cmd == "roundtrip":
            bridge = _load(args.path)
            project = to_project(bridge)
            if args.project_out:
                _dump(project, args.project_out)
            ok, message, _ = roundtrip(bridge)
            print(message)
            return 0 if ok else 1
    except BridgeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
