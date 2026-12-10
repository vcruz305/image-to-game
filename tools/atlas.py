"""atlas: slice Ming Design sprite sheets into frames (slice) and pack frames into the game's atlas (pack)."""
import json
import os
import sys

from PIL import Image, ImageDraw

from ._common import ToolError, dump_json, load_json, sha256_file, strip_image_metadata

PIVOT = [163, 337]   # registration pivot: frame centre x, feet baseline y
FEET = [208, 337]    # measured idle feet centre (the renderer puts this point on the explorer's x, y)
COLS = 8             # atlas grid width in frames
MAGENTA = (255, 0, 255)


# ----------------------------------------------------------------- slice (sheet -> frames)

def _is_bg(r, g, b, bg, thr):
    if bg == MAGENTA:
        return r >= 200 and g <= 90 and b >= 110 and b - g >= 90
    return max(abs(r - bg[0]), abs(g - bg[1]), abs(b - bg[2])) <= thr


def key_cell(im, bg, thr):
    """RGBA with the background removed: colour-class mask, then only the border-connected part is filled."""
    rgb = im.convert("RGB")
    w, h = rgb.size
    src = rgb.load()
    mask = Image.new("L", (w, h), 0)
    mp = mask.load()
    for y in range(h):
        for x in range(w):
            if _is_bg(*src[x, y], bg, thr):
                mp[x, y] = 255
    for p in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w // 2, 0), (w // 2, h - 1), (0, h // 2),
              (w - 1, h // 2)]:
        if mp[p] == 255:
            ImageDraw.floodfill(mask, p, 128, thresh=0)
    mp = mask.load()
    out = Image.new("RGBA", (w, h))
    op = out.load()
    for y in range(h):
        for x in range(w):
            if mp[x, y] != 0:
                op[x, y] = (0, 0, 0, 0)
            else:
                r, g, b = src[x, y]
                op[x, y] = (r, g, b, 255)
    alpha = out.getchannel("A").load()
    for y in range(h):
        for x in range(w):
            if op[x, y][3] == 0:
                continue
            near = any(0 <= x + dx < w and 0 <= y + dy < h and alpha[x + dx, y + dy] == 0
                       for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            if near and bg == MAGENTA:
                r, g, b, _ = op[x, y]
                if r > g + 35 and b > g + 35:  # magenta spill on the fringe
                    m = (r + b) // 2
                    op[x, y] = (min(r, max(g, m - 60)), g, min(b, max(g, m - 60)), 255)
    for y in range(h):
        for x in range(w):
            if op[x, y][3] < 4:
                op[x, y] = (0, 0, 0, 0)
    return out


def _components(sheet):
    W, H = sheet.size
    ap = sheet.getchannel("A").load()
    lab = [0] * (W * H)
    nxt = 0
    for y0 in range(H):
        for x0 in range(W):
            if ap[x0, y0] < 128 or lab[y0 * W + x0]:
                continue
            nxt += 1
            stack = [(x0, y0)]
            lab[y0 * W + x0] = nxt
            while stack:
                x, y = stack.pop()
                for yy in (y - 1, y, y + 1):
                    if yy < 0 or yy >= H:
                        continue
                    for xx in (x - 1, x, x + 1):
                        if 0 <= xx < W and ap[xx, yy] >= 128 and not lab[yy * W + xx]:
                            lab[yy * W + xx] = nxt
                            stack.append((xx, yy))
    return lab, nxt


def cell_images(sheet, rows, cols):
    """{(r, c): sheet-sized image with only that cell's figure}. Shared components (touching neighbours) are split
    by nearest figure centroid, so each cell keeps its own figure and drops the neighbour's parts."""
    W, H = sheet.size
    lab, n = _components(sheet)
    cw, ch = W // cols, H // rows
    owner, cent = {}, {}
    for r in range(rows):
        for c in range(cols):
            xa, xb = c * cw + cw // 4, (c + 1) * cw - cw // 4
            ya, yb = r * ch + ch // 8, (r + 1) * ch - ch // 8
            counts = {}
            for y in range(ya, yb):
                for x in range(xa, xb):
                    L = lab[y * W + x]
                    if L:
                        counts[L] = counts.get(L, 0) + 1
            if counts:
                owner[(r, c)] = max(counts, key=lambda k: counts[k])
    for (r, c), L in owner.items():
        tot = acc = 0
        for y in range(r * ch, (r + 1) * ch):
            for x in range(W):
                if lab[y * W + x] == L:
                    tot += 1
                    acc += x
        cent[(r, c)] = acc / tot if tot else c * cw + cw / 2
    out = {}
    sp = sheet.load()
    for (r, c), L in owner.items():
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ip = img.load()
        sharers = [k for k, v in owner.items() if v == L and k[0] == r]
        for y in range(r * ch, (r + 1) * ch):
            for x in range(W):
                if lab[y * W + x] != L:
                    continue
                if sharers and min(sharers, key=lambda k: abs(x - cent[k])) != (r, c):
                    continue
                ip[x, y] = sp[x, y]
        out[(r, c)] = img
    return out


def _bbox_alpha(im):
    return im.getchannel("A").point(lambda v: 255 if v >= 128 else 0).getbbox()


def slice_sheets(cfg, root, out_dir, log=print):
    """Cut every animation sheet into its kept cells, normalise scale and ground, write frames/<anim>_<cell>.png."""
    bg = MAGENTA if cfg.get("bg", "magenta") == "magenta" else (128, 128, 128)
    thr = cfg.get("bg_thr", 70)
    anims = cfg["anims"]
    cells_by_anim = {}
    for name, spec in anims.items():
        path = os.path.join(root, spec["sheet"])
        if not os.path.isfile(path):
            raise ToolError(f"sheet not found: {spec['sheet']}")
        sheet = key_cell(Image.open(path), bg, thr)
        own = cell_images(sheet, spec["rows"], spec["cols"])
        cw, ch = sheet.size[0] // spec["cols"], sheet.size[1] // spec["rows"]
        allc = []
        for i in range(spec.get("sheet_cells", spec["rows"] * spec["cols"])):
            r, c = divmod(i, spec["cols"])
            cell = own[(r, c)].crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch))
            bb = _bbox_alpha(cell)
            if bb is None:
                raise ToolError(f"empty cell {i} in {spec['sheet']}")
            allc.append({"img": cell, "bb": bb, "idx": i})
        cells_by_anim[name] = allc
    ref = cells_by_anim[cfg.get("ref_anim", "idle")]
    heights = sorted(c["bb"][3] - c["bb"][1] for c in ref)
    scale = cfg["target_h"] / heights[len(heights) // 2]
    log(f"reference heights {heights} -> scale {scale:.4f}")
    placed = []
    for name, cells in cells_by_anim.items():
        spec = anims[name]
        keep = spec.get("keep", [c["idx"] for c in cells[: spec.get("frames", len(cells))]])
        sg_sheet = max(c["bb"][3] for c in cells)
        snap = name in cfg.get("snap_ground", [])
        for c in cells:
            if c["idx"] not in keep:
                continue
            x0, y0, x1, y1 = c["bb"]
            sg = y1 if snap else sg_sheet
            crop = c["img"].crop((x0, y0, x1, y1))
            nw, nh = max(1, round((x1 - x0) * scale)), max(1, round((y1 - y0) * scale))
            crop = crop.resize((nw, nh), Image.BOX)
            crop.putalpha(crop.getchannel("A").point(lambda v: 255 if v >= 128 else 0))
            if c["idx"] in spec.get("mirror", []):
                crop = crop.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            rel_bottom = (y1 - sg) * scale
            placed.append({"name": f"{name}_{c['idx']:02d}", "img": crop, "cx": (x0 + x1) / 2 * scale,
                           "rel_bottom": rel_bottom, "w": nw, "h": nh})
    pad = cfg.get("pad", 6)
    max_w = max(p["w"] for p in placed)
    base = int(round(max(max(p["h"] - p["rel_bottom"] for p in placed), 0))) + pad
    canvas_w = max_w + 2 * pad
    canvas_w += canvas_w % 2
    canvas_h = base + pad
    canvas_h += canvas_h % 2
    cx = canvas_w // 2
    fdir = os.path.join(out_dir, "frames")
    os.makedirs(fdir, exist_ok=True)
    for f in os.listdir(fdir):
        if f.endswith(".png"):
            os.remove(os.path.join(fdir, f))
    for p in placed:
        frame = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
        oy = int(round(base + p["rel_bottom"] - p["h"]))
        ox = int(round(cx - p["w"] / 2))
        frame.alpha_composite(p["img"], (max(0, min(canvas_w - p["w"], ox)), max(0, oy)))
        save = os.path.join(fdir, p["name"] + ".png")
        frame.save(save, format="PNG")
        strip_image_metadata(save)
    log(f"wrote {len(placed)} frames, canvas {canvas_w}x{canvas_h}, baseline {base}")
    return {"frames": len(placed), "canvas": [canvas_w, canvas_h], "baseline": base, "scale": round(scale, 5)}


# ----------------------------------------------------------------- pack (frames -> atlas)

def shared_palette(frames, ncol):
    """One median-cut palette of ncol colours from every opaque pixel of every frame (no dithering)."""
    pts = []
    for im in frames:
        pts += [p[:3] for p in im.getdata() if p[3] >= 128]
    strip = Image.new("RGB", (len(pts), 1))
    strip.putdata(pts)
    pal_src = strip.quantize(colors=ncol, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal_img = Image.new("P", (1, 1))
    pal_img.putpalette(pal_src.getpalette()[: ncol * 3])
    return pal_img


def pack_atlas(cfg, frames_dir, out_dir):
    """Pack frames/<name>.png into atlas.png + atlas.json (the contract src/render/anim.js reads)."""
    W, H = cfg["frame_size"]
    names, anim_meta = [], {}
    for anim, spec in cfg["anims"].items():
        fr = [f"{anim}_{i:02d}" for i in spec["keep"]]
        names += fr
        anim_meta[anim] = {"frames": [n + ".png" for n in fr], "fps": spec["fps"], "loop": spec["loop"]}
    if len(set(names)) != len(names):
        raise ToolError("duplicate frame names in the atlas spec")
    raw = {}
    for n in names:
        p = os.path.join(frames_dir, n + ".png")
        if not os.path.isfile(p):
            raise ToolError(f"missing frame {n}.png in {frames_dir}")
        im = Image.open(p).convert("RGBA")
        if im.size != (W, H):
            raise ToolError(f"{n}.png is {im.size}, the atlas expects {W}x{H}")
        raw[n] = im
    ncol = cfg.get("palette_colours") or 0
    palette = shared_palette(raw.values(), ncol) if ncol else None
    imgs = {}
    for n, im in raw.items():
        a = im.getchannel("A").point(lambda v: 255 if v >= 128 else 0)
        if palette is not None:
            # one shared palette from every opaque pixel of every frame, no dithering (crisper, smaller)
            qp = Image.new("RGB", im.size)
            qp.paste(im.convert("RGB"))
            qp = qp.quantize(palette=palette, dither=Image.Dither.NONE).convert("RGB")
            imgs[n] = Image.merge("RGBA", (*qp.split(), a))
        else:
            imgs[n] = Image.merge("RGBA", (*im.split()[:3], a))
    rows = (len(names) + COLS - 1) // COLS
    atlas = Image.new("RGBA", (COLS * W, rows * H), (0, 0, 0, 0))
    frames = {}
    for i, n in enumerate(names):
        x, y = (i % COLS) * W, (i // COLS) * H
        atlas.paste(imgs[n], (x, y))
        frames[n] = {"frame": {"x": x, "y": y, "w": W, "h": H}, "pivot": PIVOT, "feet": FEET}
    os.makedirs(out_dir, exist_ok=True)
    png = os.path.join(out_dir, "atlas.png")
    atlas.save(png, format="PNG", optimize=True)
    meta = {"image": "atlas.png", "image_sha256": sha256_file(png), "frame_size": [W, H],
            "pivot_def": "registration pivot = frame centre x=163; feet = measured contact point (feet_px) that "
                         "the renderer places on the explorer's (x, y)",
            "pivot": PIVOT, "feet_px": FEET, "facing": "right", "frames": frames, "animations": anim_meta,
            "scale_from_source": cfg.get("scale_from_source"), "target_height_px": cfg["target_h"],
            "baseline_y": PIVOT[1], "palette_colours": ncol or None, "source_fixes": cfg.get("source_fixes", {})}
    dump_json(os.path.join(out_dir, "atlas.json"), meta)
    return png


def register(sub):
    p = sub.add_parser("atlas", help="slice sprite sheets into frames, or pack frames into atlas.png/json",
                       description="atlas slice --config CFG --root DIR --out DIR   (sheets -> frames/)\n"
                                   "atlas pack  --config CFG --frames DIR --out DIR (frames -> atlas.png + atlas.json)")
    sp = p.add_subparsers(dest="atlas_cmd", metavar="{slice,pack}", required=True)
    s = sp.add_parser("slice", help="cut keyed sheets into normalised frames")
    s.add_argument("--config", required=True)
    s.add_argument("--root", default=None, help="base for the sheet paths (default: the repo root)")
    s.add_argument("--out", required=True)
    s.set_defaults(func=run_slice)
    k = sp.add_parser("pack", help="pack frames into one atlas")
    k.add_argument("--config", required=True)
    k.add_argument("--frames", required=True, help="folder with <anim>_<NN>.png frames")
    k.add_argument("--out", required=True)
    k.set_defaults(func=run_pack)
    p.set_defaults(func=lambda a: p.print_help() or 2)


def run_slice(a):
    from ._common import REPO
    cfg = load_json(a.config)
    root = a.root or REPO
    info = slice_sheets(cfg, root, a.out, log=lambda m: print(m, file=sys.stderr))
    print(json.dumps(info))
    return 0


def run_pack(a):
    cfg = load_json(a.config)
    png = pack_atlas(cfg, a.frames, a.out)
    print(json.dumps({"atlas": png, "frames": sum(len(v["frames"]) for v in
                                                    json.load(open(os.path.join(a.out, "atlas.json")))["animations"].values()
                                                    )}))
    return 0
