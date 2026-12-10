"""Validate the Relic Zero world level (game/levels/relic-zero-world.level.json).

Stdlib only. Checks: schema and bounds; terrain sync (sections 2 and 3 surfaces == examples/relic-zero/sections/
sectionN/terrain.json shifted by offset_x; section 1 == the classic level); reachability with a discrete
jump/fall simulation that mirrors game/src/game/sim.js; the critical path; relics; enemies; blind-landing risk.

Run:  python -m tools validate [--level PATH] [--classic PATH] [--quiet]
Exit status 0 when there are no errors (warnings do not fail).
"""
import json
import math
import os
import sys

from ._common import ToolError, load_json

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
DEFAULT_LEVEL = os.path.join(ROOT, "game", "levels", "relic-zero-world.level.json")
CLASSIC_LEVEL = os.path.join(ROOT, "game", "levels", "relic-zero.level.json")
RUNTIME_KEYS = ["world", "viewport", "camera", "sections", "checkpoints_policy", "checkpoints", "surfaces", "solids",
                "critical_path", "tuning", "enemies", "relics", "doors", "relic_total"]
TERRAIN = {
    "s2": os.path.join(ROOT, "examples", "relic-zero", "sections", "section2", "terrain.json"),
    "s3": os.path.join(ROOT, "examples", "relic-zero", "sections", "section3", "terrain.json"),
}
DT = 1.0 / 60.0  # sim.js DT
ERRORS, WARNS, INFO = [], [], []


def err(msg):
    ERRORS.append(msg)


def warn(msg):
    WARNS.append(msg)


def load(path):
    return load_json(path)


# ----------------------------------------------------------------- physics (mirrors sim.js)
class Phys:
    def __init__(self, tuning, support_frac, half_w):
        self.g = tuning["gravity"]
        self.max_fall = tuning["max_fall"]
        self.run = tuning["run_max"]
        self.jump_v = tuning["jump_v"]
        self.cut_v = tuning["jump_cut_v"]
        self.step_up = tuning.get("step_up_px", 0)
        self.hw = half_w * support_frac  # support half-width (sim: findLanding/supportAt)
        self.half_w = half_w
        self._jump = self.traj(-self.jump_v, hold=True)
        self.max_rise = max(u for _, u, _ in self._jump)
        self._tap = self.traj(-self.jump_v, hold=False)
        self.tap_rise = max(u for _, u, _ in self._tap)

    def traj(self, v0, hold, T=4.0):
        """Simulate one airborne arc. up = height above takeoff (px, +up). Same order as sim.js:
        cut check, then gravity, then integrate. Returns [(t, up, vy)]."""
        out = [(0.0, 0.0, v0)]
        v, up, t = v0, 0.0, 0.0
        for _ in range(int(T / DT)):
            if not hold and v < -self.cut_v:
                v = -self.cut_v
            v = min(v + self.g * DT, self.max_fall)
            up = up - v * DT
            t += DT
            out.append((t, up, v))
            if v > 0 and up < -1500:
                break
        return out

    @staticmethod
    def t_cross_down(arc, H):
        """First time the arc crosses height H while descending (up decreasing through H)."""
        for (t0, u0, v0), (t1, u1, v1) in zip(arc, arc[1:]):
            if u0 > H >= u1 and v1 >= 0:
                f = (u0 - H) / (u0 - u1) if u0 != u1 else 0.0
                return t0 + f * (t1 - t0)
        return None

    def dx_jump(self, H):
        """Max horizontal distance (running at run_max, full-hold jump) to land on a surface H px above
        (H>0) or below (H<0) the takeoff height. None if unreachable."""
        t = self.t_cross_down(self._jump if H < self.max_rise else [], H)
        return None if t is None else self.run * t

    def dx_fall(self, d):
        """Horizontal distance while falling d px from a walk-off (vy=0)."""
        arc = self.traj(0.0, hold=True)
        t = self.t_cross_down(arc, -d)
        return None if t is None else self.run * t

    def flight_time_jump(self, H):
        return self.t_cross_down(self._jump, H)


# ----------------------------------------------------------------- geometry helpers
def gap(a, b):
    return max(0.0, b["x0"] - a["x1"], a["x0"] - b["x1"])


def edge(P, a, b):
    """Directed edge a->b (player stands on a, reaches b). Returns (kind, info) or None.
    rise = a.y - b.y (positive: b is higher)."""
    rise = a["y"] - b["y"]
    g = gap(a, b)
    walk_lim = 2 * P.hw  # centre may stand on both spans
    if abs(rise) <= 0.5 and g < walk_lim:
        return ("walk", {"rise": rise, "gap": g})
    if 0 < rise <= P.step_up and g < walk_lim:
        return ("step", {"rise": rise, "gap": g})
    if rise > 0:
        if rise <= P.max_rise:
            dx = P.dx_jump(rise)
            if dx is not None and g <= dx:
                return ("jump", {"rise": rise, "gap": g, "dx": dx, "max_rise": P.max_rise,
                                 "t": P.flight_time_jump(rise)})
        return None
    d = -rise
    dxf = P.dx_fall(d)
    if dxf is not None and g <= dxf:
        return ("fall", {"drop": d, "gap": g, "dx": dxf, "t": P.t_cross_down(P.traj(0.0, True), -d)})
    dxj = P.dx_jump(rise)
    if dxj is not None and g <= dxj:
        return ("jump_down", {"drop": d, "gap": g, "dx": dxj, "t": P.flight_time_jump(rise)})
    return None


def edge_time(kind, info):
    if kind in ("jump", "jump_down", "fall"):
        return info["t"] or 0.0
    return info["gap"] / 640.0 + 0.1


# ----------------------------------------------------------------- checks
def check_schema(L):
    secs = {s["id"]: s for s in L["sections"]}
    off_expect = 0
    for s in L["sections"]:
        if s["offset_x"] != off_expect:
            err(f"section {s['id']}: offset_x {s['offset_x']} != expected {off_expect} (sections must be contiguous)")
        off_expect = s["offset_x"] + s["w"]
    if L["world"]["w"] != off_expect:
        err(f"world.w {L['world']['w']} != sum of section widths {off_expect}")
    if L["camera"]["x_range"][1] != L["world"]["w"] - L["viewport"]["w"]:
        err("camera.x_range[1] must equal world.w - viewport.w")
    bx = L["world"]["bounds_x"]
    if not (0 <= bx[0] < bx[1] <= L["world"]["w"]):
        err("world.bounds_x outside world")

    def in_sec(kind, ident, x0, x1, sid, y=None):
        if sid not in secs:
            err(f"{kind} {ident}: unknown section '{sid}'")
            return
        s = secs[sid]
        lo, hi = s["offset_x"], s["offset_x"] + s["w"]
        if x0 < lo or x1 > hi:
            err(f"{kind} {ident}: x [{x0},{x1}] outside section {sid} [{lo},{hi}]")
        if y is not None and not (0 <= y <= L["world"]["h"]):
            err(f"{kind} {ident}: y {y} outside world height")

    for s in L["surfaces"]:
        in_sec("surface", s["id"], s["x0"], s["x1"], s["section"], s["y"])
        if s["x1"] <= s["x0"]:
            err(f"surface {s['id']}: x1 <= x0")
    ids = [s["id"] for s in L["surfaces"]]
    for i in set(ids):
        if ids.count(i) > 1:
            err(f"duplicate surface id {i}")
    for r in L["relics"]:
        in_sec("relic", r["id"], r["center"][0] - r["box"]["half_w"], r["center"][0] + r["box"]["half_w"], r["section"], r["center"][1])
    for e in L["enemies"]:
        if e["kind"] == "crawler":
            pa, pb = e["patrol"]
            in_sec("enemy", e["id"], pa, pb, e["section"], e["spawn"][1])
        else:
            pa, pb = e["patrol_x"]
            in_sec("enemy", e["id"], pa, pb, e["section"], e["center"][1])
    for d in L["doors"]:
        rx0, ry0, rx1, ry1 = d["rect"]
        in_sec("door", d["id"], rx0, rx1, d["section"], ry0)
        if "barrier" in d:
            b = d["barrier"]
            in_sec("barrier", d["id"], b["x0"], b["x1"], d["section"])
    for c in L["checkpoints"]:
        in_sec("checkpoint", c["id"], c["x"], c["x"], c["section"], c["y"])
    # solids (RZ-P3): side faces block the player. Each must have a matching top surface (same x span, y = y0).
    for b in L.get("solids", []):
        in_sec("solid", b["id"], b["x0"], b["x1"], b["section"], b["y0"])
        tops = [s for s in L["surfaces"] if s["id"] == b["id"]]
        if not tops or tops[0]["y"] != b["y0"] or (tops[0]["x0"], tops[0]["x1"]) != (b["x0"], b["x1"]):
            err(f"solid {b['id']}: needs a surface {b['id']} with y {b['y0']} and x {b['x0']}..{b['x1']}")
        if b["y1"] <= b["y0"]:
            err(f"solid {b['id']}: y1 <= y0")
    sx, sy = L["player"]["spawn"]
    in_sec("player.spawn", "spawn", sx, sx, "s1", sy)
    total_relics = len(L["relics"])
    if L.get("relic_total") != total_relics:
        err(f"relic_total {L.get('relic_total')} != relics listed {total_relics}")
    INFO.append(f"schema: {len(L['sections'])} sections, {len(L['surfaces'])} surfaces, {total_relics} relics, "
                f"{len(L['enemies'])} enemies, {len(L['doors'])} doors, {len(L['checkpoints'])} checkpoints")


def check_terrain_sync(L, classic):
    by = {s["id"]: s for s in L["surfaces"]}
    secs = {s["id"]: s for s in L["sections"]}
    # section 1 vs the classic level (the same ground, drawn by the original single-screen level)
    p4 = {"s1_ground": "ground_floor", "s1_p1": "platform_1", "s1_p2": "platform_2", "s1_p3": "platform_3"}
    p4s = {s["id"]: s for s in classic["surfaces"]}
    for wid, pid in p4.items():
        w, p = by[wid], p4s[pid]
        if (w["x0"], w["x1"], w["y"]) != (p["x0"], p["x1"], p["y"]):
            err(f"sync s1: {wid} {(w['x0'], w['x1'], w['y'])} != classic {pid} {(p['x0'], p['x1'], p['y'])}")
    report = []
    for sid, path in TERRAIN.items():
        t = load(path)
        off = secs[sid]["offset_x"]
        for ts in t["walkable_surfaces"]:
            tid = ts["id"]
            wid = f"{sid}_{tid}"
            if wid not in by:
                err(f"terrain {sid}:{tid} has no world surface {wid}")
                continue
            w = by[wid]
            tol = ts.get("uncertainty_px", 4.0) + 1.0
            d = (round(w["x0"] - (ts["x0"] + off)), round(w["x1"] - (ts["x1"] + off)), round(w["y"] - ts["y_top"]))
            ok = all(abs(v) <= tol for v in d)
            report.append((wid, d, tol, ok))
            if not ok:
                warn(f"DRIFT {wid}: world-vs-terrain dx0={d[0]} dx1={d[1]} dy={d[2]} (tol {tol}px). Update the world JSON.")
            # section 3 derived / visual-estimate entries are reported at info level only
        for pit in t.get("pits", []):
            # the gap between the two ground pieces must match the pit
            if sid == "s2":
                g1, g2 = by["s2_G1"], by["s2_G2"]
                pa, pb = pit["x0"] + off, pit["x1"] + off
                if abs(g1["x1"] - pa) > 2 or abs(g2["x0"] - pb) > 2:
                    warn(f"DRIFT pit: ground edges {g1['x1']}/{g2['x0']} vs pit {pa}..{pb}")
                else:
                    INFO.append(f"pit s2 world x {pa}..{pb} (gap between s2_G1 and s2_G2 matches)")
    # section 3 door: terrain.json door x-extent and threshold (= DA top) vs the world exit rect
    t3 = load(TERRAIN["s3"])
    if "door" in t3:
        dr = t3["door"]
        ex = [d for d in L["doors"] if d["role"] == "exit"]
        if ex:
            rx0, ry0, rx1, ry1 = ex[0]["rect"]
            off = secs["s3"]["offset_x"]
            if abs(rx0 - (dr["x0"] + off)) > 4 or abs(rx1 - (dr["x1"] + off)) > 4:
                warn(f"DRIFT door x {rx0}..{rx1} vs terrain {dr['x0'] + off}..{dr['x1'] + off}")
            if abs(ry1 - (dr["threshold_y"] + 0)) > 2:
                warn(f"DRIFT door threshold {ry1} vs terrain threshold_y {dr['threshold_y']}")
            INFO.append(f"door s3 sync: x {rx0}..{rx1} vs terrain {dr['x0'] + off}..{dr['x1'] + off}; "
                        f"threshold {ry1} vs {dr['threshold_y']}")
    lines = [f"  {w:<18} dx0,dx1,dy={d} tol=±{tol:.0f} {'ok' if ok else 'DRIFT'}" for w, d, tol, ok in report]
    INFO.append("terrain sync (world - (terrain + offset)):\n" + "\n".join(lines))


def solid_blocks(L, a, b, e):
    """Solids that cut edge a->b. The body sweeps the x-range it can reach from a's near edge (its jump/fall
    reach); if that sweep crosses a solid's side and the heights of the edge overlap the solid's height, the
    edge is closed. Edges to or from a solid's own top are never closed (you stand on it)."""
    hit = []
    reach = max(e[1].get("dx") or 0.0, e[1].get("gap") or 0.0)
    for B in L.get("solids", []):
        if a["id"] == B["id"] or b["id"] == B["id"]:
            continue
        going_right = (b["x0"] + b["x1"]) > (a["x0"] + a["x1"])
        if going_right and a["x1"] <= B["x0"] + 1:      # block lies ahead to the right of a
            lo, hi = a["x1"], a["x1"] + reach
        elif not going_right and a["x0"] >= B["x1"] - 1:  # block lies ahead to the left of a
            lo, hi = a["x0"] - reach, a["x0"]
        else:
            continue
        if hi <= B["x0"] or lo >= B["x1"]:
            continue
        ylo, yhi = min(a["y"], b["y"]), max(a["y"], b["y"])
        if ylo < B["y1"] and yhi > B["y0"]:
            hit.append(B["id"])
    return hit


def check_reachability(L, P):
    by = {s["id"]: s for s in L["surfaces"]}
    adj = {s: [] for s in by}
    blocked = []
    for a in by:
        for b in by:
            if a == b:
                continue
            e = edge(P, by[a], by[b])
            if e:
                hit = solid_blocks(L, by[a], by[b], e)
                if hit:
                    blocked.append(f"{a}->{b} ({e[0]}) blocked by {','.join(hit)}")
                    continue
                adj[a].append((b, e))
    for line in blocked:
        INFO.append(f"solid block: {line}")
    start = "s1_ground"
    seen = {start}
    q = [start]
    while q:
        cur = q.pop(0)
        for nb, _ in adj[cur]:
            if nb not in seen:
                seen.add(nb)
                q.append(nb)
    unreach = sorted(set(by) - seen)
    if unreach:
        warn(f"unreachable surfaces from spawn: {unreach}")
    return by, adj, seen


def check_critical_path(L, P, by, adj):
    path = L["critical_path"]
    lines = []
    relic_hosts = [r["host"] for r in L["relics"]]
    gate_doors = [d for d in L["doors"] if d["role"] == "gate"]
    exit_doors = [d for d in L["doors"] if d["role"] == "exit"]
    collected_hosts = set()
    if path[0] != L["player"] and not path:
        err("empty critical path")
    if path[0] != "s1_ground":
        err("critical path must start at the spawn surface s1_ground")
    min_margin = (9.0, "")
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        collected_hosts.add(a)
        e = None
        for nb, ee in adj.get(a, []):
            if nb == b:
                e = ee
                break
        if e is None:
            err(f"critical path: no reachable edge {a} -> {b} (check jump/fall limits)")
            lines.append(f"  {a:>14} -> {b:<14} NO EDGE")
            continue
        kind, info = e
        A, B = by[a], by[b]
        margins = []
        if kind == "jump":
            margins = [info["rise"] / info["max_rise"], info["gap"] / info["dx"] if info["dx"] else 1.0]
            detail = f"rise {info['rise']:.0f}/{info['max_rise']:.0f}px, gap {info['gap']:.0f}/{info['dx']:.0f}px (t_air {info['t']:.2f}s)"
        elif kind == "jump_down":
            margins = [info["gap"] / info["dx"] if info["dx"] else 1.0]
            detail = f"drop {info['drop']:.0f}px, gap {info['gap']:.0f}/{info['dx']:.0f}px (t_air {info['t']:.2f}s)"
        elif kind == "fall":
            margins = [info["gap"] / info["dx"] if info["dx"] else 1.0]
            detail = f"drop {info['drop']:.0f}px, gap {info['gap']:.0f}/{info['dx']:.0f}px"
        elif kind == "step":
            margins = [info["rise"] / P.step_up]
            detail = f"step rise {info['rise']:.0f}px (<= step_up_px {P.step_up}); needs engine step-up rule"
        else:
            margins = [info["gap"] / (2 * P.hw)]
            detail = f"walk, gap {info['gap']:.0f}px (< {2 * P.hw:.0f})"
        m = max(margins)
        if m > 1.0:
            err(f"critical edge {a}->{b} over limit ({m:.2f})")
        elif m > 0.9:
            warn(f"tight critical edge {a}->{b}: {m:.2f} of limit ({kind})")
        min_margin = min(min_margin, (1 - m, f"{a}->{b}"))
        lines.append(f"  {a:>14} -> {b:<14} {kind:<9} {detail}  [use {m * 100:.0f}% of limit]")
        # gate barriers crossed by this step must be open (enough relics collected before)
        for d in gate_doors:
            bx = d["barrier"]["x0"]
            if A["x0"] < bx <= B["x0"] + 1e-6 or (A["x1"] < bx <= B["x1"]):
                have = sum(1 for h in relic_hosts if h in collected_hosts)
                if have < d["requires"]:
                    err(f"gate {d['id']} crossed at {a}->{b} with {have}/{d['requires']} relics")
                else:
                    lines.append(f"      gate {d['id']} crossed with {have}/{d['requires']} relics: open")
    last = path[-1]
    for d in exit_doors:
        rx0, ry0, rx1, ry1 = d["rect"]
        dais = by.get(last)
        if dais is None or not (dais["x0"] <= rx0 and rx1 <= dais["x1"] and abs(ry1 - dais["y"]) <= 1):
            err(f"exit door {d['id']} rect bottom {ry1} must sit on the final surface {last}")
        total = sum(1 for h in relic_hosts if h in set(path))
        if total < d["requires"]:
            err(f"exit {d['id']} requires {d['requires']} but only {total} relic hosts are on the critical path")
        else:
            lines.append(f"  exit {d['id']} needs {d['requires']}; path collects {total} of {len(relic_hosts)} relics")
    INFO.append("critical path (spawn -> exit):\n" + "\n".join(lines))
    INFO.append(f"tightest critical edge uses {100 * (1 - min_margin[0]):.0f}% of its limit ({min_margin[1]})")
    return path


def check_relics(L, P, by, seen):
    rep = []
    for r in L["relics"]:
        cx, cy = r["center"]
        hw, hh = r["box"]["half_w"], r["box"]["half_h"]
        host = by.get(r.get("host", ""))
        if host is None:
            err(f"relic {r['id']}: unknown host {r.get('host')}")
            continue
        if r["host"] not in seen:
            err(f"relic {r['id']}: host {r['host']} unreachable")
        # standing collection: player box [foot-290, foot] at foot == host.y overlaps relic box
        pbh = L["player"]["box"]["h"]
        pb_half = L["player"]["box"]["half_w"]
        over_x = (host["x0"] - 35) - pb_half - hw <= cx <= (host["x1"] + 35) + pb_half + hw
        over_y = (cy + hh > host["y"] - pbh) and (cy - hh < host["y"])
        above = cy < host["y"]
        rise_needed = host["y"] - cy
        ok = over_x and over_y and above and rise_needed <= P.max_rise
        if not ok:
            err(f"relic {r['id']} not collectible from host {r['host']} (over_x={over_x} over_y={over_y} above={above} rise={rise_needed:.0f})")
        rep.append(f"  {r['id']:<18} host {r['host']:<12} centre ({cx},{cy}) height above host {rise_needed:.0f}px {'ok' if ok else 'FAIL'}")
    INFO.append("relics:\n" + "\n".join(rep))


def check_enemies(L, by):
    rep = []
    for e in L["enemies"]:
        if e["kind"] == "crawler":
            sy = e["spawn"][1]
            pa, pb = e["patrol"]
            hosts = [s for s in by.values() if s["y"] == sy and s["x0"] <= pa and pb <= s["x1"]]
            if not hosts:
                err(f"crawler {e['id']}: patrol [{pa},{pb}] not inside one ground surface at y={sy}")
            else:
                rep.append(f"  {e['id']:<22} crawler patrol [{pa},{pb}] on {hosts[0]['id']}: ok")
        else:
            cy = e["cruise_y"]
            bottom = cy + e.get("bob_px", 0) + e["box"]["half_h"]
            pa, pb = e["patrol_x"]
            clash = [s["id"] for s in by.values() if s["x1"] >= pa - e["box"]["half_w"] and s["x0"] <= pb + e["box"]["half_w"] and s["y"] < bottom]
            if clash:
                err(f"drone {e['id']}: body bottom {bottom:.0f} is below surface tops {clash}")
            top_cam = L["camera"]["y_range"][0] + 0  # camera top when grounded (y_range[1]) = 360
            cam_top = L["camera"]["y_range"][1]
            vis = "visible at default camera" if cy + e.get("bob_px", 0) - e["box"]["half_h"] >= cam_top else "above the grounded view (D1 warning badge covers it)"
            rep.append(f"  {e['id']:<22} drone patrol [{pa},{pb}] cruise {cy} bottom {bottom:.0f}: {vis}")
    INFO.append("enemies:\n" + "\n".join(rep))


def check_blind_landings(L, P, by, path, adj):
    """Warn when a crawler's patrol comes within its detection radius of a checkpoint or of a
    critical-path drop landing (first 200 px of the landed surface), on the same floor and section.
    Drones are only flagged when they are off-view at the default grounded camera (they are
    visible telegraphs otherwise)."""
    zones = []  # (name, x_lo, x_hi, y, section)
    for c in L["checkpoints"]:
        zones.append((f"checkpoint {c['id']}", c["x"], c["x"], c["y"], c["section"]))
    for a, b in zip(path, path[1:]):
        e = edge(P, by[a], by[b])
        if e and e[0] in ("fall", "jump_down"):
            B = by[b]
            zones.append((f"landing on {b}", B["x0"], min(B["x1"], B["x0"] + 200), B["y"], B["section"]))
    cam_top = L["camera"]["y_range"][1]
    for e in L["enemies"]:
        if e["kind"] == "crawler":
            lo, hi, det, fy = e["patrol"][0], e["patrol"][1], e["detect_px"], e["spawn"][1]
        else:
            lo, hi, det = e["patrol_x"][0], e["patrol_x"][1], e["detect_px"]
            fy = None
            if e["cruise_y"] + e.get("bob_px", 0) - e["box"]["half_h"] >= cam_top:
                continue  # visible telegraph: not a blind ambush
        for name, zlo, zhi, zy, zsec in zones:
            if e["section"] != zsec:
                continue
            if fy is not None and abs(zy - fy) > 1:
                continue  # crawlers only care about their own floor
            d = max(0, max(lo - zhi, zlo - hi))
            if d < det:
                warn(f"blind landing risk: {e['id']} patrol [{lo},{hi}] is {d:.0f}px from {name} (detect {det}px)")


def route_time(P, L, path, adj, by):
    total, parts = 0.0, []
    for a, b in zip(path, path[1:]):
        e = edge(P, by[a], by[b])
        if not e:
            continue
        t = edge_time(*e)
        total += t
    span = sum(by[s]["x1"] - by[s]["x0"] for s in path)
    total += 0.5 * span / 640.0  # rough: walk ~half of each surface span between landing and takeoff
    return total


def main(args=None):
    """Return 0 when the level passes, 1 otherwise. args: argparse namespace with level, classic, quiet."""
    L = load(args.level)
    classic = load(args.classic)
    args.quiet = getattr(args, "quiet", False)
    T = L["tuning"]
    P = Phys(T, T["support_frac"], L["player"]["box"]["half_w"])
    check_schema(L)
    check_terrain_sync(L, classic)
    by, adj, seen = check_reachability(L, P)
    path = check_critical_path(L, P, by, adj)
    check_relics(L, P, by, seen)
    check_enemies(L, by)
    check_blind_landings(L, P, by, path, adj)

    INFO.insert(0, f"physics (sim.js mirror, DT=1/60): max jump rise {P.max_rise:.0f}px (full hold), "
                   f"tap rise {P.tap_rise:.0f}px, run {P.run:.0f} px/s, air time to same height "
                   f"{P.flight_time_jump(0):.2f}s -> max same-level reach {P.dx_jump(0):.0f}px; "
                   f"support half-width {P.hw:.0f}px; step_up {P.step_up}px")
    seam_lines = []
    for a, b in [("s1_ground", "s2_G1"), ("s2_G2", "s3_BLK"), ("s3_BLK", "s3_GL")]:
        e = edge(P, by[a], by[b])
        seam_lines.append(f"  {a} -> {b}: {e[0] if e else 'NO EDGE'} {e[1] if e else ''}")
        if e is None:
            err(f"seam {a}->{b} has no walk/step/fall/jump edge")
        elif e[0] == "step" and e[1]["rise"] > P.step_up:
            err(f"seam {a}->{b} needs a step taller than step_up_px")
        elif e[0] == "jump" and e[1]["rise"] > P.max_rise:
            err(f"seam {a}->{b} jump rise {e[1]['rise']:.0f} > max {P.max_rise:.0f}")
    if any(nb == "s3_GL" for nb, _ in adj.get("s2_G2", [])):
        err("s2_G2 -> s3_GL is open: the stone block must close the G2 drop")
    else:
        seam_lines.append("  s2_G2 -> s3_GL: closed by solid s3_BLK (no edge; the block top is the only way down)")
    INFO.append("seams (walk-through between sections, not the critical path):\n" + "\n".join(seam_lines))
    est = route_time(P, L, path, adj, by)
    INFO.append(f"scripted-route time (lower bound, ~near-optimal, no fights): {est:.1f} s")
    if not args.quiet:
        for s in INFO:
            print(s)
            print()
    for w in WARNS:
        print("WARN ", w)
    for e in ERRORS:
        print("ERROR", e)
    print(f"\nSUMMARY: {len(ERRORS)} error(s), {len(WARNS)} warning(s)")
    return 1 if ERRORS else 0


def register(sub):
    import argparse
    p = sub.add_parser("validate", help="check the world level: schema, terrain sync, reachability, enemies",
                       description=__doc__.strip().splitlines()[0])
    p.add_argument("--level", default=DEFAULT_LEVEL, help="world level JSON (default: game/levels/...world...)")
    p.add_argument("--classic", default=CLASSIC_LEVEL, help="classic level JSON, for the section-1 sync check")
    p.add_argument("--quiet", action="store_true", help="print only warnings, errors and the summary")
    p.set_defaults(func=run)


def run(args):
    if not os.path.isfile(args.level):
        raise ToolError(f"no such level: {args.level}")
    return main(args)
