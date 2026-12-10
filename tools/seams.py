"""seams: build the full-height seam occluders (and feather the section-2 vine strip) from existing Ming pixels."""
import colorsys
import os

from PIL import Image

from ._common import ToolError, save_clean_png, sha256_file

W, H = 240, 1440
HALF = 120
FEATHER = 16
WALK_TOPS = (1112, 1150, 1193)  # s2 top, s1 left top, s3 top: the occluder is 35% there so the top stays readable
WALK_HALF = 12
RAMP = 6
GROUND_ALPHA = 1.0  # lead decision: no see-through band; the renderer fades the whole occluder when overlapped


def fill_gaps(tree, cols, art_h):
    """rows[y][x] for x in [0, cols): opaque RGBA tuples; transparent gaps filled from the nearest opaque pixel."""
    px = tree.load()
    rows = []
    for y in range(art_h):
        src = [px[x, y] for x in range(cols)]
        opaque = [i for i, p in enumerate(src) if p[3] > 128]
        out = []
        for x in range(cols):
            p = src[x]
            if p[3] > 128:
                out.append((p[0], p[1], p[2], 255))
                continue
            if opaque:
                j = min(opaque, key=lambda i: (abs(i - x), i))
                q = src[j]
            else:
                q = rows[y - 1][x] if rows else (40, 30, 25, 255)
            out.append((q[0], q[1], q[2], 255))
        rows.append(out)
    return rows


def body(rows, art_h):
    """Full-height left-half grid (cols HALF, rows H): art rows, then ping-pong of the art's bottom rows."""
    return [rows[y] if y < art_h else rows[(art_h - 1) - (y - art_h)] for y in range(H)]


def feather_alpha(x):
    d = min(x, W - 1 - x)
    return min(1.0, (d + 0.5) / FEATHER)


def ground_factor(y):
    d = min(abs(y - t) for t in WALK_TOPS)
    if d <= WALK_HALF:
        return GROUND_ALPHA
    if d <= WALK_HALF + RAMP:
        return GROUND_ALPHA + (1.0 - GROUND_ALPHA) * (d - WALK_HALF) / RAMP
    return 1.0


def assemble(grid, recolour):
    img = Image.new("RGBA", (W, H))
    px = img.load()
    for y in range(H):
        row = grid[y]
        for x in range(W):
            r, g, b, _ = row[x // 2]  # 2x horizontal stretch of the 120-px trunk (no mirror line)
            if recolour:
                h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
                h = (h + 0.11) % 1.0  # bark brown -> moss/teal-grey
                s *= 0.78
                v *= 0.9
                r, g, b = (int(round(c * 255)) for c in colorsys.hsv_to_rgb(h, s, v))
            a = feather_alpha(x) * ground_factor(y)
            px[x, y] = (r, g, b, int(round(255 * a)))
    return img


def recoloured_grid(grid):
    """Different bark pattern for seam 1: columns read from a 40-column offset (triangle wave, no wrap) and a
    430-row shift."""
    shifted = []
    for y in range(H):
        yy = min((y + 430) % H, len(grid) - 1)
        r = grid[yy]
        shifted.append([r[HALF - 1 - abs((j + 40) % (2 * (HALF - 1)) - (HALF - 1))] for j in range(HALF)])
    return shifted


def feather_vines(src, dst):
    """Right edge of the vine strip fades to alpha 0 over its last 60 px (min() keeps re-runs idempotent)."""
    v = Image.open(src).convert("RGBA")
    w, h = v.size
    px = v.load()
    start = w - 60
    for x in range(start, w):
        k = (w - 1 - x) / float(w - 1 - start)
        for y in range(h):
            r, g, b, a = px[x, y]
            px[x, y] = (r, g, b, min(a, int(round(255 * k))))
    save_clean_png(v, dst)
    return v.size


def register(sub):
    p = sub.add_parser("seams", help="build seam occluders from the section-3 tree art; feather the vine strip",
                       description="python -m tools seams --tree assets/scene3/03_foreground_tree.png --out DIR")
    p.add_argument("--tree", required=True, help="section-3 foreground tree PNG (420x1100; trunk = left 120 cols)")
    p.add_argument("--out", required=True, help="output folder: seam1_occluder.png and seam2_occluder.png")
    p.add_argument("--vines", help="section-2 vine strip to feather (written to --vines-out)")
    p.add_argument("--vines-out", help="output path for the feathered vines (required with --vines)")
    p.set_defaults(func=run)


def run(a):
    if not os.path.isfile(a.tree):
        raise ToolError(f"no such file: {a.tree}")
    tree = Image.open(a.tree).convert("RGBA")
    art_h = tree.size[1]
    grid = body(fill_gaps(tree, HALF, art_h), art_h)
    os.makedirs(a.out, exist_ok=True)
    s2 = os.path.join(a.out, "seam2_occluder.png")
    s1 = os.path.join(a.out, "seam1_occluder.png")
    save_clean_png(assemble(grid, recolour=False), s2)
    save_clean_png(assemble(recoloured_grid(grid), recolour=True), s1)
    print(f"seam1 {s1} sha256 {sha256_file(s1)}")
    print(f"seam2 {s2} sha256 {sha256_file(s2)}")
    if a.vines:
        if not a.vines_out:
            raise ToolError("--vines needs --vines-out (the source is not modified)")
        print("vines feathered:", feather_vines(a.vines, a.vines_out))
    return 0
