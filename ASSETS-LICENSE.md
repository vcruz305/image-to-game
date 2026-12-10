# Asset license

Decision (2026-12-08, Victor): the generated artwork is released under the
**same MIT terms** as the code. See `LICENSE` (MIT, Copyright (c) 2026 Victor
Cruz).

What this covers:

- All Ming-generated artwork in this project: the extracted layers and
  sprites, the canonical assets (layers, sprites, rig parts, fx masks),
  backgrounds and layers, and the original source PNG
  (`examples/relic-zero/relic-zero-original.png`).
- Everything under `assets/` and `examples/relic-zero/`, and the artwork files
  copied into the game builds (`game/dist/`, `game/dist-test/`).

Provenance: the artwork was generated **locally** with the models
`inclusionAI/Ming-Image-0.2-Design` (scene generation) and
`inclusionAI/Ming-Image-0.2-Design-Layer` (RGBA layer decomposition). Both
model cards state `license: mit` in their front matter; the Ming-Image
inference code is MIT (see `game/release/NOTICES.md`). No third-party
artwork is included. No model weights are distributed.
