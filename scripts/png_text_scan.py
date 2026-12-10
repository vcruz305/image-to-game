#!/usr/bin/env python3
"""Scan image metadata: flag PNG text/EXIF chunks and JPEG APP1/APP13/COM segments; --strip removes them.

Usage:  python3 scripts/png_text_scan.py [ROOT] [--strip]
Exit 0 when clean (or after --strip), 1 when findings remain. Stdlib only (PNG and JPEG are parsed by hand).
"""
import os
import struct
import sys

PNG_SIG = b"\x89PNG\r\n\x1a\n"
PNG_FLAG = {b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"tIME"}  # tIME is not private, but is still an authoring stamp
SKIP_DIRS = {".git", "node_modules", "dist", "dist-test", "__pycache__", ".work"}


def png_findings(data):
    if data[:8] != PNG_SIG:
        return ["not-a-png"]
    out, i = [], 8
    while i + 8 <= len(data):
        n, typ = struct.unpack(">I", data[i:i + 4])[0], data[i + 4:i + 8]
        if typ in PNG_FLAG:
            out.append(typ.decode("ascii"))
        i += 12 + n
        if typ == b"IEND":
            break
    return out


def jpeg_findings(data):
    if data[:2] != b"\xff\xd8":
        return ["not-a-jpeg"]
    out, i = [], 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            break
        m = data[i + 1]
        if m == 0xDA:  # start of scan: metadata is always before this
            break
        n = struct.unpack(">H", data[i + 2:i + 4])[0]
        seg = data[i + 4:i + 2 + n]
        if m == 0xE1 and seg.startswith(b"Exif"):
            out.append("EXIF")
        elif m == 0xE1 and seg.startswith(b"http"):
            out.append("XMP")
        elif m == 0xED:
            out.append("IPTC")
        elif m == 0xFE:
            out.append("COM")
        i += 2 + n
    return out


def strip_png(data):
    """Drop flagged chunks (CRCs stay valid because chunks are copied whole)."""
    out = bytearray(PNG_SIG)
    i = 8
    while i + 8 <= len(data):
        n, typ = struct.unpack(">I", data[i:i + 4])[0], data[i + 4:i + 8]
        end = i + 12 + n
        if typ not in PNG_FLAG:
            out += data[i:end]
        i = end
        if typ == b"IEND":
            break
    return bytes(out)


def strip_jpeg(data):
    """Drop APP1 (EXIF/XMP), APP13 (IPTC) and COM segments; keep ICC (APP2) and all image data."""
    out = bytearray(data[:2])
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        m = data[i + 1]
        if m == 0xDA:
            out += data[i:]
            return bytes(out)
        n = struct.unpack(">H", data[i + 2:i + 4])[0]
        seg = data[i + 4:i + 2 + n]
        drop = (m == 0xE1 and (seg.startswith(b"Exif") or seg.startswith(b"http"))) or m in (0xED, 0xFE)
        if not drop:
            out += data[i:i + 2 + n]
        i += 2 + n
    out += data[i:]
    return bytes(out)


def main(argv):
    strip = "--strip" in argv
    args = [a for a in argv if a != "--strip"]
    root = os.path.abspath(args[0] if args else os.path.join(os.path.dirname(__file__), ".."))
    bad, checked = [], 0
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for f in files:
            p = os.path.join(d, f)
            low = f.lower()
            if low.endswith(".png"):
                kind = "png"
            elif low.endswith((".jpg", ".jpeg")):
                kind = "jpg"
            else:
                continue
            checked += 1
            with open(p, "rb") as fh:
                data = fh.read()
            found = png_findings(data) if kind == "png" else jpeg_findings(data)
            found = [x for x in found if not x.startswith("not-a-")]
            if not found:
                continue
            if strip:
                new = strip_png(data) if kind == "png" else strip_jpeg(data)
                tmp = p + ".strip.tmp"
                with open(tmp, "wb") as fh:
                    fh.write(new)
                os.replace(tmp, p)
                print(f"stripped {os.path.relpath(p, root)}: {','.join(found)}")
            else:
                bad.append((os.path.relpath(p, root), found))
    for rel, found in bad:
        print(f"METADATA {rel}: {','.join(found)}")
    print(f"checked {checked} image(s); {len(bad)} with metadata" + (" (stripped)" if strip else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
