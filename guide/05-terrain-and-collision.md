---
title: "Terrain and collision: measure the walkable tops, then validate"
order: 5
summary: "Measuring the walkable surfaces from the terrain layer's pixels, the flatness and uncertainty numbers, the step-up rule that made the seams work, the physics limits, and the level validator."
figures:
  - ../site/media/05-terrain-lines.jpg
---

# Terrain and collision: measure the walkable tops, then validate

A platform game lives or dies on one line: the height at which the player's feet stop. The picture shows you where the ground is, but it does not give you that line. This chapter shows how to measure it from pixels, how to keep the numbers honest, and how the validator checks that every jump in the level can be made.

The collision data is **not** the picture. It is a list of surfaces, each with an x range and a top height, plus the rules the engine uses to walk on them.

## What a surface is

A surface is a horizontal top. It has:

- an `id` (for example `s1_p1` for scene 1, platform 1);
- an x range, `x0` to `x1`, in world pixels;
- a top `y`, which is the height of the walkable line.

In our level, scene 1's platform 1 is `x 934 to 1304` at `y 834`. A player stands with their feet on `y`. The engine draws the picture on top, so a surface that is off by 10 px looks like the feet are sinking into the moss.

## Measuring the top

We measured the tops from the terrain layer, not by eye alone. The method for scene 2 worked like this:

1. Look at magnified crops with a labelled grid, and note roughly where each top is.
2. In a window of ±24 px around that seed, find the first row where moss-green begins on each column, and take the median. That is the top.
3. Walk outward from the seed until 14 consecutive columns miss the surface. That gives the x extent.
4. Measure flatness as the 90th-percentile deviation of the column tops from the median.

Sections 2 and 3 were later re-measured with a darker outline method. For each surface, every second column is scanned in a window of ±22 px, and the hit is the first bright row directly below a dark outline row. The median of those hits is the top. The re-measure moved scene 2's platforms by 1 to 5 px, which is within the error.

`tools/terrain.py` measures the surfaces. The spec's `method` note in `examples/relic-zero/sections/section2/spec.json` says how the seeds were made. The tool reads the spec's `surfaces` list (each with `id`, `kind`, `x0`, `x1` and `y_approx`), measures the top edges from `source.png`, and reports pixel-measured surfaces to ±4 px. A visual estimate must be labelled as one in the spec:

```bash
python3 -m tools terrain \
  --section-dir examples/relic-zero/sections/section2 \
  --spec examples/relic-zero/sections/section2/spec.json \
  --out work/section2
```

It writes `terrain.json` and `terrain-preview.jpg` to `--out`. Run on the shipped section 2 inputs, the output does not match the shipped `examples/relic-zero/sections/section2/terrain.json`. We have not established why, so the shipped file is the reference for the game.

It writes `terrain.json` and `terrain-preview.jpg` to `--out`. The spec lists each surface's `id`, `kind`, `x0`, `x1` and `y_approx`. Its output does not match the shipped section 2 `terrain.json`, because that file is the re-measured one.

![The measured walkable lines drawn on the section 2 picture](../site/media/05-terrain-lines.jpg)

## Know your uncertainty

Write the uncertainty into the data. We used three levels:

- **±4 px** for surfaces measured from the moss edge. Flatness was 2 to 5 px at the 90th percentile.
- **±2 px** for the re-measured scene 2 surfaces, with 72% to 83% of columns within ±2 px of the median.
- **±10 px** for stair treads and anything estimated visually. Stone has little moss, so the pixel search could not lock on. Label these as visual in the JSON, so nobody treats them as measured.

Those uncertainties matter for the jump margins below. A 10 px error on a platform 40 px above the last one changes whether the jump is possible.

## The ground line is not always in the picture

The terrain layer's alpha is solid below the walkable line. But for scene 1's ground, the layer has no alpha edge, so the walkable line rests on the annotation, not on the layer. The visible ground lip is at y 1121 and the measured foot line is at y 1148; the level uses the foot line, because that is where the feet are.

Check the terrain test on every surface before trusting it. Take the mean alpha 4 to 20 px below the line and the same distance above. A good top has high alpha below and low alpha above:

| Surface | Alpha below | Alpha above |
|---|---:|---:|
| Platform 1 | 0.998 | 0.029 |
| Platform 2 | 0.997 | 0.064 |
| Platform 3 | 0.998 | 0.304 |

Platform 3 has high alpha above its top. The scene inventory places a fern on that platform, so the test caught something real, and the surface was flagged for review rather than accepted.

## Physics limits you can compute

The engine's physics constants give limits you can check any surface against. These are the values from our tuning, measured by stepping the same simulation the engine runs:

- maximum jump rise, full hold: **364 px** (a tap rises 62 px);
- running at 640 px/s, a full-hold jump to the same height reaches **576 px** horizontally;
- a surface is walkable from x `x0 - 35` to `x1 + 35` (the support half-width is 35 px);
- the widest walk-across gap is **70 px**;
- the step-up rule lets the player climb a surface whose top is up to **40 px** above the foot.

Every jump in the level must sit inside these limits, with some margin. The validator reports the margin for every edge. In our world, the tightest critical edge was scene 1's ground to platform 1, at 87% of the maximum rise (316 of 364 px).

## The step-up rule

Our first seam failed. Section 1's floor sits at y 1150 and section 2's causeway at y 1112, a 38 px rise. The player walked off the first section's floor into the seam and fell through.

The fix was a rule, not a new surface. When the player is grounded with nothing under them, the engine looks for a surface whose top is at most 40 px above the foot, and supports the player's centre. If it finds one, it snaps the foot onto that surface. The validator reads the same value from `tuning.step_up_px` and reports any step that needs the rule.

In the shipped world level the key is `"step_up_px": 40` under `tuning` in `game/levels/relic-zero-world.level.json`. The single-screen level does not set it, and the validator reads it as 0 there.

## Run the validator

The validator reads a level file, checks its structure, computes the critical path and reports every error and warning. It exits with status 0 when there are no errors.

```bash
python3 -m tools validate
```

`validate` with no arguments checks the world level. `--quiet` prints only warnings, errors and the summary. The run below exited 0 (`0 error(s), 1 warning(s)`). The output is cut where the lines repeat, with `...` marking the cut:

```text
physics (sim.js mirror, DT=1/60): max jump rise 364px (full hold), tap rise 62px, run 640 px/s, air time to same height 0.90s -> max same-level reach 576px; support half-width 35px; step_up 40px

schema: 3 sections, 33 surfaces, 7 relics, 7 enemies, 2 doors, 3 checkpoints

pit s2 world x 3815..3945 (gap between s2_G1 and s2_G2 matches)

door s3 sync: x 7314..7572 vs terrain 7314..7572; threshold 1079 vs 1079

terrain sync (world - (terrain + offset)):
  s2_G1              dx0,dx1,dy=(0, 0, 0) tol=±3 ok
  s2_G2              dx0,dx1,dy=(0, 0, 0) tol=±3 ok
  ...
  exit temple_door needs 7; path collects 7 of 7 relics

tightest critical edge uses 87% of its limit (s1_ground->s1_p1)

scripted-route time (lower bound, ~near-optimal, no fights): 21.1 s

WARN  blind landing risk: enemy_orb_drone patrol [1150,1900] is 23px from landing on s1_p3 (detect 230px)

SUMMARY: 0 error(s), 1 warning(s)
```

The validator is the cheapest test you have. It checks reachability, not feel. Pass it before you spend time on a playtest.

> **What can go wrong.** Three real problems came from this step:
>
> - **A stale collision layer.** The scene 3 terrain was re-measured mid-task. The level file had to be updated, and the validator now reports a DRIFT line whenever a surface moves. Rerun it after every re-measure.
> - **Collision layers that scroll.** A layer that carries collision geometry must have parallax 1.0. At any other factor, the drawn platform drifts away from its collision box as the camera moves.
> - **A block with no surface.** In scene 3 a stone block sat in the terrain picture, but `terrain.json` had no surface for it, so the player could walk into it. The validator cannot find this, because it only checks surfaces that exist. Compare the picture against the surface list by eye, and check each platform's edges. The shipped world level includes it as `s3_BLK`.

Next: the engine that uses these surfaces, in chapter 06.
