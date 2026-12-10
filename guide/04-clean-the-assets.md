---
title: "Clean the assets: alpha, trims, registration and QA"
order: 4
summary: "Turning raw Ming Layer output into game-ready layers and sprites: the alpha floor and its resampling trap, registration to source pixels, trims and pivots, the actor-free plate, and the QA checks that caught real defects."
figures:
  - ../site/media/04-actor-free-plate.jpg
---

# Clean the assets: alpha, trims, registration and QA

Raw layer output is not game art. It has low-alpha noise across the canvas, it is at model resolution rather than source resolution, and its sprites are not positioned anywhere in particular. This chapter turns the raw files into assets with a manifest, and checks them against the picture they came from.

The rule that runs through the whole chapter: **never edit the raw output.** Every derived file records the hash of the raw file it came from, so you can always rebuild it.

## Step 1: the alpha floor

Layer alpha contains a faint haze. Pixels with alpha 1 to 3 cover about 1.2% of the canvas and carry no picture. We set them to alpha 0 on derived copies, with a floor of 4. Our scene-1 sky alone lost 17,718 pixels this way.

> **What can go wrong.** Resampling brings the haze back. The floor was applied before the 2x Lanczos upscale of the scene layers, and the upscale recreated alpha 1 to 3 in 0.046% to 0.649% of the pixels in the scene layers. In the sprites it recreated 1.18% to 3.73%. The QA report flagged this as a fail.
>
> The fix is to apply the floor **after** every resample, and then again after any optimisation step. Section 2 and 3 assets were processed in that order: floor, then `optipng`, then a check that no alpha 1 to 3 pixels remain.

`clean` does not resample and does not register. It finds pixels with alpha 1 to 3 (below `--floor`, which defaults to 4, the VAE noise floor in `tools/clean.py`) and, with `--apply`, sets them to alpha 0. It also trims to the alpha bounding box only when you pass `--trim --out DIR`. Run it after each resample, never before.

It is a dry run unless you pass `--apply`, and `--apply` rewrites files in place, so run it on the registered copies and never on the raw output in `work/scene1/layers`:

```bash
python3 -m tools clean --dir work/scene1/registered --json work/scene1/clean-dry.json             # report only
python3 -m tools clean --dir work/scene1/registered --apply --json work/scene1/clean-apply.json   # rewrite
```

`work/scene1/registered` holds the files after the 2x Lanczos upscale and the registration from step 2, both done in Pillow. The JSON report lists the per-file alpha histogram, including `px_alpha_1_to_3`, which is the count of such pixels. After `--apply`, the dry-run count is 0 for every file.

## Step 2: registration to source pixels

Each raw layer is a different size from the source. Registration puts it back on the source canvas.

- **Scene layers** are 1280 x 720 model output. Scale by 2.0 on both axes, offset (0, 0), Lanczos. This is registration by a known integer factor, not by guessing.
- **Sprites** are cropped from the source, so the scale is the crop size divided by the native model size. Paste at the crop origin. The scale factors were 0.4253 for the explorer and 0.2408 for the crawler, so the sprite is smaller than the model output.
- **Premultiplied resampling.** Pillow resizes RGBA through premultiplied colour, so transparent pixels do not bleed colour into their neighbours. Use a library that does this, or the edges of every sprite will show a colour fringe.

Keep two versions of each sprite. A **native** file is at model resolution, which is useful when you want more pixels later. A **registered** file sits on the source canvas, which is what the engine uses.

## Step 3: trims and pivots

Trim each sprite to its alpha bounding box, plus 2 px of transparent padding. Record the trim origin, because the pivot is in local pixels and must still point at the feet after the trim. `clean --trim --out DIR` writes trimmed copies to `DIR` and records the crop origin, with `--pad` pixels of padding (default 2).

Our explorer exported at 270 x 335 px with its pivot at (182, 330), the feet. The crawler exported at 201 x 151 with its pivot at (130, 146). The collectibles use the alpha centroid as their pivot, since they have no feet.

The engine draws each sprite by its pivot. Get the pivot wrong and the feet float above the platform by the trim offset.

## Step 4: the actor-free plate

Remove the actors from the scene and you have a **plate**: the background with holes where the characters stood. The layer model cannot make that for you, so you make it by compositing the scene layers, without the sprites. The plate is a derived file. It is not model output.

![The scene with the actors removed, next to the original](../site/media/04-actor-free-plate.jpg)

The plate is only as good as the pixels behind the actors, which the model invented. The ghost test checks that the actors are really gone:

- Inside each sprite's footprint (registered alpha at least 0.5), the plate should differ strongly from the original. In our project the difference was MAE 77 to 142.
- The sprite itself should match the original closely in the same footprint. Ours matched with MAE 2.9 to 6.3.

If the plate still matches the original inside an actor, the actor is baked into the background. Re-check the layer order and the sprite footprints.

## Step 5: the QA checks

Our QA script wrote its results to a log. That script is not in this repository; `clean` covers the alpha-floor and coverage part of it. The checks that mattered:

| Check | Result on scene 1 |
|---|---|
| Canonical stack vs source (2560 x 1440) | RGB MAE 5.556, PSNR 27.95 dB, SSIM 0.9048 |
| Raw layers vs source, native 1280 x 720 | MAE 5.351, PSNR 28.15 dB, SSIM 0.9403 |
| Model composite frame vs source, native | MAE 4.003, PSNR 32.05 dB |
| Resampling floor (source down, then up, Lanczos) | MAE 2.128, PSNR 35.28 dB |
| Terrain: alpha just below each walkable top | 0.997 to 1.000 for the ground and the three platforms |

Read the table as a ladder. The resampling floor (35.28 dB) is what you get by only shrinking and enlarging the source, with no model involved, so it is a reference point rather than a target. Our canonical stack reached 27.95 dB, so about 7 dB is lost to recomposition and to the inferred pixels. A stack far below the floor has a registration or order error.

Two more checks belong in every project:

- **Pixel softness.** Recomposed gradients were 7 to 21% lower than the original. Crystal 1 lost about 23% of its distinct colours. Expect the game art to be softer than the picture, and do not chase the difference with sharpening.
- **Hash match.** Every derived file must match the hash of its raw source. Our QA reported every listed raw file matching its recorded hash.

> **What can go wrong.** Three real defects came out of our QA:
>
> 1. **A stale QA result.** The stored ground-floor terrain value was 0.998, but the current script gave 0.013 for the same surface. The stored file was older than the script. Rerun the QA script every time you change it, and do not trust a stored result.
> 2. **A plate that did not match its declared composite.** The plate differed from the composite of its five declared layers at 2,096 pixels, with a maximum difference of 254 out of 255. Rebuild derived images from the manifest and compare them, rather than keeping an old copy.
> 3. **Manifest status left at pending.** All 17 manifest entries still read `pending` after QA, because nobody updated them. Set a status only after a reviewer has looked at the file.

Next: find the walkable surfaces in the terrain layer in chapter 05.
