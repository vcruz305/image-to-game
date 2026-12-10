"""terrain: measure walkable tops, extents and pits from a section's source pixels (moss-cap edge search)."""
import json
import os
import statistics

from PIL import Image, ImageDraw, ImageFont

from ._common import ToolError, load_json

WIN = 24          # +- rows around a seed y for the top search
SEED_TOL = 12     # a column counts as seed if its top is within this of the seed y
PRESENT_TOL = 5   # a column is 'present' on a surface if its top is within this of the surface top
MISS_END = 14     # a surface ends after this many consecutive non-present columns


def percentile(values, q):
    """numpy-compatible linear percentile (q in 0..100)."""
    s = sorted(values)
    if not s:
        return 0.0
    k = (len(s) - 1) * q / 100.0
    lo = int(k)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def measure(src_path, spec):
    im = Image.open(src_path).convert("RGB")
    W, H = im.size
    px = im.load()

    def moss(x, y):
        r, g, b = px[x, y]
        return g > r + 15 and g > b + 15

    def top_x(x, ya):
        y0, y1 = max(0, ya - WIN), min(H - 1, ya + WIN)
        for y in range(y0, y1 + 1):
            if moss(x, y):
                return y
        return None

    out = []
    for s in spec["surfaces"]:
        ya = s["y_approx"]
        seed = []
        for x in range(s["x0"] + 10, s["x1"] - 9):
            t = top_x(x, ya)
            if t is not None and abs(t - ya) <= SEED_TOL:
                seed.append((x, t))
        if len(seed) < 20:
            out.append({"id": s["id"], "kind": s["kind"], "error": "too few moss-top columns in seed span",
                        "y_approx_input": ya})
            continue
        yt = float(statistics.median([t for _, t in seed]))

        def present(x):
            t = top_x(x, ya)
            return t is not None and abs(t - yt) <= PRESENT_TOL

        x0 = s["x0"] + 10
        miss, x = 0, x0
        while x > 0 and miss < MISS_END:
            x -= 1
            if present(x):
                x0, miss = x, 0
            else:
                miss += 1
        x1 = s["x1"] - 10
        miss, x = 0, x1
        while x < W - 1 and miss < MISS_END:
            x += 1
            if present(x):
                x1, miss = x, 0
            else:
                miss += 1
        tt = [top_x(x, ya) for x in range(x0, x1 + 1)]
        dev = [abs(t - yt) for t in tt if t is not None and abs(t - yt) <= PRESENT_TOL]
        p90 = percentile(dev, 90) if dev else 0.0
        out.append({"id": s["id"], "kind": s["kind"], "x0": int(x0), "x1": int(x1), "y_top": int(round(yt)),
                    "flatness_p90_px": round(p90, 1), "uncertainty_px": round(max(2.0, p90), 1),
                    "y_approx_input": ya, "seed_span": [s["x0"], s["x1"]]})
    gr = sorted([s for s in out if s.get("kind") == "ground" and "x0" in s], key=lambda s: s["x0"])
    pits = []
    for a_, b_ in zip(gr, gr[1:]):
        if abs(a_["y_top"] - b_["y_top"]) <= 6 and b_["x0"] - a_["x1"] > 4:
            w = b_["x0"] - a_["x1"] - 1
            pits.append({"x0": a_["x1"] + 1, "x1": b_["x0"] - 1, "width_px": w, "width_frac": round(w / W, 3),
                         "uncertainty_px": 3})
    return out, pits, (W, H), im


def preview(im, out, pits, path):
    pv = im.copy()
    d = ImageDraw.Draw(pv)
    font = ImageFont.load_default(size=30)
    gr = [s for s in out if s.get("kind") == "ground" and "x0" in s]
    for s in out:
        if "x0" not in s:
            continue
        c = (255, 40, 40) if s["kind"] == "ground" else (60, 255, 80)
        d.line([(s["x0"], s["y_top"]), (s["x1"], s["y_top"])], fill=c, width=6)
        d.text((s["x0"] + 8, s["y_top"] - 40), f'{s["id"]} y{s["y_top"]}', fill=c, font=font)
    if gr:
        for p in pits:
            d.rectangle([p["x0"], gr[0]["y_top"] - 40, p["x1"], gr[0]["y_top"] + 120], outline=(255, 0, 255), width=6)
    pv.resize((1600, 900), Image.LANCZOS).save(path, quality=90)


def register(sub):
    p = sub.add_parser("terrain", help="measure walk tops, extents and pits from a section's source.png",
                       description="Reads SECTION_DIR/source.png and a spec (surface seeds). Writes terrain.json "
                                   "and terrain-preview.jpg. Pixel-measured surfaces are +-4 px; visual estimates "
                                   "must be labelled in the spec.")
    p.add_argument("--section-dir", required=True, help="folder with source.png")
    p.add_argument("--spec", required=True, help="JSON with a 'surfaces' list: id, kind, x0, x1, y_approx")
    p.add_argument("--out", help="output folder (default: --section-dir)")
    p.set_defaults(func=run)


def run(a):
    src = os.path.join(a.section_dir, "source.png")
    if not os.path.isfile(src):
        raise ToolError(f"no source.png in {a.section_dir}")
    spec = load_json(a.spec)
    out_dir = a.out or a.section_dir
    os.makedirs(out_dir, exist_ok=True)
    surfaces, pits, canvas, im = measure(src, spec)
    res = {"section": os.path.basename(os.path.normpath(a.section_dir)), "canvas": list(canvas),
           "method": spec.get("method", ""), "walkable_surfaces": surfaces, "pits": pits}
    with open(os.path.join(out_dir, "terrain.json"), "w") as f:
        f.write(json.dumps(res, indent=2) + "\n")
    preview(im, surfaces, pits, os.path.join(out_dir, "terrain-preview.jpg"))
    for s in surfaces:
        if "x0" in s:
            print(s["id"], s["kind"], "x", s["x0"], s["x1"], "y", s["y_top"], "p90", s["flatness_p90_px"])
        else:
            print(s["id"], s.get("error"))
    print("pits", pits)
    return 0
