---
title: "Animate the hero: why the rig failed and what replaced it"
order: 7
summary: "Why a rigid six-part rig could not give a real run cycle from a three-quarter back view, how side-view sprite sheets from Ming Design replaced it, keying, normalisation, the 26-frame atlas, and the known limits."
figures:
  - ../site/media/07-hero-sheet.webp
---

# Animate the hero: why the rig failed and what replaced it

The hero is the picture's most visible object, and he is the hardest thing to animate. The layer model gives you one still explorer. Animating him means you need him in several poses, each drawn the same way, with the feet on the same line.

We tried two approaches. The first, a rig cut from the picture, gave us motion but no running. The second, side-view sprite sheets from the design model, gave us frames. This chapter explains both, and why the second one is the one that shipped.

## The first try: a rig from the picture

Scene 1's explorer was a three-quarter view from behind, with his scarf trailing. We cut him into six parts from a 396 x 490 crop (`python -m tools rig --help` lists the split): backpack, front arm, scarf, head, torso and legs. The parts recomposed to the whole sprite with an alpha IoU of 0.9958 and an RGB mean error of 3.56, against 2.89 for the whole sprite on the same mask. So the cut was good.

The rig could move the arm about the shoulder, swing the scarf about its knot, tilt the head a little and bob the backpack. It could not make a stride. The legs were one rigid part, so the run was a bob, a tilt and an arm swing, not a leg cycle. The rig also had a limit that the cut itself caused: the torso behind the backpack and arm was partly invented by the model, so pose changes exposed guessed pixels.

> **What can go wrong.** A rigid rig cut from a three-quarter back view cannot give a leg cycle, so the run reads as a bob and a tilt. When the arm was raised far, as in the win pose, a 5 to 8 px wedge of background opened at the shoulder. Clip-boundary pops of 0.2 to 0.35 radians were softened by smoothing the pose at render time, not removed.

## The second try: side-view sprite sheets

The fix was to ask the design model for what we needed: the same character, in side view, in each frame of each animation. One sheet per animation, one character per cell, a flat background we could key out.

The shared character block was the same in every sheet. It named the character's outfit, the palette, and the view:

```text
the same young male explorer character in every frame: messy brown hair, ... a long flowing RED scarf
trailing behind him, ... a small compact teal backpack ... SIDE VIEW, the character faces RIGHT,
full body from head to boots, the face in profile clearly visible, not from behind, not three-quarter view.
sprite sheet, all frames the same size, evenly spaced with equal gaps, the feet on the same ground line
in every frame ... flat solid magenta #FF00FF background.
```

Each animation then added its own frame list. The run sheet asked for eight frames: heel strike, down, passing and push-off for each leg, with the arms opposite the legs. Generate each sheet at its own size: the run sheet at 2048 x 1024 (two rows of four), the idle sheet at 2048 x 512, and the others to match. Use 12 steps and CFG 1.0. Each 2048 px sheet took 23 to 25 s on the server.

```bash
mkdir -p work/hero/sheets
# 1. the job list: one job per sheet, with the prompts and sizes from build_jobs.py
python3 examples/relic-zero/hero/prompts/build_jobs.py magenta work/hero/jobs.json 11 12 13
# 2. the prompt of one job (run8, seed 12), written to a file, and its size
python3 -c "import json; j=json.load(open('work/hero/jobs.json')); x=next(x for x in j if x['name']=='run8_magenta' and x['seed']==12); open('work/hero/run8_s12.txt','w').write(x['prompt']); print(x['size'])"
# 3. send it to the design bridge (the run8 sheet is 2048x1024)
python3 -m tools generate --url http://localhost:8092 \
  --prompt-file work/hero/run8_s12.txt \
  --size 2048x1024 --seed 12 \
  --out work/hero/sheets/run8_magenta_s12.png --meta work/hero/gen_meta.jsonl
```

`build_jobs.py` writes one job per sheet (`idle4`, `run8`, `run8r`, `jump4`, `fall3`, `land3`, `hurt3`, `win4`) at the size each sheet needs. The fall and win sheets were regenerated with `examples/relic-zero/hero/prompts/build_redo.py OUT.json`, which adds a strict side-profile block to the prompt.

The fall and win sheets were regenerated with `examples/relic-zero/hero/prompts/build_redo.py`, which adds a strict side-profile block to the prompt.

Generate more candidates than you need. We made 27 sheets and kept one per animation. A sheet was rejected when any cell showed the back or a front view, which happened often.

| Animation | Cells | Kept seed | Note |
|---|---:|---:|---|
| run | 8 (2 x 4) | 12 | Face visible in all eight cells. |
| idle | 4 | 12 | One back-view cell in another seed was rejected. |
| jump | 4 | 11 | Clear leap in side view. |
| land | 3 | 12 | One back-view cell in another seed was rejected. |
| hurt | 3 | 11 | Clear recoil. |
| fall | 3 (2 kept) | 11 | Cell 3 was a back view in every fall sheet, so only cells 1 and 2 are used. |
| win | 4 | 24 | Frame 3 holds the scarf over the head. |

## Keying and normalising

A sheet is only useful once the background is gone and each figure sits on the same line.

1. **Key the magenta.** Mark pixels in a colour class around #FF00FF (the generated background drifted to about (255, 20, 175)). Remove the mask pixels connected to the border, then clear enclosed background-class pixels. Reduce magenta spill on the edges. Set alpha below 4 to 0.
2. **Split neighbours.** A scarf or hand can touch the next cell's figure. Label connected components. Give each cell its largest component in its centre box, and split any shared component by nearest centroid.
3. **Scale once.** Take the median standing height of the idle frames (466 px in the source), and scale every frame by the same factor (0.7017), so the figure is 327 px tall. One scale for every frame is what keeps the size consistent.
4. **Place the feet.** On grounded frames, put each frame's lowest foot pixel on the baseline, because the design model drifted cell heights by up to 40 px. On airborne frames, share one ground line across the sheet, so the frames rise above the baseline.
5. **Centre horizontally.** Put the centre of each frame's bounding box on the canvas centre.

Every frame lands on a 326 x 344 canvas with the feet at y 337. The pivot is the feet centre, (163, 337).

`atlas slice` does the keying and the normalising. The code is in `tools/atlas.py`: `key_cell` removes the magenta background, `cell_images` cuts the sheet's rows and columns, and `slice_sheets` writes each kept cell. It reads the spec in `examples/relic-zero/hero/config.json`, which names each sheet, its rows and columns, the cells to keep, mirrored cells and frame rates:

```bash
python3 -m tools atlas slice --config examples/relic-zero/hero/config.json --out work/hero/slices
```

It writes `work/hero/slices/frames/<anim>_<NN>.png`, each 326 x 344. On the shipped sheets it writes 26 frames.

## Pack the atlas

Pack the 26 frames into one atlas, 8 columns wide (four rows of 326 x 344 px). The atlas is 2608 x 1376 px. Record each frame's rectangle, the frame list for each animation, the frame rate and the pivot in `atlas.json`.

The 26 frames break down as run 8, idle 4, jump 4, fall 2, land 3, hurt 2 and win 3.

```bash
python3 -m tools atlas pack --config examples/relic-zero/hero/config.json \
  --frames work/hero/slices/frames --out assets/player
```

This writes `assets/player/atlas.png` and `atlas.json`. The frame size and the columns come from the config. The pivot, `(163, 337)`, is `PIVOT` in `tools/atlas.py`. Run on the shipped frames in `examples/relic-zero/hero/frames`, the command reproduces `assets/player/atlas.png` byte for byte. `atlas.json` matches except for its `source_fixes` value.

![The packed hero atlas: 26 frames in 8 columns](../site/media/07-hero-sheet.webp)

## Play the cycle

The engine draws one frame at a time from the atlas, mirrored when the hero faces left, with the mirror applied to the rotations too. The run cycle is driven by distance, not time. `atlasFrame` in `game/src/render/anim.js` picks the run frame from the distance travelled, with one 8-frame loop every 440 px (`RUN_CYCLE_PX`). At full run speed (640 px/s) that is about 11.6 frames per second. The run frame changes only while the hero moves.

Keep the collision box fixed per character, and never take it from the frame.

## Known limits

- **Fall has two frames.** The third fall cell was a back view in every attempt.
- **Grounded frames lose the body bob.** Snapping each frame to the baseline removes the design model's small bob, so the flight phase of the run reads weaker than the sheet.
- **Jump frame 1 is a standing pose.** It is a crouch start, not a deep crouch.
- **Win frame 3 hides the face.** The scarf over the head covers part of it.
- **The art is not on a pixel grid.** Scaling by 0.70 gives uneven pixels, and the palette is not enforced. "Crisp 16-bit" is an approximation. A later pass could snap to a grid and quantise the palette.

> **What can go wrong.** The design model drew each cell at a different height. Within one sheet, the figures drifted by up to 40 px, and a hero placed by his bounding box would bob against the floor. Snapping each grounded frame's own foot to the baseline fixed it. Do not judge a sheet by one frame: play the loop at speed, then check the feet line in every frame against a guide drawn across the atlas.

Next: the level grows past one picture, in chapter 08.
