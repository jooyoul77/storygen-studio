#!/usr/bin/env python3
"""0원 무료 텍스트 API 체인: Groq -> NVIDIA NIM -> K-EXAONE.

- 키는 환경변수에서만 읽는다(GROQ_API_KEY, NVIDIA_API_KEY, EXAONE_API_KEY).
- stdout에는 JSON 한 덩어리만, 로그는 stderr로 보낸다.
- K-EXAONE처럼 response_format을 지원하지 않는 제공자는 JSON 모드 없이 호출하고
  코드펜스·think 태그·설명 문장을 걷어낸 뒤 균형 잡힌 JSON을 추출한다.

stdin: {"prompt": "...", "schema": {...}, "schemaVersion": "1", "timeoutS": 45, "providers": [...]}
stdout: {"ok": true, "provider": "groq", "model": "...", "schemaVersion": "1", "prompt": "...",
         "text": "...", "parsed": {...}, "attempts": [...], "errors": []}
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

GROQ_API = "https://api.groq.com/openai/v1/chat/completions"
NVIDIA_API = "https://integrate.api.nvidia.com/v1/chat/completions"
EXAONE_API = "https://api.exaone.ai/v1/chat/completions"

PROVIDER_SPECS = {
    "groq": {
        "key": "GROQ_API_KEY", "url": GROQ_API,
        "models": ("openai/gpt-oss-120b", "openai/gpt-oss-20b"),
        "timeout": 45, "model_env": "GROQ_MODEL", "send_format": True, "max_tokens": 4096,
    },
    "nvidia": {
        "key": "NVIDIA_API_KEY", "url": NVIDIA_API,
        "models": ("qwen/qwen4-35b-a3b", "nvidia/nemotron-3.5-lightning-30b-a3b"),
        "timeout": 45, "model_env": "NVIDIA_MODEL", "send_format": True, "max_tokens": 4096,
    },
    "exaone": {
        "key": "EXAONE_API_KEY", "url": EXAONE_API,
        "models": ("k-exaone",),
        "timeout": 180, "model_env": "EXAONE_MODEL", "send_format": False, "max_tokens": 12000,
    },
}

THINK_RE = re.compile(r"<think>.*?</think>", re.S | re.I)
FENCE_START_RE = re.compile(r"^\s*```(?:json)?\s*", re.I)
FENCE_END_RE = re.compile(r"\s*```\s*$")


def log(message: str) -> None:
    print(f"[free-llm] {message}", file=sys.stderr, flush=True)


def extract_json(text: str):
    """코드펜스·think 태그·설명 문장이 섞인 응답에서 첫 JSON 객체/배열을 꺼낸다."""
    if not isinstance(text, str) or not text.strip():
        return None
    cleaned = THINK_RE.sub("", text)
    cleaned = FENCE_START_RE.sub("", cleaned.strip())
    cleaned = FENCE_END_RE.sub("", cleaned)
    length = len(cleaned)
    for start in range(length):
        ch = cleaned[start]
        if ch not in "{[":
            continue
        opening, closing = ("{", "}") if ch == "{" else ("[", "]")
        depth = 0
        in_string = False
        escape = False
        for i in range(start, length):
            c = cleaned[i]
            if in_string:
                if escape:
                    escape = False
                elif c == "\\":
                    escape = True
                elif c == '"':
                    in_string = False
                continue
            if c == '"':
                in_string = True
            elif c == opening:
                depth += 1
            elif c == closing:
                depth -= 1
                if depth == 0:
                    candidate = cleaned[start:i + 1]
                    try:
                        return json.loads(candidate)
                    except Exception:
                        break
    match = re.search(r"\{.*\}", cleaned, re.S)
    if match:
        try:
            return json.loads(match.group(0))
        except Exception:
            return None
    return None


def _default_transport(url: str, headers: dict, body: dict, timeout: float):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf-8", "replace")


def _provider_timeout(name: str, spec: dict, request_timeout_s) -> float:
    if name == "exaone":
        env_value = os.environ.get("EXAONE_TIMEOUT")
        return float(env_value) if env_value else float(spec["timeout"])
    env_value = os.environ.get("FREE_LLM_TIMEOUT_S")
    base = float(env_value) if env_value else float(request_timeout_s or spec["timeout"])
    return max(30.0, min(60.0, base))


def _models_for(name: str, spec: dict, env: dict):
    override = env.get(spec["model_env"])
    if override:
        return tuple(m.strip() for m in override.split(",") if m.strip())
    return spec["models"]


def ask_provider(name: str, spec: dict, key: str, prompt: str, schema=None,
                 request_timeout_s=None, transport=None, env=None, log_fn=log) -> dict:
    env = os.environ if env is None else env
    transport = transport or _default_transport
    timeout = _provider_timeout(name, spec, request_timeout_s)
    prompt_text = prompt
    if schema is not None and "JSON" not in prompt:
        prompt_text = prompt + "\n\nReturn only JSON that matches this JSON Schema:\n" + json.dumps(schema, ensure_ascii=False)
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + key}
    last_error = ""
    for model in _models_for(name, spec, env):
        body = {
            "model": model,
            "messages": [{"role": "user", "content": prompt_text}],
            "temperature": 0.2,
            "max_tokens": spec.get("max_tokens", 4096),
        }
        if spec.get("send_format") and schema is not None:
            body["response_format"] = {"type": "json_object"}
        if name == "exaone":
            body["reasoning_effort"] = (env.get("EXAONE_REASONING_EFFORT") or "low").strip() or "low"
        for attempt in range(2):
            try:
                status, text = transport(spec["url"], headers, body, timeout)
            except Exception as error:  # network / timeout
                last_error = f"{model}: {type(error).__name__}: {str(error)[:160]}"
                log_fn(last_error)
                break
            if status == 200:
                try:
                    payload = json.loads(text)
                    content = (payload.get("choices") or [{}])[0].get("message", {}).get("content")
                except Exception:
                    content = None
                if not isinstance(content, str) or not content.strip():
                    last_error = f"{model}: empty content"
                    log_fn(last_error)
                    break
                parsed = extract_json(content)
                if parsed is None:
                    last_error = f"{model}: no JSON in response"
                    log_fn(last_error)
                    break
                return {"ok": True, "model": model, "text": content.strip(), "parsed": parsed,
                        "error": None, "timeout": timeout}
            if (status == 400 and attempt == 0 and "response_format" in body
                    and "response_format" in text):
                log_fn(f"{name}/{model}: response_format rejected, retrying without it")
                body = {k: v for k, v in body.items() if k != "response_format"}
                continue
            last_error = f"{model}: HTTP {status}: {text[:160]}"
            log_fn(last_error)
            break
    return {"ok": False, "model": None, "text": "", "parsed": None, "error": last_error or "no model"}


def run_chain(prompt: str, schema=None, schema_version: str = "1",
              providers=None, env=None, transport=None, timeout_s=None,
              log_fn=log) -> dict:
    env = os.environ if env is None else env
    if providers is None:
        raw = env.get("FREE_LLM_PROVIDERS") or "groq,nvidia,exaone"
        providers = [p.strip().lower() for p in raw.split(",") if p.strip()]
    attempts = []
    errors = []
    result = {"ok": False, "provider": None, "model": None, "schemaVersion": schema_version,
              "prompt": prompt, "text": "", "parsed": None}
    for name in providers:
        spec = PROVIDER_SPECS.get(name)
        if not spec:
            errors.append(f"{name}: unknown provider")
            continue
        key = (env.get(spec["key"]) or "").strip()
        if not key:
            attempts.append({"provider": name, "skipped": True, "reason": "no key"})
            continue
        answer = ask_provider(name, spec, key, prompt, schema, timeout_s,
                              transport=transport, env=env, log_fn=log_fn)
        attempts.append({"provider": name, "model": answer.get("model"), "ok": answer["ok"],
                         "error": answer.get("error")})
        if answer["ok"]:
            result.update({"ok": True, "provider": name, "model": answer["model"],
                           "text": answer["text"], "parsed": answer["parsed"]})
            result["attempts"] = attempts
            result["errors"] = errors
            return result
        errors.append(f"{name}: {answer.get('error')}")
    result["attempts"] = attempts
    result["errors"] = errors
    return result


def _self_test() -> int:
    assert extract_json('{"a": 1}') == {"a": 1}
    assert extract_json('```json\n{"b": [1, 2]}\n```') == {"b": [1, 2]}
    assert extract_json('<think>hmm {bad}</think>\nresult: {"c": "x"} done') == {"c": "x"}
    assert extract_json('[{"shot": 1}]') == [{"shot": 1}]
    assert extract_json('prose without json') is None
    assert extract_json('{"s": "brace } inside"}') == {"s": "brace } inside"}

    calls = []

    def fake_transport(status_plan):
        def transport(url, headers, body, timeout):
            calls.append({"url": url, "body": dict(body)})
            return status_plan(len(calls), url, body)
        return transport

    # 1) Groq 429 -> NVIDIA response_format 400 -> retry without -> fenced JSON success
    def plan_first(n, url, body):
        if "api.groq.com" in url:
            return 429, "rate limited"
        if "integrate.api.nvidia.com" in url and "response_format" in body:
            return 400, "response_format is not supported for this model"
        return 200, json.dumps({"choices": [{"message": {"content": '```json\n{"shots": [1]}\n```'}}]})

    env = {"GROQ_API_KEY": "g", "NVIDIA_API_KEY": "n", "EXAONE_API_KEY": "e"}
    calls.clear()
    out = run_chain("make json", schema={"type": "object"}, schema_version="1",
                    providers=["groq", "nvidia", "exaone"], env=env,
                    transport=fake_transport(plan_first), timeout_s=45, log_fn=lambda *_: None)
    assert out["ok"] and out["provider"] == "nvidia" and out["parsed"] == {"shots": [1]}, out
    nvidia_calls = [c for c in calls if "nvidia" in c["url"]]
    assert len(nvidia_calls) == 2 and "response_format" in nvidia_calls[0]["body"]
    assert "response_format" not in nvidia_calls[1]["body"]

    # 2) K-EXAONE only: never sends response_format; think tags + prose + JSON
    exaone_calls = []

    def exaone_transport(url, headers, body, timeout):
        exaone_calls.append(body)
        assert "response_format" not in body
        return 200, json.dumps({"choices": [{"message": {
            "content": '<think>plan {not json}</think>\nAnswer: {"shots": [{"shot": 1}]} end'}}]})

    out2 = run_chain("x", schema={"type": "object"}, providers=["exaone"],
                     env={"EXAONE_API_KEY": "e"}, transport=exaone_transport,
                     log_fn=lambda *_: None)
    assert out2["ok"] and out2["provider"] == "exaone"
    assert out2["parsed"] == {"shots": [{"shot": 1}]}
    assert len(exaone_calls) == 1

    # 3) no keys: skipped, no transport call
    out3 = run_chain("x", providers=["groq", "nvidia", "exaone"], env={},
                     transport=lambda *a: (_ for _ in ()).throw(AssertionError("no call expected")),
                     log_fn=lambda *_: None)
    assert not out3["ok"] and all(a.get("skipped") for a in out3["attempts"])

    # 4) all providers fail honestly
    out4 = run_chain("x", providers=["groq", "nvidia"],
                     env={"GROQ_API_KEY": "g", "NVIDIA_API_KEY": "n"},
                     transport=lambda *a: (500, "server error"), log_fn=lambda *_: None)
    assert not out4["ok"] and len(out4["errors"]) == 2

    print("self-test ok")
    return 0


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if "--self-test" in argv:
        return _self_test()
    try:
        request = json.loads(sys.stdin.read() or "{}")
    except Exception as error:
        print(json.dumps({"ok": False, "errors": [f"invalid stdin JSON: {error}"]}, ensure_ascii=False))
        return 2
    prompt = request.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        print(json.dumps({"ok": False, "errors": ["prompt is required"]}, ensure_ascii=False))
        return 2
    result = run_chain(
        prompt=prompt,
        schema=request.get("schema"),
        schema_version=str(request.get("schemaVersion") or "1"),
        providers=request.get("providers"),
        timeout_s=request.get("timeoutS"),
    )
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 3


if __name__ == "__main__":
    raise SystemExit(main())
