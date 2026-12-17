#!/usr/bin/env python3
"""shots.bridge.json → 로컬 StoryGen import → 갤러리 저장 → autopilot → 진행률 → (선택) export-sian.

집 PC 워커가 한 줄로 호출하는 경량 CLI(표준 라이브러리만 사용).

예)
  python scripts/run_autopilot.py fixtures/rabbit_bathroom_7.json \
      --kit D:/shorts-maker/assets/studio_kit --export-sian
  python scripts/run_autopilot.py shots.bridge.json --api http://127.0.0.1:3005/api --no-wait
  python scripts/run_autopilot.py --self-test

로그는 stderr, --json 요약은 stdout으로 출력한다.
종료 코드: 0 성공, 1 실행 실패(autopilot 오류·연결 실패·타임아웃), 2 입력 오류.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

try:
    import sg_bridge  # noqa: E402
except Exception:  # pragma: no cover - sg_bridge는 같은 저장소에 있다
    sg_bridge = None

DEFAULT_API = os.environ.get("STORYGEN_API", "http://127.0.0.1:3005/api")
IMAGE_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def log(message: str) -> None:
    print(f"[autopilot] {message}", file=sys.stderr, flush=True)


def api_call(api: str, method: str, route: str, payload=None, timeout: float = 60.0):
    url = api.rstrip("/") + "/" + route.lstrip("/")
    headers = {"Accept": "application/json"}
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
            return json.loads(raw.decode("utf-8")) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try:
            body = json.loads(raw.decode("utf-8"))
            message = body.get("error") or raw.decode("utf-8", "replace")
        except Exception:
            message = raw.decode("utf-8", "replace")
        raise RuntimeError(f"{method} /{route.lstrip('/')} 실패 ({exc.code}): {message}")
    except urllib.error.URLError as exc:
        raise RuntimeError(f"StoryGen API에 연결하지 못했습니다 ({url}): {exc.reason}")


def load_bridge(path: str):
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if sg_bridge is not None:
        errors = sg_bridge.validate_bridge(doc)
        if errors:
            raise ValueError("브리지 계약 검증 실패: " + "; ".join(errors))
    elif not isinstance(doc, dict) or doc.get("schema") != "shots_bridge_v1":
        raise ValueError("shots_bridge_v1 문서가 아닙니다")
    return doc


def collect_asset_ids(bridge: dict) -> list[str]:
    ids: list[str] = []
    for shot in bridge.get("shots") or []:
        still = shot.get("still") or {}
        if isinstance(still, dict) and still.get("assetId"):
            ids.append(str(still["assetId"]))
        if shot.get("assetId"):
            ids.append(str(shot["assetId"]))
        for ref in shot.get("references") or []:
            if isinstance(ref, dict) and ref.get("assetId"):
                ids.append(str(ref["assetId"]))
    return list(dict.fromkeys(ids))


def kit_asset_data_uris(kit_dir, asset_ids) -> dict:
    """studio_kit 폴더의 이미지를 SHA-256으로 찾아 assetId → data URI 사전을 만든다."""
    if not kit_dir or not asset_ids:
        return {}
    root = Path(kit_dir)
    if not root.is_dir():
        return {}
    wanted = set(asset_ids)
    index: dict[str, Path] = {}
    for file in root.rglob("*"):
        if not file.is_file() or file.suffix.lower() not in IMAGE_MIME:
            continue
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        index.setdefault(digest, file)
    assets = {}
    for asset_id in asset_ids:
        if asset_id not in wanted:
            continue
        stem = asset_id.rsplit(".", 1)[0]
        file = index.get(stem)
        if not file:
            continue
        mime = IMAGE_MIME.get(file.suffix.lower(), "image/png")
        assets[asset_id] = f"data:{mime};base64," + base64.b64encode(file.read_bytes()).decode("ascii")
    return assets


def project_to_story(project: dict, registered_assets=None, project_id=None) -> dict:
    registered = registered_assets or {}
    board = []
    for i, shot in enumerate(project.get("storyboard") or []):
        item = dict(shot)
        item["shot"] = i + 1
        asset_id = (shot.get("still") or {}).get("assetId") or shot.get("assetId")
        image_url = registered.get(asset_id) if asset_id else None
        if image_url:
            item["assetId"] = asset_id
            item["imageUrl"] = image_url
            item["status"] = "ready"
        else:
            item.pop("assetId", None)
            item.pop("imageUrl", None)
            item["status"] = "draft"
        refs = []
        for ref in shot.get("references") or []:
            ref = dict(ref)
            url = registered.get(ref.get("assetId"))
            if url:
                ref["imageUrl"] = url
            refs.append(ref)
        if refs:
            item["references"] = refs
        board.append(item)
    story = {
        "title": project.get("title") or "Untitled",
        "style": project.get("style") or "",
        "aspect": project.get("aspect") or "9:16",
        "shotCount": len(board),
        "storyboard": board,
        "videos": [],
    }
    if project_id:
        story["id"] = project_id
    return story


def wait_progress(api: str, job_id: str, timeout: float = 3600.0, poll: float = 2.0) -> dict:
    deadline = time.time() + float(timeout)
    last = None
    while True:
        job = api_call(api, "GET", f"progress/{job_id}").get("job")
        if not job:
            raise RuntimeError("진행률 작업을 찾을 수 없습니다: " + str(job_id))
        if job != last:
            stage = job.get("stage") or ""
            message = job.get("message") or ""
            log(f"{job.get('percent', 0)}% [{stage}] {message}".rstrip())
            last = job
        if job.get("status") != "running":
            return job
        if time.time() > deadline:
            raise TimeoutError(f"autopilot이 {timeout:.0f}초 안에 끝나지 않았습니다 (job {job_id})")
        time.sleep(max(0.02, float(poll)))


def run(args, bridge: dict) -> int:
    api = args.api.rstrip("/")
    asset_ids = collect_asset_ids(bridge)
    kit_dir = args.kit
    if not kit_dir and args.short_maker:
        kit_dir = str(Path(args.short_maker) / "assets" / "studio_kit")
    data_uris = kit_asset_data_uris(kit_dir, asset_ids) if kit_dir else {}
    if kit_dir:
        log(f"studio_kit 자산 {len(data_uris)}/{len(asset_ids)}개를 import에 포함")

    imported = api_call(api, "POST", "bridge/import", {"bridge": bridge, "assets": data_uris})
    project = imported.get("project") or {}
    story = project_to_story(project, imported.get("assets"), args.project_id)
    saved = api_call(api, "POST", "gallery", story)
    story_obj = saved.get("story") or {}
    project_id = story_obj.get("id")
    if not project_id:
        raise RuntimeError("갤러리 저장 응답에 story id가 없습니다")
    log(f"프로젝트 저장됨: {project_id}")

    payload = {}
    if args.max_i2v is not None:
        payload["maxI2v"] = args.max_i2v
    started = api_call(api, "POST", f"projects/{project_id}/autopilot", payload)
    job_id = started.get("jobId") or started.get("progressJobId")
    log(f"autopilot 시작: job {job_id}")

    result = {
        "ok": True,
        "projectId": project_id,
        "jobId": job_id,
        "status": started.get("status", "running"),
        "kitAssets": len(data_uris),
    }
    if args.wait:
        job = wait_progress(api, job_id, args.timeout, args.poll)
        result["status"] = job.get("status")
        result["progress"] = {
            "percent": job.get("percent"),
            "stage": job.get("stage"),
            "stages": job.get("stages"),
            "error": job.get("error"),
        }
        if job.get("status") != "done":
            result["ok"] = False
            result["error"] = job.get("error") or "autopilot 오류"
            log("autopilot 실패: " + str(result["error"]))
        elif args.export_sian:
            exported = api_call(api, "POST", "bridge/export-sian", {"projectId": project_id})
            manifest = exported.get("manifest") or {}
            result["sian"] = {
                "outDir": manifest.get("outDir"),
                "files": manifest.get("files"),
                "unresolved": manifest.get("unresolved") or [],
                "command": manifest.get("command"),
            }
            log(f"완제품 영상 내보내기: {manifest.get('outDir')}")
            log(f"실행 명령: {(manifest.get('command') or {}).get('shell')}")

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    elif result["ok"]:
        log("완료" + (" · export-sian 준비됨" if result.get("sian") else ""))
    return 0 if result["ok"] else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="shots.bridge.json을 로컬 StoryGen에 넣고 autopilot을 실행한다")
    parser.add_argument("bridge", nargs="?", help="shots.bridge.json 경로")
    parser.add_argument("--api", default=DEFAULT_API, help="StoryGen API 기본 주소 (기본: %(default)s)")
    parser.add_argument("--kit", default=None, help="studio_kit 폴더 (해시 일치 자산을 import에 포함)")
    parser.add_argument("--short-maker", default=os.environ.get("SHORT_MAKER_DIR"), help="short-maker 루트 (--kit 생략 시 사용)")
    parser.add_argument("--project-id", default=None, help="기존 프로젝트 id로 덮어쓰기")
    parser.add_argument("--max-i2v", type=int, default=None, help="Wan2.2 i2v 최대 컷 수")
    parser.add_argument("--no-wait", dest="wait", action="store_false", help="autopilot을 트리거만 하고 종료")
    parser.set_defaults(wait=True)
    parser.add_argument("--timeout", type=float, default=3600.0, help="진행률 대기 제한(초)")
    parser.add_argument("--poll", type=float, default=2.0, help="진행률 폴링 간격(초)")
    parser.add_argument("--export-sian", action="store_true", help="완료 후 sian_to_video 입력 3종 내보내기")
    parser.add_argument("--json", action="store_true", help="stdout으로 JSON 요약 출력")
    parser.add_argument("--self-test", action="store_true", help="내부 변환 자체 검사")
    return parser


def self_test() -> int:
    import tempfile

    fixture = json.loads((ROOT / "fixtures/rabbit_bathroom_7.json").read_text(encoding="utf-8"))
    if sg_bridge is not None:
        assert sg_bridge.validate_bridge(fixture) == []
        project = sg_bridge.to_project(fixture)
    else:
        project = {"title": fixture["project"]["title"], "aspect": "9:16",
                   "storyboard": [{"shot": i + 1, "prompt": "p", "still": {"assetId": "x"}}
                                  for i in range(len(fixture["shots"]))]}
    story = project_to_story(project, {})
    assert story["shotCount"] == 7 and story["aspect"] == "9:16"
    assert story["storyboard"][0]["shot"] == 1
    assert story["storyboard"][0]["status"] == "draft"
    ids = collect_asset_ids(fixture)
    assert "3ef157ad6be026a3ea65639f4c211df5efd853d38fcb6bc7bd0ed4103c135f1b.png" in ids
    assert len(ids) == len(set(ids))

    ns = build_parser().parse_args(["fixtures/rabbit_bathroom_7.json"])
    assert ns.api == DEFAULT_API and ns.wait is True and ns.export_sian is False
    assert build_parser().parse_args(["x.json", "--no-wait"]).wait is False

    with tempfile.TemporaryDirectory() as folder:
        sample = Path(folder) / "sample.png"
        sample.write_bytes(b"hello-kit")
        digest = hashlib.sha256(b"hello-kit").hexdigest()
        assets = kit_asset_data_uris(folder, [digest + ".png"])
        assert digest + ".png" in assets
        assert assets[digest + ".png"].startswith("data:image/png;base64,")

    with tempfile.TemporaryDirectory() as folder:
        bad = Path(folder) / "bad.json"
        bad.write_text(json.dumps({"schema": "shots_bridge_v1"}), encoding="utf-8")
        try:
            load_bridge(str(bad))
        except ValueError:
            pass
        else:
            raise AssertionError("invalid bridge must fail validation")

    print("self-test ok")
    return 0


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    if args.self_test:
        return self_test()
    if not args.bridge:
        print("ERROR: 브리지 JSON 경로가 필요합니다 (또는 --self-test)", file=sys.stderr)
        return 2
    try:
        bridge = load_bridge(args.bridge)
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    try:
        return run(args, bridge)
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
