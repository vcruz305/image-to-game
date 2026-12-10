"""python -m tools <command> [options]

One command per step of the guide. Every command has --help. Endpoints and keys come from flags or the
environment only (MING_DESIGN_URL, MING_LAYER_URL, MING_API_KEY); nothing points at a default host.
"""
import argparse
import sys

from ._common import ToolError
from . import generate, decompose, clean, terrain, rig, atlas, seams, validate, package

COMMANDS = [generate, decompose, clean, terrain, rig, atlas, seams, validate, package]


def build_parser():
    ap = argparse.ArgumentParser(prog="python -m tools", description=__doc__.strip().splitlines()[0])
    sub = ap.add_subparsers(dest="command", metavar="<command>", required=True)
    for mod in COMMANDS:
        mod.register(sub)
    return ap


def main(argv=None):
    ap = build_parser()
    args = ap.parse_args(argv)
    try:
        return args.func(args) or 0
    except ToolError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
