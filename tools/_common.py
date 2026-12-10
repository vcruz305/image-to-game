"""Shared helpers for the image-to-game tools (stdlib + Pillow only)."""
import hashlib
import json
import os
import sys

from PIL import Image

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(TOOLS_DIR)
EXAMPLE = os.path.join(REPO, "examples", "relic-zero")
ASSETS = os.path.join(REPO, "assets")
GAME = os.path.join(REPO, "game")
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


class ToolError(Exception):
    """Expected failure with a message for the user (exit 1, no traceback)."""


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump_json(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=1)
        f.write("\n")


def require_env(name, what):
    """Endpoint and key come only from the environment (or a flag). The value is never printed."""
    v = os.environ.get(name, "").strip()
    if not v:
        raise ToolError(f"{what}: set the {name} environment variable (or pass the matching flag)")
    return v


def strip_image_metadata(path, fmt=None):
    """Re-save an image in place with no text chunks, EXIF, XMP or ICC profile.

    Pillow only writes what we ask for, so clearing `info` removes tEXt/iTXt/zTXt/eXIf-style metadata."""
    im = Image.open(path)
    fmt = fmt or im.format
    im.load()
    clean = im.copy()
    clean.info = {}
    tmp = path + ".strip.tmp"
    if fmt == "JPEG":
        clean.save(tmp, format="JPEG", quality=92, optimize=True)
    else:
        if clean.mode == "P" and "transparency" in im.info:
            clean.info = {"transparency": im.info["transparency"]}
        clean.save(tmp, format="PNG", optimize=False)
    os.replace(tmp, path)


def save_clean_png(img, path):
    """Write a PNG without any metadata chunks."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    img = img.copy()
    img.info = {}
    img.save(path, format="PNG")


def say(msg):
    print(msg, file=sys.stdout, flush=True)


def fail(msg, code=1):
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(code)
