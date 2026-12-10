---
title: "Split into layers: Ming Layer, buckets and sprites"
order: 3
summary: "Decomposing the chosen picture into semantic layers and sprites with Ming Image 0.2 Design-Layer, bucket 512 against 1024, the layer order trap, bounding-box crops, and the no-code route."
figures:
  - ../site/media/03-layers-exploded.jpg
---

# Split into layers: Ming Layer, buckets and sprites

The layer model takes a flat picture and returns transparent RGBA layers. It does not know what a platform or an explorer is. It returns plates, ordered from front to back, and you decide what each one is. That is the whole job of this chapter: get clean plates out, then give them meaning.

The model is `inclusionAI/Ming-Image-0.2-Design-Layer`, revision `8cee63bf…`. Settings for every run in this guide: 12 steps, CFG 2.0, seed 42, bf16, eager attention.

![The five scene layers pulled apart in an exploded view](../site/media/03-layers-exploded.jpg)

## Two ways in

**The no-code route: Ming Layer Studio.** The Studio is a browser editor for layers. Its live site is <https://vcruz305.github.io/ming-layer-studio/>. Demo mode needs no GPU and no endpoint: pick a demo from the picker, then edit, vectorize and export its layers. The three bundled demos are `western-set`, `product-ad` and `retro-scene`. To decompose your own image, connect the Studio to a bridge running the layer model:

```bash
python3 bridge/ming_bridge.py --model layer \
  --model-path /path/to/Ming-Image-0.2-Design-Layer \
  --ming-repo /path/to/Ming-Image \
  --port 8091
```

Serve the app from the same origin with `--static dist` (from the Studio's build step) so the browser needs no CORS setup. Connecting the hosted site straight to a local loopback endpoint is **not verified**. Use the same-origin route.

**The command-line route.** The tools in this repository do the same request, then run the clean-up steps from chapter 04:

```bash
python3 -m tools decompose \
  --url http://localhost:8091 \
  --image examples/relic-zero/relic-zero-original.png \
  --layers 5 --bucket 1024 \
  --out work/scene1/layers
```

The command writes `composite.png`, then `layer_01.png` (front-most) to `layer_05.png` (back-most), and `manifest.json`. The manifest records the prompt, the model and the `source_sha256`, and a `sha256` for each output file. `--url` defaults to `$MING_LAYER_URL`, `--wait SECONDS` waits for the bridge to report `role=layer` first, and `MING_API_KEY` must be set.

The command writes `composite.png`, then `layer_01.png` (front-most) to `layer_05.png` (back-most), and `manifest.json`. The manifest holds the source hash, the parameters, the server time and a size and hash for each file. `--url` defaults to `$MING_LAYER_URL`, `--wait 600` waits for the bridge to report role `layer`, and `MING_API_KEY` must be set.

## Bucket 512 or 1024

The `resolution` field selects a bucket, 512 or 1024. It is not a maximum side length. The 1024 runs in our project produced sides of 1152, 1200 and 1664 px, so do not expect the output to match the bucket name.

What we measured:

| Run | Bucket | Layers | Output | Time |
|---|---|---|---|---|
| Bridge, retro-scene source | 512 | 5 | 682 x 384 working size | 91.1 s |
| Bridge, bounding-box product ad, 2 boxes + background | 512 | 3 | 576 x 432 working size | 57.8 s |
| Game scene 1, semantic | 1024 | 8 returned, 5 used | 1280 x 720 | 994.6 s |
| Studio western-set, semantic | 1024 | 7 | 1280 x 720 | 816.2 s |
| Game sections 2 and 3, semantic | 1024 | 5 each | 1280 x 720 | about 530 s each |

For a game, use **1024**. The 512 output is 682 x 384, which is too small to register against a 2560 x 1440 scene without visible softness. The 512 bucket is useful for quick checks and for small crops, such as the crystals and the orb drone in our project.

The game scene's run returned 8 layers. We used 5 and disabled 3 grouped layers that would have rendered objects twice.

## Layer order is a trap

The bridge returns a composite frame first, then the layers **front to back**. `decompose` keeps that order on disk: `layer_01.png` is the front-most layer and `layer_05.png` the back-most. Do not assume the files run back to front.

Check the order by compositing. Paint the layers back to front (`layer_05.png` first, `layer_01.png` last), then compare the result with the original. If it does not match, the order is wrong for your run.

## What comes back

The model returns images only. It does not return names, bounding boxes or meanings. You name each layer by looking at it. Our section 2 layers came back with platforms split across two model layers, so one platform had to be assembled from two plates.

Expect three things:

- **Plates, not objects.** A layer holds whatever the model put on that plane, including some pixels of a neighbour.
- **Hidden pixels are invented.** The region behind a character or a rock is completed by the model. It is a plausible guess, not a recovered photograph. Mark these layers as inferred in your manifest.
- **Alpha has residue.** Low-alpha noise covers most of the canvas. Chapter 04 deals with it.

## Sprites come from crops

Scene layers are big plates. Sprites are small objects you want to animate or collide with, such as the explorer, enemies and collectibles. Get them by cropping the scene around each object and decomposing the crop with a bounding-box prompt.

The bounding-box prompt names each target with a box in normalised coordinates. The project's convention maps a pixel edge `v` in a `W`-wide crop to `round(999 * v / (W - 1))`, clamped to 0 to 999. The model input was:

```text
Decompose this image into 3 layers with the following specifications:
Number of layers: 3
Layer 1: The foreground element at bbox [458, 220, 867, 798] (normalized 0-999 coordinates on a 1000x1000 scale, xyxy); target: Wireless noise-cancelling headphones.
Layer 2: The foreground element at bbox [49, 148, 506, 381] ...
Layer 3: The remaining background.
```

That example is from the Studio's bridge documentation, not from our game. For the explorer we cropped a 396 x 490 window at source position (332, 742) and decomposed it at bucket 1024. The explorer came back as its own layer with a transparent background.

Prefer crops that are one object each. Crops with two actors in them make the model's job harder, and the project kept each actor in its own crop.

```bash
The crop of the player is not shipped (the bounding-box prompt file below is). Cut the crop yourself from the source, in any image editor or with Pillow, and save it as `work/scene1/crops/crop_player.png`. Then run decompose on it with the bounding-box prompt, which is kept as text in `examples/relic-zero/scene1/prompts/bbox_crop_player.txt`:

```bash
python3 -m tools decompose \
  --url http://localhost:8091 \
  --image work/scene1/crops/crop_player.png \
  --layers 2 --bucket 1024 \
  --prompt "$(cat examples/relic-zero/scene1/prompts/bbox_crop_player.txt)" \
  --out work/scene1/sprites/player
```

The explorer window above is the crop the project used. The crop file is not shipped, so cut your own.

Sprites come back at the crop's model resolution, then get scaled back to source pixels. For our sprites the scale factors were 0.24 to 0.47, so a sprite is smaller than its model output. Scene layers go the other way: 1280 x 720 model output scaled 2x to 2560 x 1440, with no added detail.

> **What can go wrong.** The crawler sprite was the weakest reconstruction: its recomposition scored 20.29 dB PSNR, against 27.55 to 31.13 dB for the other sprites. Check every sprite against the source at 100% zoom before you rely on it.
>
> Two runs were not used: a full-scene bounding-box run and a waterfall crop. The waterfall crop was not included in the game, so the waterfall stays inside the midground layer. Expect some objects to stay in the wrong plane.
>
> The bridge's layer runs are slow. The 1024 scene run took 994.6 s. Do not start a second job until the first has written its output directory.

Next: clean up the layers and check them in chapter 04.
