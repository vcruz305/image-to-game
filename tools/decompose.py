"""decompose: Ming Layer (chat-completions bridge) -> composite + RGBA layers + manifest."""
import base64
import hashlib
import io
import json
import os
import time

from PIL import Image

from ._common import PNG_MAGIC, ToolError, dump_json, require_env, save_clean_png, say, sha256_file
from .generate import http_json, wait_healthy

MODEL = "inclusionAI/Ming-Image-0.2-Design-Layer"
PROMPT = "Decompose this image into 5 layers."


def register(sub):
    p = sub.add_parser("decompose", help="flat image -> RGBA layers with a Ming Layer endpoint",
                       description="Call MING_LAYER_URL/v1/chat/completions. Writes composite.png, layer_01.png "
                                   "(front-most) .. layer_NN.png (back-most) and manifest.json.")
    p.add_argument("--image", required=True, help="source PNG (2560x1440 is the Relic Zero size)")
    p.add_argument("--out", required=True, help="output directory")
    p.add_argument("--layers", type=int, default=5, help="number of layers to ask for (default 5)")
    p.add_argument("--bucket", type=int, default=1024, choices=[512, 1024],
                   help="resolution bucket (default 1024; 512 is faster and lower detail)")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--steps", type=int, default=12)
    p.add_argument("--cfg", type=float, default=2.0)
    p.add_argument("--prompt", default=PROMPT)
    p.add_argument("--model", default=MODEL)
    p.add_argument("--url", help="bridge base URL (default: $MING_LAYER_URL)")
    p.add_argument("--wait", type=int, default=0, metavar="SECONDS",
                   help="wait up to SECONDS for /v1/health to report role=layer first")
    p.add_argument("--timeout", type=int, default=1800)
    p.set_defaults(func=run)


def run(a):
    if not os.path.isfile(a.image):
        raise ToolError(f"no such image: {a.image}")
    base = a.url or require_env("MING_LAYER_URL", "decompose")
    key = require_env("MING_API_KEY", "decompose")
    if a.wait:
        say(f"layer bridge ready after {wait_healthy(base, key, 'layer', a.wait)} s")
    with open(a.image, "rb") as f:
        raw = f.read()
    data_url = "data:image/png;base64," + base64.b64encode(raw).decode()
    body = {"model": a.model, "modalities": ["image"],
            "messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": data_url}},
                                                     {"type": "text", "text": a.prompt}]}],
            "extra_body": {"num_layers": a.layers, "resolution": a.bucket, "height": a.bucket, "width": a.bucket,
                           "num_inference_steps": a.steps, "guidance_scale": a.cfg, "seed": a.seed}}
    t = time.time()
    resp = http_json(base.rstrip("/") + "/v1/chat/completions", key, body, timeout=a.timeout)
    wall = round(time.time() - t, 1)
    imgs = resp["choices"][0]["message"]["content"]
    if len(imgs) != a.layers + 1:
        raise ToolError(f"expected composite + {a.layers} layers, got {len(imgs)} images")
    os.makedirs(a.out, exist_ok=True)
    files = []
    for k, im in enumerate(imgs):
        b = base64.b64decode(im["image_url"]["url"].split(",", 1)[1])
        if b[:8] != PNG_MAGIC:
            raise ToolError(f"image {k} is not a PNG")
        name = "composite.png" if k == 0 else f"layer_{k:02d}.png"
        pim = Image.open(io.BytesIO(b))
        pim.load()
        save_clean_png(pim, os.path.join(a.out, name))
        files.append({"file": name, "size": list(pim.size), "mode": pim.mode,
                      "sha256": sha256_file(os.path.join(a.out, name))})
    bm = resp.get("ming_bridge", {})
    manifest = {"tool": "python -m tools decompose", "model": a.model, "prompt": a.prompt,
                "source_sha256": hashlib.sha256(raw).hexdigest(),
                "params": {"layers": a.layers, "bucket": a.bucket, "seed": a.seed, "steps": a.steps,
                           "cfg": a.cfg},
                "server_ms": bm.get("ms"), "wall_s": wall, "working_size": bm.get("working_size"),
                "outputs": files}
    dump_json(os.path.join(a.out, "manifest.json"), manifest)
    print(json.dumps({"out": a.out, "layers": len(files) - 1, "wall_s": wall}))
    return 0
