"""generate: Ming Image 0.2 Design (OpenAI-style /v1/images/generations) -> one PNG."""
import base64
import json
import os
import time
import urllib.error
import urllib.request

import io

from PIL import Image

from ._common import PNG_MAGIC, ToolError, require_env, save_clean_png, say

MODEL = "inclusionAI/Ming-Image-0.2-Design"
MAX_SIDE = 2048  # the bridge rejects larger outputs with HTTP 400


def http_json(url, key, body=None, timeout=900):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def wait_healthy(base, key, role, seconds):
    """Poll /v1/health until the bridge reports the wanted role (model loads take minutes)."""
    t0 = time.time()
    while True:
        try:
            h = http_json(base.rstrip("/") + "/v1/health", key, timeout=10)
            if h.get("ok") and (role is None or h.get("role") == role):
                return round(time.time() - t0, 1)
        except (urllib.error.URLError, OSError, ValueError):
            pass
        if time.time() - t0 > seconds:
            raise ToolError(f"bridge at {base} not healthy after {seconds} s")
        time.sleep(5)


def parse_size(s):
    try:
        w, h = (int(v) for v in s.lower().split("x"))
    except ValueError:
        raise ToolError(f"--size must look like 2048x1152, got {s!r}")
    if max(w, h) > MAX_SIDE:
        raise ToolError(f"--size {s}: the bridge caps each side at {MAX_SIDE} px; upscale afterwards instead")
    return w, h


def register(sub):
    p = sub.add_parser("generate", help="text -> PNG with a Ming Image 0.2 Design endpoint",
                       description="Call MING_DESIGN_URL/v1/images/generations and save the PNG (metadata stripped).")
    p.add_argument("--prompt", help="prompt text")
    p.add_argument("--prompt-file", help="read the prompt from a file")
    p.add_argument("--out", required=True, help="output PNG path")
    p.add_argument("--size", default="2048x1152", help="WxH, each side <= 2048 (default 2048x1152)")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--steps", type=int, default=12)
    p.add_argument("--cfg", type=float, default=1.0)
    p.add_argument("--model", default=MODEL)
    p.add_argument("--url", help="bridge base URL (default: $MING_DESIGN_URL)")
    p.add_argument("--wait", type=int, default=0, metavar="SECONDS",
                   help="wait up to SECONDS for /v1/health to report role=design before generating")
    p.add_argument("--meta", help="append one JSON line of timings to this file")
    p.add_argument("--timeout", type=int, default=900)
    p.set_defaults(func=run)


def run(a):
    if bool(a.prompt) == bool(a.prompt_file):
        raise ToolError("give exactly one of --prompt or --prompt-file")
    prompt = a.prompt if a.prompt else open(a.prompt_file, encoding="utf-8").read().strip()
    w, h = parse_size(a.size)
    base = a.url or require_env("MING_DESIGN_URL", "generate")
    key = require_env("MING_API_KEY", "generate")
    if a.wait:
        say(f"design bridge ready after {wait_healthy(base, key, 'design', a.wait)} s")
    body = {"model": a.model, "prompt": prompt, "size": f"{w}x{h}", "seed": a.seed, "steps": a.steps,
            "cfg": a.cfg, "response_format": "b64_json"}
    t = time.time()
    resp = http_json(base.rstrip("/") + "/v1/images/generations", key, body, timeout=a.timeout)
    wall = round(time.time() - t, 1)
    d = resp["data"][0]
    raw = base64.b64decode(d["b64_json"])
    if raw[:8] != PNG_MAGIC:
        raise ToolError("the endpoint did not return a PNG")
    im = Image.open(io.BytesIO(raw))
    im.load()
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    save_clean_png(im, a.out)
    bm = resp.get("ming_bridge", {})
    rec = {"file": os.path.basename(a.out), "seed": a.seed, "size": [im.size[0], im.size[1]], "steps": a.steps,
           "cfg": a.cfg, "server_ms": bm.get("ms"), "wall_s": wall, "model": a.model}
    if a.meta:
        with open(a.meta, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))
    return 0
