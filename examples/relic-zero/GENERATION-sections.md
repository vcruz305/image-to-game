# RZ-S1 generation record (Relic Zero phase 6)

## Chosen
- **Section 2 "Waterfall Ruins": `s2_r1_seed42`** (Design round 1, seed 42, prompt `prompts/section2_r1_source.txt`).
  Why: the causeway top at y 1112 (0.772) is the closest of the 9 candidates to section 1's 0.785 ground, so the boundary step is smallest. It has a real pit, flat walkable tops, and no characters, text or HUD. Defects: 7 floating slabs instead of 4, one top at 0.389 (above the 0.45-0.65 band), and a 0.051-wide pit instead of ~0.10. Round 2 (`s2_r2_*`) got the slab count and band right on 2 of 3 seeds, but every round-2 causeway sat at 0.667-0.69, which is further from the section-1 ground than seed 42.
- **Section 3 "Temple Summit": `s3_r1_seed123`** (Design round 1, seed 123, prompt `prompts/section3_source.txt`).
  Why: two floating platforms, a stone stair rising left to right, a purple door on the right, and no characters, text or HUD. The other two round-1 seeds were worse: seed 42 has about four floating platforms and a busy stair cluster, and seed 7 has its ground at ~0.83. Defects: ground at 0.82 (not 0.785), about 7 stair tiers with uneven tops, and the door sits on a raised block (base ~y 1080), not on the ground line.

## Candidates (all 9 are in `candidates/`, 2560x1440 PNG, no text chunks)
| file | verdict |
|---|---|
| s2_r1_seed42 | **chosen** (see above) |
| s2_r1_seed7 | reject: about 7 slabs, several tops above the band |
| s2_r1_seed123 | reject: slabs at y ~0.28-0.40, outside the band; causeway ~0.76 |
| s2_r2_seed211 | reject: causeway at ~0.69 (ground too high); 4 slabs at one height |
| s2_r2_seed555 | reject: 8 platforms, a second stacked row on the causeway |
| s2_r2_seed999 | reject: causeway at ~0.667; 4 slabs at one height |
| s3_r1_seed123 | **chosen** (see above) |
| s3_r1_seed42 | reject: about 4 floating slabs, cluttered stairs |
| s3_r1_seed7 | reject: ground top ~0.83, below the spec band |

Contact sheet (labelled, 1600 px wide): `candidates-sheet.jpg` in the scratch dir (`rz6/`). `design_meta.jsonl` has per-candidate server timings.

## Pipeline notes
- **Design resolution: 2048x1152, not 2560x1440.** The bridge caps output at 2048 px per side (`MAX_OUTPUT_SIDE = 2048`). The first 2560x1440 request returned HTTP 400, so no GPU work was done for it. Candidates were generated at 2048x1152 and upscaled to 2560x1440 with Lanczos. Source size for the layer step is therefore 2560x1440 from upscaled pixels.
- Ming Layer: "auto" = semantic, 5 layers (client default), resolution bucket 1024, steps 12, cfg 2.0, seed 42. The bridge returns 1280x720 layers; they were upscaled to 2560x1440 with premultiplied-alpha Lanczos (RGBA, so transparent edges do not pick up colour fringes).
- Layer output is generic: the bridge returns images only, so the names in each `manifest.json` come from visual inspection. Layer membership is imperfect (platforms are split across model layers 3 and 4 in section 2).

## Timings (server ms from bridge responses; wall from client)
| step | load | per item | notes |
|---|---|---|---|
| Design, job r1 (first attempt, 2560 px) | 270 s | HTTP 400 at once | size cap, no GPU work |
| Design, job r1 (retry, 2048x1152, 6 seeds) | 270 s | 20.2-22.2 s server (21.0-23.0 s wall) | |
| Design, job r2 (3 seeds) | 290 s | 20.8-22.5 s server (21.5-23.3 s wall) | |
| Layer, job layers (2 sections) | 220 s | section 2: 532,797 ms (533.9 s wall); section 3: 529,584 ms (530.7 s wall) | 1280x720 layers |

## Memory
- MemAvailable before the first job: ~124.5 GB. Each job ran under the Spark GPU lock with a 30 s MemAvailable watchdog (stop threshold 4 GiB; never triggered).
- Minimum MemAvailable during each job: design r1 70.5 GB, design r2 66.1 GB, design r3 65.7 GB, layer 39.2 GB.
- MemAvailable after the last job stopped: ~124.9 GB.

## Terrain ((source repo, not shipped: section){2,3}/terrain.json, previews in terrain-preview.jpg)
- Method: section 2 uses a moss-cap edge search on the source pixels, seeded from labelled grid views. Each surface's top is the median first-moss-green row in ±24 px of the seed. Extents come from walking outward until 14 consecutive columns miss. Flatness is the p90 deviation. Pits come from the gap between ground runs at the same height.
- Section 3 ground and floating slabs use the same search. Stair tops could not be locked by the pixel search (little moss on stone), so those are visual 1:1 grid estimates with ±10 px uncertainty and are labelled as such in the JSON.
- Uncertainty: ±4 px for moss-measured surfaces (flatness p90 is 2-5 px), ±10 px for visual estimates.

Section 2 (`s2_r1_seed42`):
- Ground: G1 x 0-1254 at y 1112; G2 x 1386-2559 at y 1112.
- Pit: x 1255-1385 (0.051 of width).
- Slabs: P1 138-582 y 841; P2 596-1046 y 949; P3 1130-1590 y 842; P4 1594-2054 y 655; P5 1722-2166 y 915; P6 2148-2559 y 560; P7 2234-2557 y 760.
- Every slab is reachable from the ground or a neighbour (rise ≤ 288 px).

Section 3 (`s3_r1_seed123`):
- Ground: continuous x 0-2559 at y 1174 (moss-measured; G1 y 1176, G2 y 1173). No pit.
- Floating slabs: F1 x 1338-1766 y 501 (moss); F2 x 1092-1425 y 783 (moss).
- Stair tops: S_h x 1990-2094 y 1078 (moss); S_a 370-470 y 1140, S_b 505-630 y 1100, S_c 840-1080 y 1140, S_d 1055-1190 y 1088, S_e 1190-1280 y 1010, S_f 1740-1830 y 1062, S_g 1850-1950 y 1062, S_i 2200-2330 y 1080 (visual, ±10 px).
- Door: x ~2195-2460, base ~y 1080 on a raised block (not on the ground).

## Defects summary
- Section 2: 7 slabs (spec 4); one slab top at 0.389 (above band); pit 0.051 wide (spec ~0.10); ground at 0.772 (spec 0.785).
- Section 3: ground at 0.822 (spec 0.785), so there is a ~45 px step from section 1 at the boundary; stairs are irregular (~7 tiers, not monotonic), not 4-5 clean steps; door on a raised block, not the ground line.
- Layer decomposition is approximate; platforms split across model layers 3 and 4.

## Files
- `prompts/`: section2.json, section3.json (layer spec, planned positions), section2_r1_source.txt (chosen), section2_source.txt (round 2 text, not used for the chosen section 2), section3_source.txt (chosen).
- `candidates/`: 9 PNGs (2560x1440), design_meta.jsonl.
- `section2/`: source.png, terrain.json, terrain-preview.jpg, manifest.json, layers/ (composite_reference.png, layer_z0..z4).
- `section3/`: same layout.
- `tools/`: scripts used (prompt builder, Spark clients, wrappers, watchdog, post-processing, terrain refine/finalize).
