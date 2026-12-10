# tools: image-to-game CLI

One subcommand per guide step. Python 3.10+ with Pillow (`pip install -r tools/requirements.txt`). Run from the repo root:

```bash
python3 -m tools --help
python3 -m tools <command> --help
```

| command | what it does | needs |
|---|---|---|
| `generate` | text -> PNG with a Ming Image 0.2 Design endpoint (`--prompt` or `--prompt-file`, `--out`, `--size`, `--seed`, `--steps`, `--cfg`, `--wait`, `--meta`) | `MING_DESIGN_URL`, `MING_API_KEY` (or `--url`) |
| `decompose` | flat image -> composite + RGBA layers + `manifest.json` (`--image`, `--out`, `--layers`, `--bucket 512\|1024`, `--seed`, `--wait`) | `MING_LAYER_URL`, `MING_API_KEY` (or `--url`) |
| `clean` | alpha floor and QA report for RGBA layers; dry run by default (`--dir`, `--apply`, `--trim --out`, `--json`) | offline |
| `terrain` | walkable surfaces and pits from `SECTION/source.png` and a spec (`--section-dir`, `--spec`, `--out`) | offline |
| `rig` | split a rigid legs part into pelvis + two hinged legs (`--rig-dir`, `--out`, `--preview`) | offline |
| `atlas` | `atlas slice --config C --out D` (sheets -> frames); `atlas pack --config C --frames D --out O` (frames -> atlas.png + atlas.json) | offline |
| `seams` | seam occluders from a section-3 tree (`--tree`, `--out`, optional `--vines --vines-out`) | offline |
| `validate` | level validator: schema, terrain sync, reachability, critical path, enemies (`--level`, `--classic`, `--quiet`) | offline |
| `package` | `package game --dist DIR --out DIR`; `package source ...`; `package checksums ...`; `package smoke --zip ZIP` | offline (after `game/build.py`) |

The endpoints and keys come only from the environment or the flags. Keys are never printed. Set them like this:

```bash
export MING_DESIGN_URL=http://<your-design-bridge>:PORT
export MING_LAYER_URL=http://<your-layer-bridge>:PORT
export MING_API_KEY=...
```

Tests (offline, plus generate and decompose against a local fake HTTP server):

```bash
python3 -m unittest discover tools/tests
```

Offline subcommands run on `examples/relic-zero/` and check their output against the shipped `assets/`.
