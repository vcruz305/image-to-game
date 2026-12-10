# RZ-7 — side-view explorer, Ming Design sprite sheets

Goal: replace the three-quarter back-view explorer (`assets/scene1/sprites/player_explorer.png`) with a
side-view (facing right) character with real frame-by-frame animation. Integration into the engine is not
part of this step ((source repo, not shipped: game) is untouched).

## Pipeline

1. **Text-to-image sprite sheets** on the Ming Design bridge (`inclusionAI/Ming-Image-0.2-Design`,
   steps 12, cfg 1.0, `response_format=b64_json`). One sheet per animation, one character per cell,
   flat background (magenta `#FF00FF` for all kept sheets; a grey `#808080` pair was tested and was not
   needed).
2. **Keying** (`tools/process.py`): background is a colour-class mask (magenta: R>=200, G<=90,
   B>=110, B-G>=90; a noise-tolerant rule because the generated background is not pure #FF00FF,
   it drifts to about (255,20,175)); border-connected mask pixels and enclosed background-class pixels
   become alpha 0. Magenta spill on edge pixels is reduced; alpha < 4 is zeroed.
3. **Neighbour removal**: connected alpha components (8-connectivity) are labelled per sheet. Each cell's
   figure is the component with the most pixels in the cell's central box. A component shared by two
   neighbours (touching scarf/hand) is split by nearest figure centroid, so no neighbour fragments remain.
4. **Normalisation**: each cell is cropped to its alpha bbox. One uniform scale for all frames
   (0.7017), taken from the idle standing height (median 466 px in source) and set so the figure is
   327 px tall, which is the old sprite's alpha-bbox height (327 px incl. scarf).
   - Grounded animations (idle, run, land, hurt, win): each frame's own lowest foot pixel is placed on the
     baseline. Ming drifted the cell heights by up to 40 px within a sheet, so this is needed.
   - Airborne animations (jump, fall): the whole sheet shares one ground line (its lowest foot pixel), so
     airborne frames rise above the baseline.
   - Horizontal: bbox centre of every frame is placed on the canvas centre (x = 163 on a 326 px canvas).
5. **Common canvas**: 326 x 344 px for every frame, baseline (feet) at y = 337 in every frame.
   Pivot = feet centre = (163, 337).
6. **Atlas**: 8 columns, 26 frames (28 generated, 2 dropped), `atlas.png` (2608 x 1376) plus `atlas.json`.

## Prompts

Shared character block (all sheets):

> the same young male explorer character in every frame: messy brown hair, warm tan skin, a long flowing RED
> scarf trailing behind him, teal-cyan futuristic gear with a shoulder pad and teal bracers on both forearms,
> brown cargo trousers, brown leather boots, and a small compact teal backpack on his back seen from the side.
> crisp 16-bit retro pixel-art game sprite, hard pixel edges, no anti-aliasing, black pixel outlines, limited
> palette: red #D8352A, teal #2BB3A6, dark brown #3A2A1E, amber #F2A93B. SIDE VIEW, the character faces RIGHT,
> full body from head to boots, the face in profile clearly visible, not from behind, not three-quarter view.
> sprite sheet, all frames the same size, evenly spaced with equal gaps, the feet on the same ground line in
> every frame, character centred in its cell, no ground, no shadow, no text, no labels, no grid lines, no
> border. flat solid magenta #FF00FF background.

Per-animation text (full strings in `tools/build_jobs.py` and `tools/build_redo.py`):
- run8 (2 rows x 4, 2048x1024): eight frames of a run cycle, heel strike / down / passing / push-off for each
  leg, arms opposite to legs, scarf streaming back.
- idle4 (1 row x 4, 2048x512): breathing, chest up/down, scarf sways.
- jump4 (1 x 4): crouch anticipation, takeoff, rising with knees tucked, apex.
- land3 (1 x 3): touchdown with a hand on the ground, deepest crouch, standing back up.
- hurt3 (1 x 3): hit with head snapped back, staggering, recovering with a hand on the chest.
- fall3 (1 x 3): falling with legs apart, descending, nearly landing.
- win4 (1 x 4): fist raised, fist pumping, both arms up, proud pose.
- fall3_profile / win4_profile (re-generation, `build_redo.py`): same content with an added
  "STRICT SIDE PROFILE ... his back is never shown to the viewer" block.

## Seeds and choices

| Animation | Sheet chosen | Seed | Why |
|---|---|---|---|
| run (8) | run8_magenta_s12.png (2x4) | 12 | Side view, face visible in all 8 cells, legs alternate clearly, figure sizes consistent. |
| idle (4) | idle4_magenta_s12.png (1x4) | 12 | All four cells side view. s11 cell 4 was a back view, rejected. |
| jump (4) | jump4_magenta_s11.png (1x4) | 11 | Side view in all four cells with a clear leap. |
| land (3) | land3_magenta_s12.png (1x3) | 12 | Side view in all cells. s11 cell 3 was a back view, rejected. |
| hurt (3) | hurt3_magenta_s11.png (1x3) | 11 | Side view, clear recoil, stagger, recover. |
| fall (2) | fall3_magenta_s11.png, cells 1-2 only | 11 | Cells 1-2 side view. Cell 3 is a back view in every fall sheet (incl. profile re-gen), so only 2 frames are kept. Sheet ground uses all 3 cells. |
| win (4) | win4_profile_s24.png (1x4) | 24 | Side view with face visible in frames 1, 2 and 4. Frame 3 has the scarf held overhead, which hides the face partly. s22 is equivalent. The first win sheets (s11/s12) had front views in cells 2-4 and were rejected. |

Rejected for back/three-quarter views: fall3_magenta_s12 (cell 3), fall3_profile_s21..s24 (most cells turned away),
land3_magenta_s11 (cell 3), idle4_magenta_s11 (cell 4). Rejected for front views: win4_magenta_s11 and _s12.
Not chosen: run8_magenta_s11 and _s13 (similar quality; s12 had the most even figure sizes), run8_grey_s11
(grey background, no advantage), run8r (1-row, 8 cells: cramped, figures crossed cell borders).

Full candidate list (27 sheets): `candidates/`, contact sheet `candidates-sheet.jpg`.
Seeds are listed per job in `gen_meta.jsonl`.

## Timings and resources

- Design bridge load: 295 s (first job) and 275 s (second job).
- Each 2048 px output: about 23-25 s server time (wall 23-25 s).
- 27 sheet candidates: 19 in the first job, 8 profile re-generations in the second.
- Watchdog (MemAvailable < 4 GiB threshold, 30 s poll): minimum observed MemAvailable was about
  61.6 GiB (65010660 kB and 64620484 kB across the two runs). The threshold was not hit.
- All GPU units were stopped and confirmed inactive after each run.

## Reproduce

```
python3 examples/relic-zero/hero/tools/process.py examples/relic-zero/hero/tools/config.json   # run from the repo root
python3 examples/relic-zero/hero/tools/preview.py (source repo, not shipped: player) <preview-dir>
```

`tools/gen7.py` (Spark side client, stdlib) and `tools/run_design.sh` (GPU wrapper) generated the sheets
from `tools/build_jobs.py` / `tools/build_redo.py` job lists.

## Quality assessment (honest)

- **Consistency**: the outfit, backpack, scarf and hair are the same across the frames of each sheet, judged by eye
  on the sheets and on the final frames. Frame-to-frame size and feet placement are exact by construction
  (one scale, one canvas, feet at y 337 on grounded frames). No numeric identity metric was run.
- **Match to original**: colour family and gear (teal backpack, teal bracers and shoulder pad, red scarf,
  brown trousers and boots, brown messy hair) carry over. The face is now visible in profile. The backpack is smaller
  and seen from the side, as requested.
- **Pixel-art quality**: the sheets are not on a pixel grid. Scaling by 0.70 with a box filter gives
  uneven pixel sizes, and the palette is not enforced, so "crisp 16-bit" is only approximated. A future pass
  could snap to a pixel grid and quantise to a fixed palette.

## Known issues

- Fall has only 2 frames (the third generated cell is a back view in every attempt).
- Grounded frames are snapped to the baseline, which removes Ming's small body bob, and this includes the
  airborne-looking push-off frames of the run, so the flight phase reads weaker than in the source sheet.
- Jump frame 1 is a standing/crouch-start pose, not a deep crouch.
- Win frame 3 holds the scarf over the head, which partly hides the face.
- The character is used as a sprite; nothing was integrated into the engine ((source repo, not shipped: game) untouched).

## Outputs

- `candidates/` (27 sheets, PNG, text chunks stripped), `candidates-sheet.jpg`
- `frames/<anim>_<NN>.png` (26 frames, 326 x 344, alpha, baseline at y 337)
- `atlas.png`, `atlas.json` (frame rects, per-animation frame lists, fps, pivot = feet centre)
- `tools/` (generation, keying, processing, preview scripts)
- `gen_meta.jsonl` (per-job timings and seeds)
- `preview/` (run/idle/jump/land/hurt/fall/win strips, run GIF, final atlas preview)
