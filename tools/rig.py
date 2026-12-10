"""rig: split the rigid 'legs' part into a static pelvis and two hinged legs (for the walk-cycle hinge)."""
import json
import math
import os

from PIL import Image

from ._common import ToolError, sha256_file

DARKEN = 0.88      # leg_back brightness (~12% darker: the far leg)
ALPHA_T = 40       # alpha threshold for silhouette runs
OVERLAP = 3        # legs start this many rows above the split row (hidden under the pelvis)
PELVIS_EXTRA = 3   # pelvis keeps rows < split_row + 3
PIVOT_ROWS = 8     # hip centroid rows: split_row .. split_row + 8
SWING_DEG = 18     # walk-cycle amplitude used by the preview


def find_split(img):
    """Split column = min-alpha-mass column in the lower 60% (smoothed); split row = first row below the
    search start where the silhouette has exactly two runs separated by >= 4 px."""
    W, H = img.size
    px = img.load()
    y0 = int(H * 0.40)
    mass = [0.0] * W
    for y in range(y0, H):
        for x in range(W):
            mass[x] += px[x, y][3]
    k = 3
    sm = []
    for i in range(W):
        lo, hi = max(0, i - k), min(W, i + k + 1)
        sm.append(sum(mass[lo:hi]) / (hi - lo))
    split_x = min(range(10, W - 10), key=lambda x: sm[x])
    split_y = None
    for y in range(y0, H):
        runs, x = [], 0
        while x < W:
            if px[x, y][3] > ALPHA_T:
                s = x
                while x < W and px[x, y][3] > ALPHA_T:
                    x += 1
                runs.append((s, x - 1))
            else:
                x += 1
        if len(runs) == 2 and runs[1][0] - runs[0][1] >= 4:
            split_y = y
            break
    if split_y is None:
        raise ToolError("could not find the leg split (is this the legs part of the rig?)")
    return split_x, split_y


def hip_centroid_x(img, x_lo, x_hi, split_y):
    """Alpha-weighted centroid x of one leg in rows split_y..split_y+PIVOT_ROWS (local px)."""
    px = img.load()
    W, H = img.size
    sw = sx = 0.0
    for y in range(split_y, min(H, split_y + PIVOT_ROWS + 1)):
        for x in range(x_lo, x_hi):
            a = px[x, y][3]
            sw += a
            sx += a * x
    return round(sx / sw, 2) if sw else (x_lo + x_hi) / 2


def build_parts(img, split_x, split_y):
    W, H = img.size
    top = split_y - OVERLAP
    pelvis = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    front = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    back = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    src = img.load()
    pp, fp, bp = pelvis.load(), front.load(), back.load()
    for y in range(H):
        for x in range(W):
            r, g, b, a = src[x, y]
            if a <= 0:
                continue
            if y < split_y + PELVIS_EXTRA:
                pp[x, y] = (r, g, b, a)
            if y >= top:
                if x >= split_x:
                    fp[x, y] = (r, g, b, a)
                else:
                    bp[x, y] = (int(r * DARKEN), int(g * DARKEN), int(b * DARKEN), a)
    return pelvis, front, back


def rotate_about(img, pivot, deg):
    """Rotate img about pivot (local px), nearest sampling. Positive deg = clockwise on screen."""
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    px, py = pivot
    src, dst = img.load(), out.load()
    W, H = img.size
    for y in range(H):
        for x in range(W):
            dx, dy = x - px, y - py
            sx = int(round(c * dx + s * dy + px))
            sy = int(round(-s * dx + c * dy + py))
            if 0 <= sx < W and 0 <= sy < H:
                dst[x, y] = src[sx, sy]
    return out


def preview_swing(pelvis, back, front, pivots, path):
    """-18/0/+18 deg: legs swing in anti-phase about their own hips, pelvis static. 4x nearest."""
    W, H = pelvis.size
    gap = 6
    tiles = []
    for deg in (-SWING_DEG, 0, SWING_DEG):
        t = Image.new("RGBA", (W, H), (40, 44, 52, 255))
        t.alpha_composite(rotate_about(back, pivots["leg_back"], -deg))
        t.alpha_composite(pelvis)
        t.alpha_composite(rotate_about(front, pivots["leg_front"], deg))
        tiles.append(t)
    sheet = Image.new("RGBA", (W * 3 + gap * 4, H + gap * 2), (18, 18, 22, 255))
    for i, t in enumerate(tiles):
        sheet.alpha_composite(t, (gap + i * (W + gap), gap))
    sheet = sheet.resize((sheet.width * 4, sheet.height * 4), Image.Resampling.NEAREST)
    sheet.save(path)


def register(sub):
    p = sub.add_parser("rig", help="split the rigid legs part into pelvis + two hinged legs",
                       description="Reads RIG_DIR/legs.png and RIG_DIR/rig.json; writes pelvis.png, leg_back.png, "
                                   "leg_front.png and an updated rig.json into --out. Prints the split and pivots.")
    p.add_argument("--rig-dir", required=True, help="folder with legs.png and rig.json (e.g. assets/scene1/rig)")
    p.add_argument("--out", required=True, help="output folder (must differ from --rig-dir)")
    p.add_argument("--preview", help="write swing.png (legs at -18/0/+18 deg) to this folder")
    p.set_defaults(func=run)


def run(a):
    legs_path = os.path.join(a.rig_dir, "legs.png")
    rigp = os.path.join(a.rig_dir, "rig.json")
    if not (os.path.isfile(legs_path) and os.path.isfile(rigp)):
        raise ToolError(f"{a.rig_dir} needs legs.png and rig.json")
    if os.path.abspath(a.out) == os.path.abspath(a.rig_dir):
        raise ToolError("--out must be a different folder: the rig is not rewritten in place")
    os.makedirs(a.out, exist_ok=True)
    src = Image.open(legs_path).convert("RGBA")
    W, H = src.size
    split_x, split_y = find_split(src)
    pelvis, front, back = build_parts(src, split_x, split_y)
    pivots = {"leg_back": [hip_centroid_x(src, 0, split_x, split_y), split_y],
              "leg_front": [hip_centroid_x(src, split_x, W, split_y), split_y]}
    pelvis.save(os.path.join(a.out, "pelvis.png"), optimize=True)
    front.save(os.path.join(a.out, "leg_front.png"), optimize=True)
    back.save(os.path.join(a.out, "leg_back.png"), optimize=True)
    with open(rigp, encoding="utf-8") as f:
        rig = json.load(f)
    legs = rig["parts"]["legs"]
    hip_src = rig["joints_source_px"]["hip"]
    waist_local = [hip_src[0] - legs["placement_source_px"][0], hip_src[1] - legs["placement_source_px"][1]]
    specs = {
        "pelvis": (pelvis, waist_local, "static both-hip band (legs.png rows < split_row+3); never rotated; "
                                        "pivot = waist centre"),
        "leg_back": (back, pivots["leg_back"], "left/far leg, darkened ~12%; hinged at its own hip "
                                               "(rows >= split_row-3)"),
        "leg_front": (front, pivots["leg_front"], "right/near leg; hinged at its own hip (rows >= split_row-3)"),
    }
    for pid, (img, piv, note) in specs.items():
        rig["parts"][pid] = {
            "file": f"rig/{pid}.png",
            "sha256": sha256_file(os.path.join(a.out, f"{pid}.png")),
            "size_px": list(img.size),
            "placement_source_px": legs["placement_source_px"],
            "pivot_local_px": piv,
            "split_column_local_px": split_x,
            "split_row_local_px": split_y,
            "derived_from": "rig/legs.png via python -m tools rig",
            "note": note,
        }
    rig["back_to_front"] = ["leg_back", "pelvis", "torso", "head", "scarf", "arm_front", "backpack", "leg_front"]
    rig["stride"] = {
        "note": "pelvis is static. leg_back/leg_front replace the rigid 'legs' part when present; each rotates "
                "about its own pivot_local_px (its hip). 'legs' is kept as the fallback when split assets are missing.",
        "amplitude_deg": 18,
    }
    with open(os.path.join(a.out, "rig.json"), "w", encoding="utf-8") as f:
        json.dump(rig, f, indent=1)
        f.write("\n")
    if a.preview:
        os.makedirs(a.preview, exist_ok=True)
        preview_swing(pelvis, back, front, pivots, os.path.join(a.preview, "swing.png"))
    print(json.dumps({"split_x": split_x, "split_y": split_y, "pivots": pivots, "waist_local": waist_local,
                      "shas": {k: rig["parts"][k]["sha256"][:12] for k in specs}}))
    return 0
