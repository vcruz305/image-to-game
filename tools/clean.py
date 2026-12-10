"""clean: alpha floor, trim to the alpha bbox, and a QA report for RGBA PNG layers and sprites."""
import json
import os
from pathlib import Path

from PIL import Image

from ._common import ToolError, sha256_file, strip_image_metadata

ALPHA_FLOOR = 4  # pixels with 1 <= alpha < 4 are VAE noise: alpha -> 0 (and RGB of alpha-0 pixels -> 0)
TEXT_CHUNKS = (b"tEXt", b"zTXt", b"iTXt", b"eXIf")


def png_text_chunks(path):
    """Names of metadata chunks present in a PNG file (empty list = clean)."""
    found = []
    with open(path, "rb") as f:
        if f.read(8) != b"\x89PNG\r\n\x1a\n":
            return ["not-a-png"]
        while True:
            head = f.read(8)
            if len(head) < 8:
                break
            n, typ = int.from_bytes(head[:4], "big"), head[4:]
            if typ in TEXT_CHUNKS:
                found.append(typ.decode())
            f.seek(n + 4, 1)
            if typ == b"IEND":
                break
    return found


def floor_alpha(im, floor=ALPHA_FLOOR):
    """Return (new_image, n_changed). Only pixels with 1 <= alpha < floor change."""
    im = im.convert("RGBA")
    px = list(im.getdata())
    n = 0
    out = []
    for r, g, b, a in px:
        if 1 <= a < floor:
            a = 0
            n += 1
        if a == 0:
            r = g = b = 0
        out.append((r, g, b, a))
    res = Image.new("RGBA", im.size)
    res.putdata(out)
    return res, n


def qa_report(im):
    im = im.convert("RGBA")
    w, h = im.size
    a = im.getchannel("A")
    ap = a.load()
    border = [ap[x, 0] for x in range(w)] + [ap[x, h - 1] for x in range(w)] + \
             [ap[0, y] for y in range(h)] + [ap[w - 1, y] for y in range(h)]
    hist = a.histogram()
    gt0 = sum(hist[1:])
    ge250 = sum(hist[250:])
    return {"size": [w, h], "bbox_alpha_gt0": im.getchannel("A").point(lambda v: 255 if v > 0 else 0).getbbox(),
            "px_alpha_gt0": gt0, "px_alpha_ge250": ge250,
            "px_alpha_1_to_3": sum(hist[1:ALPHA_FLOOR]),
            "border_px_opaque": sum(1 for v in border if v >= 128),
            "coverage_alpha_gt0": round(gt0 / (w * h), 4)}


def register(sub):
    p = sub.add_parser("clean", help="alpha floor, optional trim, QA report for RGBA layers",
                       description="Dry run by default. --apply rewrites files that have alpha 1..3 pixels. "
                                   "--trim writes trimmed copies to --out with the crop origin recorded.")
    p.add_argument("--dir", required=True, help="directory to scan (recursive)")
    p.add_argument("--apply", action="store_true", help="rewrite files in place (default: dry run)")
    p.add_argument("--floor", type=int, default=ALPHA_FLOOR)
    p.add_argument("--trim", action="store_true", help="also write trimmed copies to --out")
    p.add_argument("--out", help="output directory for --trim")
    p.add_argument("--pad", type=int, default=2, help="px of padding kept around the trim box (default 2)")
    p.add_argument("--json", help="write the report to this file")
    p.set_defaults(func=run)


def run(a):
    root = Path(a.dir)
    if not root.is_dir():
        raise ToolError(f"not a directory: {a.dir}")
    if a.trim and not a.out:
        raise ToolError("--trim needs --out")
    report = {"dir": str(root), "mode": "apply" if a.apply else "dry_run", "floor": a.floor, "files": {}}
    totals = {"scanned": 0, "with_low_alpha": 0, "px_low_alpha": 0, "rewritten": 0, "skipped_not_rgba": 0,
              "text_chunk_files": 0, "trimmed": 0}
    for p in sorted(root.rglob("*.png")):
        rel = str(p.relative_to(root))
        totals["scanned"] += 1
        chunks = png_text_chunks(p)
        im = Image.open(p)
        info = {"mode": im.mode, "text_chunks": chunks}
        if chunks:
            totals["text_chunk_files"] += 1
        if im.mode != "RGBA":
            info["skipped"] = "not RGBA"
            totals["skipped_not_rgba"] += 1
            report["files"][rel] = info
            print(f"SKIP  {rel} (mode {im.mode})")
            continue
        im.load()
        q = qa_report(im)
        info.update(q)
        new, n = floor_alpha(im, a.floor)
        info["px_alpha_1_to_3_fixable"] = n
        if n:
            totals["with_low_alpha"] += 1
            totals["px_low_alpha"] += n
        if a.apply and n:
            tmp = p.with_name(p.name + ".floor.tmp.png")
            new.save(tmp, format="PNG")
            os.replace(tmp, p)
            strip_image_metadata(str(p))
            info["sha256_after"] = sha256_file(p)
            totals["rewritten"] += 1
        if a.trim:
            bb = q["bbox_alpha_gt0"]
            if bb:
                x0, y0, x1, y1 = bb
                x0, y0 = max(0, x0 - a.pad), max(0, y0 - a.pad)
                x1, y1 = min(im.size[0], x1 + a.pad), min(im.size[1], y1 + a.pad)
                crop = new.crop((x0, y0, x1, y1))
                dst = Path(a.out) / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                crop.save(dst, format="PNG")
                strip_image_metadata(str(dst))
                info["trim_origin_px"] = [x0, y0]
                info["trimmed_size"] = [x1 - x0, y1 - y0]
                totals["trimmed"] += 1
        report["files"][rel] = info
        tag = "FIXED" if a.apply and n else ("WOULD" if n else "OK   ")
        print(f"{tag}  {rel}  alpha1-{a.floor - 1}: {n}  coverage {q['coverage_alpha_gt0']}  "
              f"border_opaque {q['border_px_opaque']}")
    report["totals"] = totals
    print(f"\n{report['mode'].upper()}: {totals}")
    if not a.apply:
        print("dry run: nothing rewritten. Re-run with --apply to rewrite.")
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w") as f:
            json.dump(report, f, indent=2)
            f.write("\n")
    return 0
