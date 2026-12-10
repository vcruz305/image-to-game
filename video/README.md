# Relic Zero film (HyperFrames)

A 1920x1080, 30 fps HyperFrames composition that tells the Relic Zero story from the first Ming Image 0.2 Design
picture to the gameplay footage. Storyboard: `STORYLINES.md`. Full spec: `SPEC.md`. Review log: `REVIEW.md`.
Measured footage events: `SPEC_MEASURED.json`.

## Render

Requires Node 22+ and ffmpeg. From this folder:

```bash
cd video
npx hyperframes@0.10.30 check        # lint the composition
npx hyperframes@0.10.30 preview      # live preview in a browser
npx hyperframes@0.10.30 render       # writes the MP4 (see hyperframes.json)
```

or `npm run check`, `npm run render` (same pinned version, see `package.json`).

HyperFrames may send anonymous usage telemetry. To opt out, set `DO_NOT_TRACK=1` in the environment before running:

```bash
DO_NOT_TRACK=1 npx hyperframes@0.10.30 render
```

## Assets

Everything under `assets/` is referenced by `index.html` or `compositions/`:

- `assets/gameplay.mp4`: 1280x720 silent gameplay footage (the world level, recorded from the game build).
- `assets/hook_T0.mp4`: opening clip.
- `assets/source/`: the three Ming Image 0.2 Design source pictures (also in `examples/relic-zero/`).
- `assets/layers/`, `assets/bake/`, `assets/sprites/registered/`: layer and sprite art prepared for the film.
- `assets/hero/`, `assets/frames/`: hero animation frames.
- `assets/gsap.min.js`: GSAP (MIT licence), vendored so the render does not need a network fetch.

`tools/prep.py` regenerates the prepared PNGs and `SPEC_MEASURED.json`. It needs Python 3 with Pillow and numpy
and reads its inputs from the repo (`examples/relic-zero/`, `assets/scene1/`). It writes scratch output to
`video/.work/` (git-ignored).
