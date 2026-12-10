# Relic Zero: Phase 2 report (handoff)

**Status note.** No Phase 2 report was written when the work ran. `(source repo, not shipped: REPORT.md)` (Gate A) says so. This document was written retroactively on 2026-12-08, after Phases 3-5, from the preserved evidence in this project. Nothing was re-run. Numbers come from the files named in each section. Where a value is not in the files, this report says "not recorded".

## 1. Source

| Item | Value |
|---|---|
| File | `examples/relic-zero/relic-zero-original.png` |
| SHA-256 | `8799ac0924b2b14a61474c06b809ce579ff8bfb234356ddee003cab1cea2f8e0` |
| Size | 2560 x 1440 px (read from the file, not assumed) |
| Mode | RGBA. Alpha ranges 236-255, so the file is not fully opaque. QA compares straight RGB and ignores alpha. |
| Identity | Byte-identical copy of `examples/relic-zero/concepts/concepts/05_relic_zero_seed42.png`. Hashes match (`metadata/source.json`, `logs/qa_results.json`). |
| Generator (Phase 1) | `inclusionAI/Ming-Image-0.2-Design`, revision `3538f4c311cf8f5256d631ddb7f47793f741aa2e`, code `github.com/inclusionAI/Ming-Image` @ `041945f5c36d20cbf0fc6debc0a810a747e19644` (clean checkout), seed 42, 12 steps, CFG 1.0, bf16, attention `eager`, 2560 x 1440, 143.8 s |
| Phase 1 prompt | `examples/relic-zero/concepts/prompts/05_relic_zero.json` (source text `examples/relic-zero/concepts/prompts/05_relic_zero_source.txt`) |
| Pixel-grid test | No block size gives a near-zero error. The image has 578,171 unique RGB colours. It is high-resolution pixel-art-styled illustration, not grid-aligned pixel art. No grid is imposed. |

**Coordinate system.** Origin top-left. x right, y down. Boxes are half-open `[x0,y0,x1,y1)` in source pixels. Z-order ascends back to front.

## 2. Model, code and hardware

- **Layer model:** `inclusionAI/Ming-Image-0.2-Design-Layer`, revision `8cee63bf56703672f8a3a3b0a92fb34b9424d1ec`. Code commit `041945f5c36d20cbf0fc6debc0a810a747e19644` (from `assets/manifest.json`).
- **Settings for all 13 runs:** task `layer-decompose`, 12 steps, CFG 2.0, seed 42, bf16, attention `eager`. Jobs were serialized, one at a time. Run timestamps in `raw/*/run.json` do not overlap.
- **Server:** one resident server (`scripts/serve_layer.py`) loaded the model once. Cold load took 198.7 s. After load, CUDA showed 46.43 GiB allocated and 46.84 GiB reserved. Host MemAvailable went from 118.88 GiB to 66.61 GiB (`logs/layer_server_ready.json`).
- **Hardware:** NVIDIA GB10 with unified memory. Host MemTotal is 121.69 GiB (`run.json` memory fields). The memory-accounting note is in `scripts/serve_layer.py`.
- **Memory methods (kept separate, not summed):**
  - Host: `/proc/meminfo` MemAvailable, sampled every 0.2 s per run, system-wide minimum.
  - CUDA: `torch.cuda` peak counters for the process, per run (max allocated and max reserved).
  - Telemetry: `logs/hw_samples.csv`, 6,002 rows, sampled about every 1.05 s (median) by `scripts/hwmon.sh` from 01:43:18 to 03:29:39. It records nvidia-smi GPU utilisation, power, temperature, SM clock and per-process `used_memory`, plus `/proc/meminfo` MemAvailable and swap. Sampled maxima: per-process GPU memory 98,741 MiB (about 96.4 GiB), GPU utilisation 96%, power 40.0 W, temperature 71 C. Sampled minimum host MemAvailable: 18,553,308 KiB (about 17.7 GiB). These are 1 Hz samples, so they are not exact peaks. The script header says "Phase 1", but the log timestamps cover Phase 2 runs.
- **Model checkpoint and local install paths:** not recorded here. Host paths are omitted on purpose.

## 3. Pipeline and scripts

All paths are relative to the project root. Each script resolves its paths from its own location.

| Step | Script | Output |
|---|---|---|
| 1. Freeze and inspect source | `scripts/inspect_source.py` | `metadata/source.json`, `previews/source_grid_overlay.png`. Asserts the frozen copy's hash equals the Phase 1 file. |
| 2. Zoom inspection (aid) | `scripts/zoom_crop.py` | `previews/inspect/*.png` (nearest-neighbour magnified crops with a 20 px grid) |
| 3. Scene inventory | `scripts/inventory.py` | `metadata/scene_inventory.json` (24 elements: 12 P0, 12 P1), `metadata/terrain_annotations.json`, `previews/annotation_inventory.png`. Boxes are visual measurements, about +/-4 px. |
| 4. Crops and bbox prompts | `scripts/make_crops.py` | `crops/*.png`, `crops/*_bbox_overlay.png`, `prompts/bbox_*.txt`, `metadata/crop_transforms.json` |
| 5. Model server | `scripts/serve_layer.py` (with `serve_layer.sh`) | `raw/<run>/`. It writes the composite, `layer_NN.png`, and `run.json`. The GPU job queue wrapper it was started under is not in this project. |
| 6. Queue a job | `scripts/queue_job.py RUN_ID INPUT_REL PROMPT_REL RESOLUTION SEED [STEPS CFG]` | `logs/jobs/<run>.json`, `logs/queue/<run>.json` |
| 7. Per-run previews | `scripts/run_preview.py RUN_ID...` | `previews/runs/*_layers.jpg`, `logs/run_stats/*.json` |
| 8. Build asset pack | `scripts/process_assets.py` (+ `scripts/p2lib.py`, `scripts/pack_config.json`) | `assets/`, `assets/manifest.json`, `metadata/scene_graph.json`, `logs/process_assets.json` |
| 9. QA | `scripts/qa.py` | `previews/qa/*`, `logs/qa_results.json` |
| 10. Demo visuals | `scripts/make_demo.py` | `previews/demo/*` (exploded view, sprite contact sheet, proof clip, frames) |

**Dependencies.** Python 3 with Pillow and NumPy. The `p2lib.py` header says SciPy is not installed on the target machine. `make_demo.py` encodes the clip with the ffmpeg binary bundled with imageio-ffmpeg, using libx264.

**Example reproduction** (the queue step; the server and GPU wrapper must already be running):

```
python3 (source repo, not shipped: queue_job.py) A02_semantic_v1_r1024_s42 source/relic-zero-original.png prompts/scene_semantic_v1.txt 1024 42
python3 (source repo, not shipped: process_assets.py)
python3 (source repo, not shipped: qa.py)
python3 (source repo, not shipped: make_demo.py)
```

The exact commands used for each run are not recorded as shell history. The queue job files (`logs/jobs/*.json`) are the record of each run's inputs.

## 4. Run table (all 13 runs)

Source of every value: `raw/<run>/run.json`, `logs/layer_server.log`, and `logs/run_stats/*.json`. Output count includes the leading composite frame. Layers parsed is `num_layers_parsed`. "On disk" counts PNG files found in `raw/<run>/`.

| Run | Input (px) | Prompt | Bucket | Layers parsed | Output size (px) | Outputs declared / on disk | generate_s | Peak CUDA alloc (GiB) | Min host MemAvail (GiB) | Status and reason |
|---|---|---|---|---|---|---|---|---|---|---|
| A01_semantic_v1_r512_s42 | source 2560x1440 | scene_semantic_v1 | 512 | 8 | 682x384 | 9 / 9 | 154.8 | 55.69 | 56.11 | Not used. No rejection reason recorded. Preflight at 512. |
| A02_semantic_v1_r1024_s42 | source 2560x1440 | scene_semantic_v1 | 1024 | 8 | 1280x720 | 9 / 9 | 994.6 | 78.59 | 18.98 | **Accepted.** Scene layers z0, z1, z2, z3, z9. Layers 02-04 were disabled as grouped layers. |
| A03_semantic_v2_r1024_s42 | source 2560x1440 | scene_semantic_v2 | 1024 | 8 | 1280x720 | 9 / 9 | 1008.3 | 78.59 | 17.69 | Not used. No reason recorded. (A first draft of this report called its outputs missing; the files were on the Spark but not yet copied to the working mirror. Now synced, 9/9.) |
| B01_player_r1024_s42 | crop_player 396x490 | bbox_crop_player | 1024 | 2 | 931x1152 | 3 / 3 | 285.2 | 59.17 | 52.89 | **Accepted.** player_explorer. |
| B02_crawler_r1024_s42 | crop_crawler 289x216 | bbox_crop_crawler | 1024 | 2 | 1200x896 | 3 / 3 | 287.1 | 59.25 | 52.78 | **Accepted.** enemy_crawler. |
| B03_orb_r512_s42 | crop_orb 198x207 | bbox_crop_orb | 512 | 2 | 489x512 | 3 / 3 | 48.4 | 49.41 | 65.51 | **Accepted.** enemy_orb_drone. |
| B04_crystal1_r512_s42 | crop_crystal_1 152x127 | bbox_crop_crystal_1 | 512 | 2 | 544x454 | 3 / 3 | 48.0 | 49.39 | 65.49 | **Accepted.** relic_crystal_1. |
| B05_crystal2_r512_s42 | crop_crystal_2 144x124 | bbox_crop_crystal_2 | 512 | 2 | 557x480 | 3 / 3 | 51.9 | 49.60 | 64.66 | **Accepted.** relic_crystal_2. |
| B06_crystal3_r512_s42 | crop_crystal_3 151x121 | bbox_crop_crystal_3 | 512 | 2 | 559x448 | 3 / 3 | 48.5 | 49.39 | 64.90 | **Accepted.** relic_crystal_3. |
| B07_ring_r512_s42 | crop_ring 240x240 | bbox_crop_ring | 512 | 2 | 512x512 | 3 / 3 | 51.5 | 49.61 | 64.71 | **Accepted.** artifact_ring. |
| B08_fullscene_bbox7_r1024_s42 | source 2560x1440 | bbox_full_scene (7 targets) | 1024 | 8 | 1280x720 | 9 / 9 | 984.4 | 78.59 | 18.76 | Not used. No reason recorded. `pack_config.json` names its layer_08 as `alt_plate`, but the manifest does not use it. |
| B09_waterfall_right_r1024_s42 | crop_waterfall_right 241x690 | bbox_crop_waterfall_right | 1024 | 2 | 581x1664 | 3 / 3 | 243.9 | 57.87 | 52.98 | Not used in the game (Phase 3 Gate A). No rejection reason recorded. No waterfall asset in the manifest. |
| C01_rig_explorer_v1_r1024_s42 | crop_player 396x490 | rig_explorer_v1 (7 layers) | 1024 | 7 | 931x1152 | 8 / 8 | 1057.2 | 78.73 | 19.79 | **Accepted in Phase 3** as 6 rig parts (layers 01-06). Not packed in `assets/scene1/rig/`, which is empty. layer_07 (background per prompt) not used. |

**Totals.** 13 runs with a `run.json`, all with `ok: true`. Declared outputs total 68, and all 68 PNG files are on disk. Every run executed serially. The C01 run was the longest at 1057.2 s. The peak CUDA allocation was 78.73 GiB (C01). The peak reserved was 96.21 GiB (A03). Phase 3 quotes A02's 78.6 GiB, which matches the run.json value.

**Resolution buckets.** The bucket is not a maximum side length. The 1024 runs produced long sides of 1152, 1200 and 1664 px. The exact bucket-to-size rule is not recorded in the project files.

**Input crops and rectangles** (from `metadata/crop_transforms.json`):

| Crop | Source rect `[x0,y0,x1,y1)` | Size (px) | Target bbox (source px) |
|---|---|---|---|
| crop_player | 332,742,728,1232 | 396x490 | player_explorer [398,824,662,1150] |
| crop_crawler | 1825,976,2114,1192 | 289x216 | enemy_crawler [1873,1012,2066,1156] |
| crop_orb | 1249,406,1447,613 | 198x207 | enemy_orb_drone [1286,445,1410,574] |
| crop_crystal_1 | 1036,730,1188,857 | 152x127 | relic_crystal_1 [1074,762,1150,825] |
| crop_crystal_2 | 1572,594,1716,718 | 144x124 | relic_crystal_2 [1608,625,1680,687] |
| crop_crystal_3 | 2023,732,2174,853 | 151x121 | relic_crystal_3 [2061,762,2136,823] |
| crop_ring | 838,192,1078,432 | 240x240 | artifact_ring [878,232,1038,392] |
| crop_waterfall_right | 1732,460,1973,1150 | 241x690 | waterfall_right [1760,540,1945,1070] |
| full scene (B08) | 0,0,2560,1440 | 2560x1440 | seven targets (see `prompts/bbox_full_scene.txt`) |

**Edge mapping for bbox prompts.** `crop_transforms.json` uses `round(999*v/(W-1))` on inclusive local edges, clamped to 0-999. This is the project's convention, not a checked upstream one.

## 5. Accepted assets (counts kept separate)

**Counts.** Scene layers: **5** (A02). Sprites: **7** (B01-B07). Rig parts: **6** (C01, Phase 3 selection). The manifest holds 17 entries: 5 scene layers, 7 sprites, 3 disabled grouped layers and 2 derived clean plates. Derived plates are not model output.

### 5a. Scene layers (from A02, full canvas 2560x1440)

| ID | Raw file | Category | Source bbox (px) | Suggested parallax (untested) | Model output used | Hidden region inferred (manifest) |
|---|---|---|---|---|---|---|
| z0_sky | A02 layer_08 | background_sky | [0,0,2560,1037] | 0.10 | 1280x720, upscaled 2x | true |
| z1_far_mountains | A02 layer_07 | background_far | [48,94,2560,1135] | 0.30 | 1280x720, upscaled 2x | true |
| z2_midground_ruins | A02 layer_06 | midground | [0,0,2560,1201] | 0.60 | 1280x720, upscaled 2x | true |
| z3_terrain | A02 layer_05 | terrain | [0,683,2560,1440] | 1.00 | 1280x720, upscaled 2x | true |
| z9_foreground | A02 layer_01 | foreground | [0,1040,2560,1440] | 1.15 | 1280x720, upscaled 2x | false |

Disabled in the canonical stack (grouped, to avoid double rendering): `grouped_relics` (A02 layer_04), `grouped_enemies` (layer_03), `grouped_player` (layer_02).

### 5b. Sprites (from B01-B07, trimmed, source-pixel scale)

| ID | Run | Category | Source bbox (px) | Native (px) | Trimmed native | Export (px) | Pivot (local px, kind) | Native-to-source scale (x, y) | z |
|---|---|---|---|---|---|---|---|---|---|
| player_explorer | B01 | actor_player | [398,824,662,1150] | 931x1152 | 625x774 | 270x335 | [182,330], feet | 0.4253, 0.4253 | 6.0 |
| enemy_crawler | B02 | actor_enemy | [1873,1012,2066,1156] | 1200x896 | 806x599 | 201x151 | [130,146], feet | 0.2408, 0.2411 | 5.1 |
| enemy_orb_drone | B03 | actor_enemy | [1286,445,1410,574] | 489x512 | 311x324 | 132x137 | [66,71], alpha centroid | 0.4049, 0.4043 | 5.0 |
| relic_crystal_1 | B04 | collectible | [1074,762,1150,825] | 544x454 | 278x243 | 84x74 | [41,34], alpha centroid | 0.2794, 0.2797 | 4.1 |
| relic_crystal_2 | B05 | collectible | [1608,625,1680,687] | 557x480 | 291x247 | 82x71 | [40,33], alpha centroid | 0.2585, 0.2583 | 4.2 |
| relic_crystal_3 | B06 | collectible | [2061,762,2136,823] | 559x448 | 290x249 | 84x73 | [40,34], alpha centroid | 0.2701, 0.2701 | 4.3 |
| artifact_ring | B07 | interactive_object | [878,232,1038,392] | 512x512 | 352x355 | 170x170 | [85,85], alpha centroid | 0.46875, 0.46875 | 4.0 |

Export is at source-pixel scale: one exported pixel equals one source pixel. The native files in `assets/sprites/native/` are at model resolution. Sprites are therefore downscaled from model output by about 0.24-0.47. The sprite detail is limited by the source canvas, not by the model. Scene layers are the opposite: they are upscaled 2x from 1280x720 model output, so no detail is added.

### 5c. Environment plates (derived, algorithmic composites of model layers)

- `environment/clean_plate_no_actors.png`: z0, z1, z2, z3, z9 composited.
- `environment/clean_plate_no_actors_no_foreground.png`: z0, z1, z2, z3 composited.

Both are straight-alpha source-over of registered layers. No original RGB was reused. Both are flagged `hidden_region_inferred: true`.

### 5d. Rig parts (C01, Phase 3 selection, not in Phase 2 assets)

backpack (layer_01), arm_front (layer_02), scarf (layer_03), head (layer_04), torso (layer_05), legs (layer_06). Files are in `assets/scene1/rig/`. Phase 3 reports whole-sprite recomposition with alpha IoU 0.9958 and RGB MAE 3.56 (against 2.89 for the whole sprite on the same mask). Hidden parts are partly inferred, for example the torso behind the backpack and arm (`assets/scene1/rig/rig.json`).

### 5e. Other Phase 2 derived files

- `assets/environment/canonical_recomposition.png`: composite of the canonical stack.
- `assets/layers/grouped_*.png`: disabled grouped layers, kept for reference.

## 6. Registration, upscale and alpha transforms

Applied by `scripts/process_assets.py` and `scripts/p2lib.py`. Raw outputs are never edited. Each derived file records a `raw_sha256`. Every listed raw file matched its recorded hash when checked.

1. **Alpha floor:** alpha 1-3 is set to 0 on derived copies only. This is about 1.2% opacity noise spread across the canvas. Removed pixels per asset are in the manifest (for example 17,718 px for z0_sky). Threshold is 4 in the manifest.
2. **Registration:** native output is resized to the submitted input size with Lanczos, then pasted at the crop origin on the 2560x1440 canvas. X and Y scale factors are recorded separately. The manifest records no padding offset. Pillow resizes RGBA through premultiplied RGBa, so transparent pixels do not bleed colour.
3. **Scene layers:** scale 2.0 on both axes, offset (0,0), Lanczos.
4. **Sprites:** scale equals crop size divided by native size (table in 5b). Offset equals the crop origin.
5. **Trim:** tight alpha bbox (alpha at least 1 after the floor) plus 2 px transparent padding. The trim origin is recorded in the manifest.
6. **No repainting, no generative fix, no RGB reuse** in any Phase 2 asset.

## 7. Verification (from `logs/qa_results.json`, produced by `scripts/qa.py`)

Metrics are diagnostic. RGB MAE is on [0,255]. SSIM is a simplified 8x8 luma block SSIM.

**Source integrity.** Source hash matches Phase 1 and the manifest. Raw checks are `true` for A01, A02 and B01-B07. Runs A03, B08, B09 and C01 are not in this check. Every raw file referenced by the manifest hashes to its recorded value.

**Recomposition** (full canvas, 2560x1440, Lanczos, alpha: recomposed premultiplied over black):

| Comparison | RGB MAE | PSNR (dB) | SSIM |
|---|---|---|---|
| Canonical stack vs source (2560x1440) | 5.556 | 27.95 | 0.9048 |
| All raw layers vs source, native 1280x720 | 5.351 | 28.15 | 0.9403 |
| Model composite frame vs source, native | 4.003 | 32.05 | not recorded |
| Canonical vs source, both downsampled to 1280x720 | 5.042 | 28.75 | not recorded |
| Resampling floor (source down then up, Lanczos) | 2.128 | 35.28 | not recorded |

Pixels with recomposed alpha below 0.99 are 0.145% of the canvas.

Per-sprite recomposition (MAE / PSNR dB): artifact_ring 4.749 / 31.13; relic_crystal_1 5.818 / 29.19; relic_crystal_2 7.092 / 27.61; relic_crystal_3 5.301 / 29.40; enemy_orb_drone 4.943 / 30.10; enemy_crawler 10.343 / 20.29; player_explorer 5.776 / 27.55.

**Removal (ghost) test.** Inside each sprite footprint (registered alpha at least 0.5), the plate differs strongly from the original (MAE 77-142), and the sprite matches the original closely (MAE 2.9-6.3). This means the objects are not baked into the plate. Plate-vs-sprite MAE is 76.7-143.1. The footprint pixel counts are in `logs/qa_results.json`.

**Terrain test.** Mean terrain-layer alpha 4-20 px below and above each walkable line:

| Surface | Below | Above |
|---|---|---|
| ground_floor_top (y 1148) | 1.000 | 0.998 |
| platform_1_top (y 834) | 0.998 | 0.029 |
| platform_2_top (y 696) | 0.997 | 0.064 |
| platform_3_top (y 836) | 0.998 | 0.304 |

The three floating platforms show a clear edge. The ground line has no alpha edge in the terrain layer, so its walkable line rests on the annotation (y 1148), not on the layer. Platform 3 has higher above-line alpha (0.304). The scene inventory places a fern on that platform at y 785-835, which lies in that band.

**Pixel-art test.** Mean luma gradient (original vs recomposed) and unique colours:

| Region | Gradient orig | Gradient recomposed | Unique colours orig | Unique colours recomposed |
|---|---|---|---|---|
| explorer_head | 17.68 | 16.19 | 7,771 | 7,810 |
| crystal_1 | 18.22 | 16.85 | 3,865 | 2,960 |
| platform_1_edge | 11.93 | 9.42 | 9,378 | 9,125 |
| orb_drone | 21.04 | 19.23 | 9,342 | 8,399 |
| temple_door_right | 10.31 | 9.13 | 9,882 | 10,305 |

Recomposed gradients are 7-21% lower than the original, so recomposition is softer. Crystal_1 loses about 23% of its unique colours.

**Not numerically tested.** Test 3 (object isolation) has images only: `previews/qa/sprite_isolation_backgrounds.png`. Test 5 (movement proof) is `previews/demo/proof_clip.mp4`. Its frames are in `previews/demo/frames/` (251 frames, encoded at 24 fps, about 10.5 s). `make_demo.py` describes the clip as about 9 s. The clip is labelled "asset validation preview, not gameplay".

**Quality rubric (100 points).** No scores are recorded in any Phase 2 file. No `QA_REPORT.md` exists. This report does not assign scores.

## 8. Inferred regions and limits

- **Model-inferred hidden pixels.** Completed regions behind actors and occluders are model output, not recovered ground truth. The manifest flags z0, z1, z2 and z3 as inferred. z9 is flagged false. Sprites and grouped layers carry `null`, which means not determined.
- **Clean plates.** Both plates depend on inferred regions behind the removed actors.
- **Rig parts.** Partly inferred (Phase 3 `rig.json`).
- **Terrain annotation.** Traced by eye from magnified crops, +/-4 px. Descriptive only, not hitboxes (`metadata/terrain_annotations.json`).
- **Sprite detail.** Limited by the source canvas; sprites are downscaled from model output (see 5b).
- **Scene layers.** Upscaled 2x from 1280x720. No detail is added beyond the model output.
- **Parallax.** The values in the manifest and scene graph are untested suggestions. Phase 3 chose different factors (0.6, 0.72, 0.86, 1.0 and 1.0 for z0, z1, z2, z3 and z9). Phase 2 did not test any parallax values.
- **Camera.** All planes are finite, source-canvas-sized. Full-viewport safe displacement is 0 px. An inset viewport has an 80 px margin (`metadata/scene_graph.json`).

## 9. Known defects and gaps

1. **A03 was produced but never evaluated in writing.** All 9 outputs exist; no comparison against A02 was recorded.
2. **No rejection reasons** are recorded for A01, A03, B08 or B09. "Not used" is the only status. Phase 3 says only that they are not used in the game.
3. **Waterfall not extracted.** The waterfall is an effect in the inventory (P1). B09 was not used, so no waterfall sprite is in the manifest. The waterfall stays inside z2_midground_ruins.
4. **Door, pillar and foliage not separated.** `temple_door_block_right` (P1) and the foreground foliage (P1) are not separate assets. They sit inside z3_terrain and z9_foreground.
5. **Rig parts are not in Phase 2 assets.** `assets/scene1/rig/` is empty. The six parts are in `assets/scene1/rig/`.
6. **Stale queue markers.** `logs/queue/` still holds `.running` files for A02, B01, B02 and B08 alongside their `.done` files.
7. **Config drift.** `scripts/pack_config.json` names B08 layer_08 as `alt_plate`, but the manifest uses A02 for the plate. B08 is not used.
8. **Crawler reconstruction is weakest.** enemy_crawler has PSNR 20.29 dB, against 27.55-31.13 dB for the other sprites.
9. **Source alpha.** The source file is RGBA with alpha 236-255, so it is not fully opaque. Recomposition metrics ignore alpha.
10. **Sprite pixel detail.** Recomposition is softer than the original, with gradients 7-21% lower and some colour loss (section 7).
11. **Documentation mismatches.** The `hwmon.sh` header says "Phase 1" but the logs cover Phase 2. The clip length is described as about 9 s in `make_demo.py` but is 251 frames at 24 fps (about 10.5 s). Phase 3 `REPORT.md` cites a "ghost test from A10b", which has no counterpart in Phase 2 files.
12. **Not recorded.** Model checkpoint local path, prompt-enhancer use (none recorded), `flash_attention_2` (not used; eager recorded), `--validate-only` checks, and the GPU queue wrapper.

## 10. Handoff contract

- **Coordinate system:** source pixels, origin top-left, x right, y down. Boxes are `[x0,y0,x1,y1)` half-open. Z-order ascends back to front (`z_order: ascending_back_to_front`).
- **Pivots:** in local pixels of the exported PNG, as recorded per sprite in the manifest.
- **Alpha:** straight (non-premultiplied) RGBA PNG throughout.
- **Manifest:** `assets/scene1/manifest.json` (17 entries). Paths in the manifest are relative to `assets/scene1/`. Each entry records `enabled_in_canonical_stack`, provenance (run id, raw file, raw SHA-256, crop id, crop rect, transforms), and QA status (`pending` for all entries).
- **Scene graph:** `(source repo, not shipped: scene_graph.json)`. Canonical stack, back to front: z0_sky, z1_far_mountains, z2_midground_ruins, z3_terrain, artifact_ring, relic_crystal_1, relic_crystal_2, relic_crystal_3, enemy_orb_drone, enemy_crawler, player_explorer, z9_foreground. Disabled grouped layers: grouped_relics, grouped_enemies, grouped_player.
- **Terrain:** `(source repo, not shipped: terrain_annotations.json)` (7 surfaces, 2 gaps). Walkable lines: ground y 1148 (lip at 1121), platform 1 y 834, platform 2 y 696, platform 3 y 836. Player spawn foot at (575, 1148). Enemy and collectible anchors are listed in the same file.
- **Raw outputs:** `examples/relic-zero/scene1/raw/<run>/`. Immutable, one directory per run. Derived files trace to them by hash.
- **Scene inventory:** `(source repo, not shipped: scene_inventory.json)` (24 elements, source-pixel bboxes).
- **Previews:** `(source repo, not shipped: )` (source grid overlay, annotation inventory, inspection crops, per-run layer previews, QA images, exploded view, sprite contact sheet, original-vs-recomposed comparison, proof clip).
- **Source hash:** `8799ac0924b2b14a61474c06b809ce579ff8bfb234356ddee003cab1cea2f8e0`.
- **Asset ZIP:** `(source repo asset zip, not shipped)` does not exist.

## 11. Recommendation for animation (retroactive)

Use rigid transforms on the whole-body sprites as the default. Rig parts are optional and only where they help. Phase 3 followed this path: rigid transforms with a six-part explorer rig and a rigid legs part, with no stride cycle. Phase 2 does not generate frames.
