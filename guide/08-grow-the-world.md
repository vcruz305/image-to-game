---
title: "Grow the world: more scenes, seams and a 7680 px level"
order: 8
summary: "Generating matching sections 2 and 3, layering them with the Ming order, seam riser and far-band occluders, the 7680 px level and its physics, and the defects we shipped with and fixed."
figures:
  - ../site/media/08-seam-1.webp
---

# Grow the world: more scenes, seams and a 7680 px level

One picture is a level only if the player never has to leave it. Relic Zero grows to three pictures joined into one scroll, 7680 px wide. The first picture is the one from chapter 01. The second and third must match its style, meet it at the right heights and join without a visible cut.

This chapter covers the join. Most of the work is not in the pictures themselves. It is in the heights where they meet, the layers that cross the seam, and the level data that ties it together.

## The three sections

| Section | Offset (world x) | Ground (world y) | Surfaces | Relics | Enemies |
|---|---:|---:|---|---:|---|
| 1, Expedition ground | 0 | 1150 | 3 platforms | 3 (gate at 3) | crawler, drone (as in chapter 06) |
| 2, Waterfall ruins | 2560 | 1112 | causeway with a 131 px pit, platforms P1 to P7 | 2 | three new, including a drone over the pit |
| 3, Temple summit | 5120 | 1193 | 10 stair treads, two floating platforms, a door terrace | 2 | crawler and drone |

The world is 7680 px wide: three sections of 2560 px. The camera's horizontal range is 0 to 5760. With a 1920 px view, that keeps the view inside the world at both ends. The exit door sits at x 7314 to 7572 and requires all seven relics.

Section 2 and 3 were generated at 2048 x 1152 and upscaled, as chapter 02 explains. Each was decomposed into five layers at bucket 1024, which took about 530 s each.

## Match the style

The new pictures must look like scene 1. Three things helped:

- **The same prompt family.** Sections 2 and 3 reuse scene 1's depth planes, camera and palette. Write each section's layout as a spec: where the ground is, where the platforms go, the door, and what must not appear.
- **The same palette, named in the prompt.** Moss green, warm amber and purple accents carried across. Name the colours in the prompt, not just in your head.
- **The same asset steps.** Each section went through chapters 03, 04 and 05 in the same way: layers, alpha floor, registration, terrain measurement, validation.

## Ming layer order, again

Section 2 and 3 layers come back in the same front-to-back order as scene 1. After decomposition we named them `z0` (the back plane) to `z4` (the front-most), verified by compositing. Scene 1's plates use z0 to z3 plus a foreground z9. Use whichever names your manifest uses, but check the order by compositing every time.

For section 2 the composition was 32.03 dB PSNR against its source, with mean error 2.54 out of 255. Section 3 was 31.39 dB, with mean error 2.68. Those are the numbers to hold a new section against.

Ming gives one back plane for sky, far mountains and mid ruins together. Section 2 therefore has one background layer, not separate far and mid planes. That limits the parallax you can use, because all three depths move together.

## The seam

A seam is where one section's floor meets the next. Two seams join the three sections:

- **Seam 1** at world x 2560. Section 1's floor (1150) meets section 2's causeway (1112). The player climbs **38 px**.
- **Seam 2** at world x 5120. Section 2's causeway (1112) meets section 3's ground (1193). The player drops **81 px**.

Each seam has two pieces in `assets/seams/`. `seams.json` lists them with their world positions, sizes and hashes:

- seam 1, a **riser**: a 16 x 38 px stone riser at world x 2560, where the floor steps up 38 px (s1 1150 to s2 1112).
- seam 2, a **drop face**: a 16 x 81 px stone face at world x 5120, where the floor drops 81 px (s2 1112 to s3 1193).
- a **trunk occluder** for each seam: 240 x 1440 px at parallax 1.0, layer z 30, centred on the seam. Both are built from the section 3 foreground tree by `tools/seams.py`.

No blend is applied in the shipped build. Every section sets `seam_blend_px` to 0, and the engine reads that value but has no blend code, so each seam is a hard join. Earlier drafts of this chapter described a 192 px cross-fade; the shipped build has none. The step-up rule from chapter 05 covers seam 1's climb.

```bash
python3 -m tools seams --tree assets/scene3/03_foreground_tree.png --out assets/seams
```

This writes `seam1_occluder.png` and `seam2_occluder.png` to `--out`. Run on the shipped tree, it reproduces the two shipped occluders byte for byte. `--vines` with `--vines-out` writes a feathered copy of the section 2 vine strip. The tool has no seam position or blend options, and it does not write the risers or `seams.json`; those are the shipped files in `assets/seams/`.

![Seam 1 at world x 2560, with the riser and the trunk occluder strip](../site/media/08-seam-1.webp)

## Physics across the seams

The level data needs four additions to the engine's format. These are the ones we needed, and the validator checks each one:

1. **World coordinates.** Surfaces, relics, enemies, doors and checkpoints all live in world pixels. Each entity carries a `section` field.
2. **Sections.** Each section has an offset, a width, a ground and its own layers, drawn at its offset.
3. **Step-up.** `tuning.step_up_px = 40`, needed for seam 1.
4. **Doors as a list.** A gate has a barrier that blocks the player until enough relics are collected. An exit opens at its requirement.

The seam between sections 2 and 3 needs no step-up, because the 81 px drop is a fall. A fall covers 136 px horizontally, and the seam gap is 1 px.

Checkpoints sit 150 px inside each section, on the floor: at 576, 2710 and 5270. A death or a pit fall returns the player to the last checkpoint with three hearts. Relics persist.

## Check the level

Run the validator after every change to a section:

```bash
python3 -m tools validate --level game/levels/relic-zero-world.level.json
```

Our world's output reported 0 errors and one warning: an orb drone's patrol ends 23 px from the landing on scene 1's platform 3, which is inside the drone's detection radius. The validator's tightest critical edge uses 87% of its limit (`s1_ground->s1_p1`), and it reported 21.1 s as the scripted route's lower-bound time.

Those 21.1 s are a lower bound, not a prediction. The scripted route took 10.1 to 14 s on the single-screen level, which is 2.2 to 3 times the estimate. Scaling that to the world gives 46 to 63 s for a scripted run. A first-time human run was not measured. Our estimate was 60 to 90 s, but that is reasoning from the route, not a measurement. Measure it with a player before you quote it.

> **What can go wrong.** Section 2 and 3 came out different from their specs, and the seams showed it:
>
> - **Too many slabs.** Section 2 has seven floating slabs where the spec asked for four. One slab top sits above the band the level was designed for.
> - **A pit half as wide.** Section 2's pit is 0.051 of the width, against about 0.10 in the spec.
> - **A ground off by 45 px.** Section 3's ground was at 0.822 of the height, against the spec's 0.785. The re-measured ground sits at y 1193, so the drop at seam 2 is 81 px.
> - **A stair with no collision.** A stone block on the left of section 3 is in the picture, but not in the surface list. The player can walk into it from the seam-2 landing. Add a surface or remove the block from the picture. The shipped world level includes it as `s3_BLK`.
> - **Far layers drift at the seam.** The far layers under the 96 px band move at parallax 0.6, not their own factor, so the band slides when the camera moves. The static seam crops do not show this. Fix it by rendering each layer's part of the seam separately.
> - **Foreground vines cover the player.** Section 2's left foreground strip is drawn in front of the actors near the seam. Move it to the terrain layer if it hides the hero.
> - **A hard edge at the first boundary.** Scene 1's stone pillar ends in a vertical edge at world x 2560. It is in the art, not in the seam, and the seam does not blend it.

Next: package the game and ship it, in chapter 09.
