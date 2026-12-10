"""Smoke tests for python -m tools. Run from the repo root:

    python3 -m unittest discover tools/tests

Offline subcommands run on examples/relic-zero and are compared with the shipped outputs. generate and decompose
are tested against a local fake HTTP server (no network, no real endpoint).
"""
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, REPO)

from PIL import Image  # noqa: E402

EX = os.path.join(REPO, "examples", "relic-zero")
ASSETS = os.path.join(REPO, "assets")


def run_tool(*args, env=None):
    e = dict(os.environ)
    e.pop("MING_API_KEY", None)
    e.update(env or {})
    p = subprocess.run([sys.executable, "-m", "tools", *args], cwd=REPO, env=e, capture_output=True, text=True)
    return p.returncode, p.stdout, p.stderr


def sha(path):
    import hashlib
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def same_pixels(a, b):
    """PNG byte streams can differ (encoder, metadata) while the pixels are identical; compare pixels."""
    from PIL import ImageChops
    A, B = Image.open(a).convert("RGBA"), Image.open(b).convert("RGBA")
    return A.size == B.size and ImageChops.difference(A, B).getbbox() is None


def png_bytes(size=(8, 6), colour=(200, 30, 30, 255)):
    b = io.BytesIO()
    Image.new("RGBA", size, colour).save(b, format="PNG")
    return b.getvalue()


class FakeBridge(BaseHTTPRequestHandler):
    """Answers /v1/health, /v1/images/generations and /v1/chat/completions like the bridges do."""
    calls = []

    def log_message(self, format, *args):
        pass

    def _send(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        FakeBridge.calls.append(("GET", self.path, self.headers.get("Authorization")))
        if self.path == "/v1/health":
            return self._send({"ok": True, "role": "layer"})
        self._send({"error": "not found"}, 404)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(n) or b"{}")
        FakeBridge.calls.append(("POST", self.path, self.headers.get("Authorization"), body))
        if self.headers.get("Authorization") != "Bearer test-key":
            return self._send({"error": "unauthorised"}, 401)
        if self.path == "/v1/images/generations":
            b64 = base64.b64encode(png_bytes((16, 9))).decode()
            return self._send({"data": [{"b64_json": b64}], "ming_bridge": {"ms": 5}})
        if self.path == "/v1/chat/completions":
            n_layers = body["extra_body"]["num_layers"]
            imgs = [{"type": "image_url",
                     "image_url": {"url": "data:image/png;base64," +
                           base64.b64encode(png_bytes((12, 8), (10 * k, 20, 200, 255))).decode()}}
                    for k in range(n_layers + 1)]
            return self._send({"choices": [{"message": {"content": imgs}}], "ming_bridge": {"ms": 7,
                                                                                            "working_size": 1024}})
        self._send({"error": "not found"}, 404)


class ServerCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), FakeBridge)
        cls.base = "http://127.0.0.1:%d" % cls.srv.server_address[1]
        cls.t = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.t.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()


class OfflineTools(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="ig-tools-test-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_help_lists_every_command(self):
        rc, out, _ = run_tool("--help")
        self.assertEqual(rc, 0)
        for c in ("generate", "decompose", "clean", "terrain", "rig", "atlas", "seams", "validate", "package"):
            self.assertIn(c, out)

    def test_each_subcommand_has_help(self):
        for c in ("generate", "decompose", "clean", "terrain", "rig", "atlas", "seams", "validate", "package"):
            rc, out, err = run_tool(c, "--help")
            self.assertEqual(rc, 0, (c, err))

    def test_validate_world_level_passes(self):
        rc, out, err = run_tool("validate", "--quiet")
        self.assertEqual(rc, 0, out + err)
        self.assertIn("0 error(s)", out)

    def test_rig_split_matches_shipped_parts(self):
        out = os.path.join(self.tmp, "rig")
        rc, out_s, err = run_tool("rig", "--rig-dir", os.path.join(ASSETS, "scene1", "rig"), "--out", out)
        self.assertEqual(rc, 0, err)
        for part in ("pelvis", "leg_back", "leg_front"):
            self.assertTrue(same_pixels(os.path.join(out, part + ".png"),
                                        os.path.join(ASSETS, "scene1", "rig", part + ".png")), part)

    def test_rig_refuses_in_place(self):
        rc, _, err = run_tool("rig", "--rig-dir", os.path.join(ASSETS, "scene1", "rig"),
                              "--out", os.path.join(ASSETS, "scene1", "rig"))
        self.assertEqual(rc, 1)
        self.assertIn("different folder", err)

    def test_seams_match_shipped(self):
        out = os.path.join(self.tmp, "seams")
        rc, _, err = run_tool("seams", "--tree", os.path.join(ASSETS, "scene3", "03_foreground_tree.png"),
                              "--out", out)
        self.assertEqual(rc, 0, err)
        for n in (1, 2):
            self.assertTrue(same_pixels(os.path.join(out, f"seam{n}_occluder.png"),
                                        os.path.join(ASSETS, "seams", f"seam{n}_occluder.png")), n)

    def test_atlas_pack_matches_shipped_atlas(self):
        out = os.path.join(self.tmp, "atlas")
        rc, _, err = run_tool("atlas", "pack", "--config", os.path.join(EX, "hero", "config.json"),
                              "--frames", os.path.join(EX, "hero", "frames"), "--out", out)
        self.assertEqual(rc, 0, err)
        self.assertTrue(same_pixels(os.path.join(out, "atlas.png"), os.path.join(ASSETS, "player", "atlas.png")))
        with open(os.path.join(out, "atlas.json")) as f:
            a = json.load(f)
        with open(os.path.join(ASSETS, "player", "atlas.json")) as f:
            b = json.load(f)
        self.assertEqual(a["frames"], b["frames"])
        self.assertEqual(a["animations"], b["animations"])

    def test_atlas_slice_matches_shipped_frames(self):
        # the canvas and baseline are shared by every animation, so the whole config is sliced (about 30 s)
        out = os.path.join(self.tmp, "slice")
        rc, _, err = run_tool("atlas", "slice", "--config", os.path.join(EX, "hero", "config.json"), "--out", out)
        self.assertEqual(rc, 0, err)
        frames = sorted(f for f in os.listdir(os.path.join(EX, "hero", "frames")) if f.endswith(".png"))
        self.assertEqual(len(frames), 26)
        got = sorted(f for f in os.listdir(os.path.join(out, "frames")) if f.endswith(".png"))
        self.assertEqual(got, frames)
        for f in frames:
            self.assertTrue(same_pixels(os.path.join(out, "frames", f), os.path.join(EX, "hero", "frames", f)), f)

    def test_clean_dry_run_then_apply_on_copy(self):
        src = os.path.join(EX, "scene1", "raw", "layers")
        work = os.path.join(self.tmp, "clean")
        shutil.copytree(src, work)
        rc, out, err = run_tool("clean", "--dir", work, "--json", os.path.join(self.tmp, "r.json"))
        self.assertEqual(rc, 0, err)
        self.assertIn("DRY_RUN", out)
        with open(os.path.join(self.tmp, "r.json")) as f:
            rep = json.load(f)
        self.assertEqual(rep["mode"], "dry_run")
        self.assertEqual(len(rep["files"]), 5)
        rc, out, err = run_tool("clean", "--dir", work, "--apply", "--trim", "--out", os.path.join(self.tmp, "trim"))
        self.assertEqual(rc, 0, err)
        trimmed = os.listdir(os.path.join(self.tmp, "trim"))
        self.assertTrue(trimmed)

    def test_clean_refuses_missing_dir(self):
        rc, _, err = run_tool("clean", "--dir", os.path.join(self.tmp, "nope"))
        self.assertEqual(rc, 1)
        self.assertIn("not a directory", err)

    def test_terrain_runs_on_section2(self):
        sec = os.path.join(EX, "sections", "section2")
        out = os.path.join(self.tmp, "terrain")
        rc, out_s, err = run_tool("terrain", "--section-dir", sec, "--spec", os.path.join(sec, "spec.json"),
                                  "--out", out)
        self.assertEqual(rc, 0, err)
        with open(os.path.join(out, "terrain.json")) as f:
            t = json.load(f)
        with open(os.path.join(sec, "terrain.json")) as f:
            shipped = json.load(f)
        ids = [s["id"] for s in t["walkable_surfaces"] if "x0" in s]
        self.assertTrue(set(ids) >= {"G1", "G2", "P1"}, ids)
        for ours in t["walkable_surfaces"]:
            if "x0" not in ours:
                continue
            ref = next(s for s in shipped["walkable_surfaces"] if s["id"] == ours["id"])
            self.assertLessEqual(abs(ours["y_top"] - ref["y_top"]), 4, ours["id"])

    def test_package_game_and_smoke(self):
        """Builds the release dist, zips it into a temp folder, and smoke-tests the zip (no network)."""
        build = subprocess.run([sys.executable, os.path.join(REPO, "game", "build.py"), "--only", "dist"],
                               cwd=REPO, capture_output=True, text=True)
        self.assertEqual(build.returncode, 0, build.stderr)
        out_dir = os.path.join(self.tmp, "pkg")
        rc, out, err = run_tool("package", "game", "--dist", os.path.join(REPO, "game", "dist"), "--out", out_dir)
        self.assertEqual(rc, 0, err + out)
        zips = [f for f in os.listdir(out_dir) if f.endswith(".zip")]
        self.assertEqual(zips, ["image-to-game-playable.zip"])
        rc, out, err = run_tool("package", "smoke", "--zip", os.path.join(out_dir, zips[0]))
        self.assertEqual(rc, 0, err + out)
        self.assertIn('"ok": true', out)


class ServedTools(ServerCase):
    def setUp(self):
        FakeBridge.calls.clear()
        self.tmp = tempfile.mkdtemp(prefix="ig-tools-net-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_generate_writes_clean_png_and_meta(self):
        out = os.path.join(self.tmp, "g.png")
        meta = os.path.join(self.tmp, "meta.jsonl")
        rc, stdout, err = run_tool("generate", "--prompt", "a red square", "--out", out, "--size", "16x9",
                                   "--url", self.base, "--meta", meta,
                                   env={"MING_API_KEY": "test-key"})
        self.assertEqual(rc, 0, err)
        im = Image.open(out)
        self.assertEqual(im.size, (16, 9))
        with open(meta) as f:
            rec = json.loads(f.read().splitlines()[0])
        self.assertEqual(rec["size"], [16, 9])
        body = [c for c in FakeBridge.calls if c[0] == "POST"][0][3]
        self.assertEqual(body["size"], "16x9")

    def test_generate_rejects_oversize_before_network(self):
        rc, _, err = run_tool("generate", "--prompt", "x", "--out", os.path.join(self.tmp, "x.png"),
                              "--size", "4096x1024", "--url", self.base, env={"MING_API_KEY": "test-key"})
        self.assertEqual(rc, 1)
        self.assertIn("2048", err)
        self.assertEqual(FakeBridge.calls, [])

    def test_generate_needs_key_from_env(self):
        rc, _, err = run_tool("generate", "--prompt", "x", "--out", os.path.join(self.tmp, "x.png"),
                              "--url", self.base)
        self.assertEqual(rc, 1)
        self.assertIn("MING_API_KEY", err)

    def test_generate_wrong_key_fails_cleanly(self):
        rc, out, err = run_tool("generate", "--prompt", "x", "--out", os.path.join(self.tmp, "x.png"),
                                "--url", self.base, env={"MING_API_KEY": "wrong"})
        self.assertEqual(rc, 1)
        self.assertNotIn("wrong", out + err, "the key must never be echoed")

    def test_decompose_writes_composite_layers_and_manifest(self):
        src = os.path.join(self.tmp, "src.png")
        Image.new("RGB", (32, 24), (90, 90, 90)).save(src)
        out = os.path.join(self.tmp, "layers")
        rc, stdout, err = run_tool("decompose", "--image", src, "--out", out, "--layers", "3",
                                   "--url", self.base, env={"MING_API_KEY": "test-key"})
        self.assertEqual(rc, 0, err)
        names = sorted(os.listdir(out))
        self.assertEqual(names, ["composite.png", "layer_01.png", "layer_02.png", "layer_03.png", "manifest.json"])
        with open(os.path.join(out, "manifest.json")) as f:
            man = json.load(f)
        self.assertEqual(len(man["outputs"]), 4)
        self.assertNotIn(self.base, json.dumps(man), "the endpoint must not be recorded")


if __name__ == "__main__":
    unittest.main()
