"""package: release zips (game / source), SHA256SUMS, and a smoke test of a packaged zip.

Run through the CLI:  python -m tools package game --dist game/dist --out dist-release
                      python -m tools package source --root . --include LIST --out dist-release/src.zip
                      python -m tools package checksums --files a.zip b.zip --out SHA256SUMS
                      python -m tools package smoke --zip dist-release/image-to-game-playable.zip
Exit status: 0 ok; 1 refused (secret or private-path finding, no zip written); 2 usage error.
"""
from __future__ import annotations

import argparse
import fnmatch
import glob
import hashlib
import html.parser
import json
import os
import posixpath
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

SCRIPT = Path(__file__).resolve()
PROJECT = SCRIPT.parents[1]  # repo root (this file lives in tools/)
DEFAULT_RELEASE_DIR = PROJECT / "game" / "release"  # README-game.md and NOTICES.md for the playable zip

FIXED_DATE = (1980, 1, 1, 0, 0, 0)
GAME_TOP = "image-to-game/"
SOURCE_TOP = "image-to-game-source/"
GAME_ZIP_NAME = "image-to-game-playable.zip"
# Top-level files from game/release/ copied into the playable zip.
RELEASE_FILES = {"README.md": "README-game.md", "NOTICES.md": "NOTICES.md"}
# LICENSE (code, MIT) and ASSETS-LICENSE.md (artwork) live in the repo root and are copied into BOTH zips.
ROOT_LICENSE_FILES = ("LICENSE", "ASSETS-LICENSE.md")

EXCLUDE_DIRS = {"__pycache__", "node_modules", "dist-test", ".git"}
EXCLUDE_FILE_GLOBS = ["*.pyc"]
DENY_NAME_GLOBS = [".env", ".env.*", "*.key", "*.pem", "id_*"]
URL_SUFFIXES = (".html", ".htm", ".js", ".mjs", ".css")
URL_RE = re.compile(r"""https?://[^\s"'`<>()\[\]{}\\]+""", re.IGNORECASE)

# Trigger strings are split with implicit concatenation so this file does not
# match its own scanner if it is ever packaged.
SECRET_RULES = [
    ("OpenSSH private key header", re.compile(r"BEGIN " r"OPENSSH")),
    ("PEM private key header", re.compile(r"BEGIN (?:RSA |EC |DSA |ENCRYPTED )?" r"PRIVATE KEY")),
    ("Hugging Face token prefix", re.compile(r"h" r"f_")),
    ("GitHub token prefix", re.compile(r"gh" r"p_")),
    ("sk- style API key token", re.compile(r"(?<![A-Za-z0-9])" r"sk-[A-Za-z0-9]")),
    ("absolute home path", re.compile(r"/" r"root/")),
    ("absolute home path", re.compile(r"/" r"home/")),
]
WARN_RULES = [
    ("test adapter string in release build", re.compile(r"__RELIC_ZERO_" r"TEST__")),
]

IMPORT_FROM_RE = re.compile(r"""\b(?:import|export)\b[^;'"`]*?\bfrom\s*(['"])([^'"\n]+)\1""")
IMPORT_SIDE_RE = re.compile(r"""\bimport\s*(['"])([^'"\n]+)\1""")
NEWURL_RE = re.compile(r"""\bnew\s+URL\s*\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url\s*\)""")
FETCH_LIT_RE = re.compile(r"""\bfetch\s*\(\s*(['"`])([^'"`\n]*)\1""")
DYN_IMPORT_LIT_RE = re.compile(r"""\bimport\s*\(\s*(['"`])([^'"`\n]*)\1\s*\)""")
ASSET_STR_RE = re.compile(r"""(['"`])([^'"`\s]+\.(?:png|json|css|js))\1""")
ASSET_EXT_RE = re.compile(r"\.(?:png|json|css|js)$", re.IGNORECASE)
CSS_URL_RE = re.compile(r"""url\(\s*(['"]?)([^'"()\s]+)\1\s*\)""")


class Refuse(Exception):
    """Packaging or check refused. Exit 1, nothing written."""


class UsageError(Exception):
    """Bad arguments or missing inputs. Exit 2."""


# ---------------------------------------------------------------- helpers

def redact(s: str) -> str:
    return s[:3] + "***" if len(s) > 3 else "***"


def rel_of(full, anchor) -> str:
    return PurePosixPath(os.path.relpath(str(full), str(anchor))).as_posix()


def excluded_rel(rel: str) -> bool:
    parts = PurePosixPath(rel).parts
    if any(p in EXCLUDE_DIRS for p in parts):
        return True
    return any(fnmatch.fnmatch(parts[-1], g) for g in EXCLUDE_FILE_GLOBS)


def name_denied(rel: str):
    base = PurePosixPath(rel).name.lower()
    for g in DENY_NAME_GLOBS:
        if fnmatch.fnmatch(base, g):
            return g
    return None


def walk_tree(start: Path, anchor: Path):
    """Regular files under start as sorted (rel-to-anchor posix path, abs Path).
    Symlinks are refused; excluded dirs and files are skipped."""
    found = []
    for dirpath, dirnames, filenames in os.walk(start, followlinks=False):
        keep = []
        for d in sorted(dirnames):
            full = os.path.join(dirpath, d)
            if os.path.islink(full):
                raise Refuse(f"symlink not allowed: {rel_of(full, anchor)}")
            if d not in EXCLUDE_DIRS:
                keep.append(d)
        dirnames[:] = keep
        for f in sorted(filenames):
            full = os.path.join(dirpath, f)
            if os.path.islink(full):
                raise Refuse(f"symlink not allowed: {rel_of(full, anchor)}")
            rel = rel_of(full, anchor)
            if excluded_rel(rel):
                continue
            found.append((rel, Path(full)))
    return sorted(found)


def is_binary(data: bytes) -> bool:
    return b"\x00" in data[:8192]


def scan_lines(rel: str, data: bytes, rules):
    out = []
    text = data.decode("utf-8", errors="replace")
    for n, line in enumerate(text.splitlines(), 1):
        for rule, rx in rules:
            m = rx.search(line)
            if m:
                out.append((rel, n, rule, redact(m.group(0))))
    return out


def url_allowed(url: str, allow) -> bool:
    for a in allow:
        if url == a or url.startswith(a if a.endswith("/") else a + "/"):
            return True
    return False


def scan_staged(staged: dict, allow, url_scan: bool):
    """staged: {rel: bytes}. Returns (findings, warnings, allowed_urls_seen)."""
    findings, warnings, allowed_seen = [], [], set()
    for rel in sorted(staged):
        data = staged[rel]
        pat = name_denied(rel)
        if pat:
            findings.append((rel, 0, "file name matches denylist", pat))
        if is_binary(data):
            continue
        findings += scan_lines(rel, data, SECRET_RULES)
        if url_scan:
            warnings += scan_lines(rel, data, WARN_RULES)
        if url_scan and rel.lower().endswith(URL_SUFFIXES):
            text = data.decode("utf-8", errors="replace")
            for n, line in enumerate(text.splitlines(), 1):
                for m in URL_RE.finditer(line):
                    url = m.group(0).rstrip(".,;:")
                    if url_allowed(url, allow):
                        allowed_seen.add(url)
                    else:
                        findings.append((rel, n, "http(s) URL not in --allow-url list", url))
    return findings, warnings, sorted(allowed_seen)


def print_findings(findings):
    for rel, line, rule, shown in findings:
        loc = f"{rel}:{line}" if line else rel
        print(f"REFUSE {loc}: {rule}: {shown}")


def write_zip(out: Path, entries):
    """entries: list of (arcname, bytes). Fixed timestamps, sorted, fixed attrs."""
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".partial")
    with zipfile.ZipFile(tmp, "w") as zf:
        for arc, data in sorted(entries):
            zi = zipfile.ZipInfo(arc, date_time=FIXED_DATE)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3
            zi.external_attr = (stat.S_IFREG | 0o644) << 16
            zf.writestr(zi, data, compresslevel=9)
    os.replace(tmp, out)


def write_atomic(out: Path, data: bytes):
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".partial")
    tmp.write_bytes(data)
    os.replace(tmp, out)


def report_zip(kind: str, out: Path, entries, extra: dict):
    data = out.read_bytes()
    largest = sorted(((len(d), arc) for arc, d in entries), reverse=True)[:5]
    summary = {
        "cmd": kind,
        "zip": str(out),
        "zip_bytes": len(data),
        "zip_sha256": hashlib.sha256(data).hexdigest(),
        "files": len(entries),
        "uncompressed_bytes": sum(len(d) for _, d in entries),
        "largest": [{"path": arc, "bytes": n} for n, arc in largest],
    }
    summary.update(extra)
    print(json.dumps(summary, indent=2))


def resolve_out(out: str, default_name: str) -> Path:
    p = Path(out).resolve()
    if p.suffix.lower() == ".zip":
        return p
    return p / default_name


# ---------------------------------------------------------------- game

def cmd_game(a) -> int:
    dist = Path(a.dist).resolve()
    if not dist.is_dir():
        raise UsageError(f"--dist is not a directory: {dist}")
    rdir = Path(a.release_dir).resolve()
    release_src = {k: rdir / v for k, v in RELEASE_FILES.items()}
    for k, p in release_src.items():
        if not p.is_file():
            raise UsageError(f"missing release file for {k}: {p}")
    out = resolve_out(a.out, GAME_ZIP_NAME)

    staged = {}
    for rel, p in walk_tree(dist, dist):
        if rel in release_src:
            raise Refuse(f"dist already contains {rel}, which collides with the release {rel}")
        staged[rel] = p.read_bytes()
    if "index.html" not in staged:
        raise Refuse("dist has no index.html at its top level")
    for k, p in release_src.items():
        staged[k] = p.read_bytes()
    # ship LICENSE and the assets note with the game.
    for name in ROOT_LICENSE_FILES:
        lp = PROJECT / name
        if not lp.is_file():
            raise UsageError(f"missing project-root license file {name}: {lp}")
        staged[name] = lp.read_bytes()

    allow = list(a.allow_url)
    findings, warnings, allowed = scan_staged(staged, allow, url_scan=True)
    for rel, line, rule, shown in warnings:
        print(f"WARN {rel}:{line}: {rule}")
    if findings:
        print_findings(findings)
        raise Refuse(f"packaging refused: {len(findings)} finding(s); no zip written")

    entries = [(GAME_TOP + rel, data) for rel, data in staged.items()]
    write_zip(out, entries)
    report_zip("game", out, entries, {
        "allowed_urls": allowed,
        "warnings": len(warnings),
        "allow_url_args": allow,
    })
    return 0


# ---------------------------------------------------------------- source

def cmd_source(a) -> int:
    root = Path(a.root).resolve()
    inc = Path(a.include)
    if not root.is_dir():
        raise UsageError(f"--root is not a directory: {root}")
    if not inc.is_file():
        raise UsageError(f"--include list not found: {inc}")
    patterns = []
    for raw in inc.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("/") or "\\" in line or ".." in PurePosixPath(line).parts:
            raise UsageError(f"include entries must be relative paths inside --root: {line!r}")
        patterns.append(line)

    selected = {}
    missing = []
    for pat in patterns:
        if any(ch in pat for ch in "*?["):
            hits = sorted(glob.glob(pat, root_dir=str(root), recursive=True))
        else:
            cand = root / pat
            hits = [pat] if (cand.exists() or cand.is_symlink()) else []
        if not hits:
            missing.append(pat)
            continue
        for h in hits:
            full = root / h
            if full.is_symlink():
                raise Refuse(f"symlink not allowed in source include: {h}")
            if full.is_dir():
                items = walk_tree(full, root)
            elif full.is_file():
                items = [(rel_of(full, root), full)]
            else:
                continue
            for rel, p in items:
                if excluded_rel(rel):
                    continue
                resolved = p.resolve()
                if resolved != root and root not in resolved.parents:
                    raise Refuse(f"include escapes --root: {rel}")
                selected[rel] = p
    if missing:
        raise Refuse(f"include patterns matched nothing: {missing}")
    if not selected:
        raise Refuse("source include selected no files")

    staged = {rel: p.read_bytes() for rel, p in sorted(selected.items())}
    # ship LICENSE and the assets note with the source too.
    for name in ROOT_LICENSE_FILES:
        lp = PROJECT / name
        if not lp.is_file():
            raise UsageError(f"missing project-root license file {name}: {lp}")
        staged[name] = lp.read_bytes()
    findings, _, _ = scan_staged(staged, [], url_scan=False)
    if findings:
        print_findings(findings)
        raise Refuse(f"source packaging refused: {len(findings)} finding(s); no zip written")

    out = Path(a.out).resolve()
    entries = [(SOURCE_TOP + rel, data) for rel, data in staged.items()]
    write_zip(out, entries)
    report_zip("source", out, entries, {
        "top_folder": SOURCE_TOP,
        "excluded_patterns": sorted(EXCLUDE_DIRS) + EXCLUDE_FILE_GLOBS,
    })
    return 0


# ---------------------------------------------------------------- checksums

def cmd_checksums(a) -> int:
    base = Path(a.base).resolve()
    picked = {}
    for f in a.files:
        p = Path(f).resolve()
        if p.is_dir():
            items = [full for _, full in walk_tree(p, p)]
        elif p.is_file():
            items = [p]
        else:
            raise UsageError(f"not found: {f}")
        for full in items:
            try:
                rel = full.relative_to(base).as_posix()
            except ValueError:
                raise UsageError(f"{full} is outside --base {base}")
            picked[rel] = full
    lines = []
    for rel in sorted(picked):
        h = hashlib.sha256()
        with open(picked[rel], "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        lines.append(f"{h.hexdigest()}  {rel}\n")
    out = Path(a.out).resolve()
    write_atomic(out, "".join(lines).encode("utf-8"))
    print(json.dumps({"cmd": "checksums", "out": str(out), "files": len(lines)}, indent=2))
    return 0


# ---------------------------------------------------------------- smoke

_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_get(url: str, timeout: float = 10.0):
    try:
        with _OPENER.open(url, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b""
    except Exception as e:  # connection refused, reset, timeout
        return None, repr(e).encode()


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def load_manifest(zip_path: Path, fails: list) -> dict:
    manifest = {}
    with zipfile.ZipFile(zip_path) as zf:
        seen = set()
        for info in zf.infolist():
            name = info.filename
            if name in seen:
                fails.append(f"duplicate zip entry: {name}")
                continue
            seen.add(name)
            if not name.startswith(GAME_TOP):
                fails.append(f"zip entry outside {GAME_TOP}: {name}")
                continue
            if "\\" in name or name.startswith("/") or ".." in PurePosixPath(name).parts:
                fails.append(f"unsafe zip entry name: {name}")
                continue
            if name.endswith("/"):
                continue
            manifest[name[len(GAME_TOP):]] = zf.read(info)  # CRC checked by zipfile
    if not manifest:
        fails.append("zip has no entries under image-to-game/")
    return manifest


def walk_strings(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for v in o.values():
            yield from walk_strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from walk_strings(v)


class _RefParser(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs = []
        self.inline = []
        self._in_script = False
        self._buf = []

    def handle_starttag(self, tag, attrs):
        d = {k: (v or "") for k, v in attrs}
        for k in ("src", "href"):
            if k in d:
                self.refs.append(d[k])
        if tag == "script" and "src" not in d:
            self._in_script = True
            self._buf = []

    def handle_endtag(self, tag):
        if tag == "script" and self._in_script:
            self.inline.append("".join(self._buf))
            self._in_script = False

    def handle_data(self, data):
        if self._in_script:
            self._buf.append(data)


class Checker:
    def __init__(self, manifest: dict, port: int):
        self.manifest = manifest
        self.port = port
        self.base = f"http://127.0.0.1:{port}/"
        self.doc = self.base + "index.html"
        self.failures = []
        self.external = set()
        self.checks = {}       # resolved rel -> [source descriptions]
        self.occurrences = 0
        self.dynamic_unchecked = 0

    def fail(self, msg: str):
        self.failures.append(msg)

    def url_to_rel(self, url: str):
        p = urllib.parse.urlsplit(url)
        if p.scheme != "http" or p.netloc != f"127.0.0.1:{self.port}":
            return None
        rel = urllib.parse.unquote(p.path).lstrip("/")
        if rel == "" or rel.endswith("/"):
            rel += "index.html"
        rel = posixpath.normpath(rel)
        if rel == ".." or rel.startswith("../"):
            return None
        return rel

    def add_check(self, rel: str, src: str, ref: str):
        if rel not in self.manifest:
            self.fail(f"{src}: reference {ref!r} -> {rel} is not in the zip")
            return
        self.checks.setdefault(rel, []).append(f"{src} ({ref})")

    def ref(self, kind: str, ref: str, src_rel: str, base_url: str):
        self.occurrences += 1
        ref = ref.strip()
        low = ref.lower()
        if not ref or ref.startswith("#") or low.startswith(
                ("data:", "blob:", "mailto:", "about:", "javascript:")):
            return
        if low.startswith(("http://", "https://", "//")):
            self.external.add(ref)
            return
        if re.match(r"[a-z][a-z0-9+.\-]*:", low):
            self.fail(f"{src_rel}: unsupported URL scheme in {kind} reference {ref!r}")
            return
        if kind == "asset":
            if ref.startswith("/"):
                cands = [ref.lstrip("/")]
            else:
                cands = [posixpath.normpath(ref),
                         posixpath.normpath(posixpath.join(posixpath.dirname(src_rel), ref)),
                         # the game resolves level/fx asset paths against its asset base 'assets/' (src/main.js)
                         posixpath.normpath(posixpath.join("assets", ref))]
            for c in cands:
                if c in self.manifest:
                    self.add_check(c, src_rel, ref)
                    return
            self.fail(f"{src_rel}: unresolved asset path string {ref!r} (tried {cands})")
            return
        if kind == "import" and not ref.startswith(("./", "../", "/")):
            self.fail(f"{src_rel}: bare module specifier {ref!r} cannot resolve in a browser")
            return
        rel = self.url_to_rel(urllib.parse.urljoin(base_url, ref))
        if rel is None:
            self.fail(f"{src_rel}: {kind} reference {ref!r} escapes the site root")
            return
        self.add_check(rel, src_rel, ref)

    def scan_js(self, src_rel: str, text: str, module_url: str):
        for m in IMPORT_FROM_RE.finditer(text):
            self.ref("import", m.group(2), src_rel, module_url)
        for m in IMPORT_SIDE_RE.finditer(text):
            self.ref("import", m.group(2), src_rel, module_url)
        for m in NEWURL_RE.finditer(text):
            self.ref("new-url", m.group(2), src_rel, module_url)
        lit_dyn = [m for m in DYN_IMPORT_LIT_RE.finditer(text) if "${" not in m.group(2)]
        for m in lit_dyn:
            self.ref("import", m.group(2), src_rel, module_url)
        self.dynamic_unchecked += len(re.findall(r"\bimport\s*\(", text)) - len(lit_dyn)
        lit_fetch = [m for m in FETCH_LIT_RE.finditer(text) if "${" not in m.group(2)]
        for m in lit_fetch:
            self.ref("fetch", m.group(2), src_rel, self.doc)
        self.dynamic_unchecked += len(re.findall(r"\bfetch\s*\(", text)) - len(lit_fetch)
        for m in ASSET_STR_RE.finditer(text):
            self.ref("asset", m.group(2), src_rel, module_url)


def wait_ready(url: str, proc, timeout: float = 20.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if proc.poll() is not None:
            return f"http.server exited early with code {proc.returncode}"
        st, _ = http_get(url, timeout=2)
        if st == 200:
            return None
        time.sleep(0.1)
    return f"http.server did not answer within {timeout:.0f} s"


def stop_server(proc) -> int:
    """Kill the server by its PID only (SIGTERM, then SIGKILL)."""
    if proc.poll() is not None:
        return proc.returncode
    os.kill(proc.pid, signal.SIGTERM)
    try:
        return proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.kill(proc.pid, signal.SIGKILL)
        return proc.wait()


def cmd_smoke(a) -> int:
    zp = Path(a.zip).resolve()
    if not zp.is_file():
        raise UsageError(f"zip not found: {zp}")
    tmp = Path(tempfile.mkdtemp(prefix="image-to-game-smoke-"))
    fails: list = []
    summary: dict = {"cmd": "smoke", "zip": str(zp), "tempdir": str(tmp)}
    proc = None
    logf = None
    ck = None
    try:
        manifest = load_manifest(zp, fails)
        if manifest:
            for need in ("index.html", "README.md", "NOTICES.md"):
                if need not in manifest:
                    fails.append(f"zip is missing {need}")
        if not fails:
            site = tmp / "image-to-game"
            for rel, data in manifest.items():
                dst = site / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(data)
            port = free_port()
            logf = open(tmp / "http.server.log", "wb")
            proc = subprocess.Popen(
                [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
                cwd=str(site), stdin=subprocess.DEVNULL, stdout=logf, stderr=logf)
            summary["port"] = port
            summary["server_pid"] = proc.pid
            ck = Checker(manifest, port)
            err = wait_ready(ck.doc, proc)
            if err:
                fails.append(err)
            else:
                st, body = http_get(ck.doc)
                if st != 200:
                    fails.append(f"index.html returned HTTP {st}")
                else:
                    parser = _RefParser()
                    parser.feed(body.decode("utf-8", errors="replace"))
                    for r in parser.refs:
                        ck.ref("html", r, "index.html", ck.doc)
                    for js in parser.inline:
                        ck.scan_js("index.html", js, ck.doc)
                for rel in sorted(manifest):
                    if rel.endswith((".js", ".mjs")):
                        text = manifest[rel].decode("utf-8", errors="replace")
                        ck.scan_js(rel, text, urllib.parse.urljoin(ck.base, rel))
                    elif rel.endswith(".css"):
                        text = manifest[rel].decode("utf-8", errors="replace")
                        for m in CSS_URL_RE.finditer(text):
                            ck.ref("css-url", m.group(2), rel, urllib.parse.urljoin(ck.base, rel))
                    elif rel.endswith(".json"):
                        text = manifest[rel].decode("utf-8", errors="replace")
                        if rel.endswith("atlas.json") and '"animations"' in text:
                            # atlas frame names are keys into the atlas, not files: check they resolve there
                            try:
                                atlas = json.loads(text)
                            except ValueError as e:
                                ck.fail(f"{rel}: invalid JSON ({e})")
                                continue
                            known = set(atlas.get("frames", {}))
                            for anim, spec in atlas.get("animations", {}).items():
                                for fn in spec.get("frames", []):
                                    key = fn[:-4] if fn.endswith(".png") else fn
                                    if key not in known:
                                        ck.fail(f"{rel}: animation {anim} names unknown frame {fn}")
                            if isinstance(atlas.get("image"), str):
                                ck.ref("asset", atlas["image"], rel, urllib.parse.urljoin(ck.base, rel))
                            continue
                        for m in ASSET_STR_RE.finditer(text):
                            ck.ref("asset", m.group(2), rel, urllib.parse.urljoin(ck.base, rel))
                        if rel.startswith("levels/"):
                            try:
                                doc = json.loads(text)
                            except ValueError as e:
                                ck.fail(f"{rel}: invalid JSON ({e})")
                                continue
                            for s in walk_strings(doc):
                                if ASSET_EXT_RE.search(s):
                                    ck.ref("asset", s, rel, urllib.parse.urljoin(ck.base, rel))

                ok_refs = 0
                for rel in sorted(ck.checks):
                    st, _ = http_get(ck.base + urllib.parse.quote(rel))
                    if st != 200:
                        ck.fail(f"HTTP {st} for referenced {rel} (from {', '.join(ck.checks[rel][:3])})")
                    else:
                        ok_refs += 1
                byte_ok = 0
                for rel in sorted(manifest):
                    st, body = http_get(ck.base + urllib.parse.quote(rel))
                    if st != 200:
                        ck.fail(f"HTTP {st} for zip file {rel}")
                    elif body != manifest[rel]:
                        ck.fail(f"served bytes differ from zip for {rel}")
                    else:
                        byte_ok += 1
                summary.update({
                    "files_in_zip": len(manifest),
                    "files_fetched_200_identical": byte_ok,
                    "references_checked_unique": len(ck.checks),
                    "references_http_200": ok_refs,
                    "reference_occurrences_seen": ck.occurrences,
                    "external_refs_not_checked": sorted(ck.external),
                    "dynamic_fetch_or_import_unchecked": ck.dynamic_unchecked,
                    "references": {k: sorted(set(v))[:3] for k, v in sorted(ck.checks.items())},
                })
    finally:
        if proc is not None:
            summary["server_exit_code"] = stop_server(proc)
        if logf is not None:
            logf.close()
        try:
            shutil.rmtree(tmp)
            summary["tempdir_removed"] = True
        except OSError as e:
            summary["tempdir_removed"] = False
            fails.append(f"could not remove temp dir: {e}")

    all_fails = fails + (ck.failures if ck else [])
    summary["failures"] = all_fails
    summary["ok"] = not all_fails
    print(json.dumps(summary, indent=2))
    return 0 if summary["ok"] else 1


# ---------------------------------------------------------------- main

def main(argv=None) -> int:  # noqa: C901 (ported as-is)
    p = argparse.ArgumentParser(prog="python -m tools package",
                                description="image-to-game release packaging (stdlib only).")
    sub = p.add_subparsers(dest="cmd", required=True)

    g = sub.add_parser("game", help="package dist/ as image-to-game-playable.zip")
    g.add_argument("--dist", required=True)
    g.add_argument("--out", required=True, help="zip path, or a directory to place the default name in")
    g.add_argument("--allow-url", action="append", default=[], metavar="URL",
                   help="allowed http(s) URL prefix in index.html/.js/.html/.css (repeatable)")
    g.add_argument("--release-dir", default=str(DEFAULT_RELEASE_DIR))

    s = sub.add_parser("source", help="zip an explicit include list of the project")
    s.add_argument("--root", required=True)
    s.add_argument("--include", required=True, help="file of relative paths or globs, one per line")
    s.add_argument("--out", required=True)

    c = sub.add_parser("checksums", help="write sha256sum-format SHA256SUMS")
    c.add_argument("--files", nargs="+", required=True)
    c.add_argument("--out", required=True)
    c.add_argument("--base", default=".", help="paths in the output are relative to this directory")

    m = sub.add_parser("smoke", help="serve an extracted zip and fetch references and all files")
    m.add_argument("--zip", required=True)

    a = p.parse_args(argv)
    handlers = {"game": cmd_game, "source": cmd_source, "checksums": cmd_checksums, "smoke": cmd_smoke}
    try:
        return handlers[a.cmd](a)
    except UsageError as e:
        print(f"usage error: {e}", file=sys.stderr)
        return 2
    except Refuse as e:
        print(f"REFUSED: {e}")
        return 1


def register(sub):
    p = sub.add_parser("package", help="release zips, SHA256SUMS and a smoke test of a zip",
                       description="package game|source|checksums|smoke [options]  (see: python -m tools package --help)")
    p.add_argument("rest", nargs=argparse.REMAINDER, help="game | source | checksums | smoke, then its options")
    p.set_defaults(func=lambda a: main(a.rest or ["--help"]))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
