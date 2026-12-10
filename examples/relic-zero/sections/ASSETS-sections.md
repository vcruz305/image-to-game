# Phase 6 game-ready assets (RZ-A)

Scope: section 2 and 3 layer stacks, world seams, section 2 terrain re-measure. Section 1 and (source repo, not shipped: game) are untouched.
Sources: `(source repo, not shipped: section){2,3}/source.png` and the 5 Ming layers in `(source repo, not shipped: section){2,3}/layers/`.

## 1. Layer stacks (`(source repo, not shipped: section){2,3}/assets/`, index: `stack.json`)

Ming layer order was verified by compositing: `layer_z0` (model5) is the back plane and `layer_z4` (model1) is the front-most. Reversed order gives 12.7 dB against the source; the Ming order gives 31 dB.

Ming gives one background plane (sky, far mountains, mid ruins, waterfalls are all in z0), so sky, far and mid are one layer here. No separate far or mid planes exist.

| id | file | parallax | z | collision | size (px) | Ming source |
|---|---|---|---|---|---|---|
| bg_sky_far_mid | 01_bg_sky_far_mid.png | 0.6 | 0 | no | 2560x1440, opaque | z0 (model5) |
| terrain | 02_terrain.png | 1.0 | 10 | yes | 2560x1440 (placed 0,0) | z1 minus fg strip, z2, z3, z4 (Ming over-order) |
| foreground_vines (s2) / foreground_tree (s3) | 03_*.png | 1.0 | 20 | no | 130x1104 (s2) / 420x1100 (s3) | s2: z1 x<130; s3: z2 x<420, y<1100 |

Splitting rule for the foreground: a pixel moves to foreground only if nothing above it in the Ming order has alpha > 0. This keeps the composite identical.
- s2 foreground: left vines and trunk at x<130 (world 2560..2689).
- s3 foreground: the left tree and foliage at x<420, y<1100. The strip stops at y 1100 so it does not cover the seam-2 riser (world y 1112+).

Files are trimmed to their alpha bbox with placement `x, y` in `stack.json`. The bg is full canvas.

Processing:
- Background hole fill: z0 has alpha 250 in 110k px (s2) and 542k px (s3). Those pixels are opaque in the plane. Pixels with zero front coverage take the source colour, so the back plane is exact where it is visible.
- Alpha floor: `(source repo, not shipped: apply_alpha_floor.py) --apply` (alpha 1..3 -> 0). Remaining alpha 1..3 pixels: 0.
- `optipng -o2` on all PNGs.
- Sizes: section 2 assets 5.3 MB, section 3 assets 5.6 MB (limit ~8 MB each).

### Recomposition vs source (after floor, after optipng, read back from disk)
- Section 2: **32.03 dB** PSNR, MAE 2.54/255.
- Section 3: **31.39 dB** PSNR, MAE 2.68/255.
- Plain Ming over (no hole fill): 31.16 / 30.81 dB. The residual is Ming's own decomposition error at soft front edges.

### Walkable-surface check (`terrain` layer alpha >= 128, 3..8 px below each surface line)
- Section 2: all 9 surfaces >= 98.9% opaque below the line (G1 1.000, G2 0.989, P1 1.000, P2 0.992, P3 0.997, P4 1.000, P5 0.995, P6 1.000, P7 1.000).
- Section 3: all 19 surfaces 100%.
- Above the line the terrain is also opaque (outline rim), as expected.

## 2. Seams (`assets/seams/`, index: `seams.json`)

Seam 1 is at world x 2560 and seam 2 at world x 5120. Each seam has two pieces:
- **far cross-fade strip** (`seam{1,2}_far.png`, 192x1440 RGBA, x_world = boundary - 96, z 0.5, parallax 0.6). Colour is a smoothstep cross-fade from the left section's bg (mirrored past the seam) into the right section's bg (mirrored before it). Alpha is 0 on the left half and 1 on the right half, so the underlying far layers show through on the left side.
- **stone riser** (`seam{1,2}_riser.png`, z 10, parallax 1.0). Seam 1: 16x38 px, the upper block's west face, built from section 2's own causeway texture with a moss lip and a dark outline. It shows the 38 px rise from 1150 to 1112. Seam 2: 16x81 px, the mirrored right-edge texture of section 2's causeway with a moss lip. It shows the 81 px drop from 1112 to 1193.

Verification: `seam{1,2}.png` are 900x700 world-space composites at the seam. The two crops were checked visually after each iteration; the final riser and far-band results are in those files.

## 3. Section 2 terrain (`examples/relic-zero/sections/section2/terrain.json`)

Method is the section-3 method: per surface, every 2nd column is scanned in a +-22 px window, and the hit is the first row with luminance >= 100 directly below a dark (< 50) outline row. y_top is the median.

| id | old y | new y | flat within +-2 px | p10-p90 spread |
|---|---|---|---|---|
| G1 | 1112 | 1112 | 83% | 8 |
| G2 | 1112 | 1112 | 76% | 10 |
| P1 | 841 | 841 | 76% | 9 |
| P2 | 949 | **948** | 73% | 9 |
| P3 | 842 | **841** | 79% | 10 |
| P4 | 655 | 655 | 83% | 7 |
| P5 | 915 | **920** | 73% | 11 |
| P6 | 560 | **559** | 77% | 6 |
| P7 | 760 | **757** | 72% | 11 |

The p5-p95 spread used for section 3 is 13-16 px on P1, P2, P5, G1, G2. About 20-25% of columns hit moss tufts or shadow 5-20 px off the face, so the spread is outlier-driven. The median and mode agree within 1 px, so these surfaces are flat to +-1 px. `uncertainty_px` is 2.0.

Propagated to `game/levels/relic-zero-world.level.json` (s2_P2, P3, P5, P6, P7). Relics and checkpoints are unchanged. The validator reports 0 errors. Preview: `examples/relic-zero/sections/section2/terrain-preview.jpg` (lines drawn on the source, pits outlined). Crops checked: P1/P2, P5, P6/P7 and the pit all sit on the visible top edge.

## 4. Known issues
- **Section 3 left block, not in collision:** a stone block at s3 local x 0..~210, y ~965..1193 is in the terrain layer, but terrain.json has no surface for it. The player can walk into it from the seam-2 landing. Needs either a surface or removal. Not my file; flagged to the parent.
- **Section 2 vines:** the foreground strip at x<130 (world 2560..2689) is drawn in front of actors, so it can cover the player near the seam. Move it to terrain if this is a problem.
- **Seam far layers at parallax 0.6:** the section 1 far (0.72) and mid (0.86) layers under the 96 px band move at 0.6 instead of their own parallax, so the band drifts when the camera moves. The static seam crops do not show this. The fix is to render the seam per layer.
- **Section 1 gate-pillar edge:** the section 1 art has a hard vertical edge at world 2560 (the stone pillar at local 2280..2559). This is section 1 art, not an assets change, and it is not blended.
- **Riser sprites:** they are small and read as a block edge at normal zoom, not as detailed stone.
