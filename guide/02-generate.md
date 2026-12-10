---
title: "Generate: candidates, sizes and picking one"
order: 2
summary: "Generating the scene and the two later sections with Ming Image 0.2 Design, the 2048 px size cap, seeds and candidates, the picking rules, and the timings we measured."
figures:
  - ../site/media/02-candidates-section2.jpg
---

# Generate: candidates, sizes and picking one

Generation is the step where most of your time goes into choosing, not computing. One call takes about 20 to 150 seconds, depending on the size. A project usually needs several candidates before one fits the layout you wrote in chapter 01.

This chapter covers the three pictures in the game: scene 1 (the one the whole project started from) and sections 2 and 3, which you will need in chapter 08.

## The model and the endpoint

Generation uses `inclusionAI/Ming-Image-0.2-Design`. You do not need to write any server code. Run the bridge from the Ming Layer Studio project, which wraps the Ming inference code and serves an OpenAI-style route at `/v1/images/generations`:

```bash
python3 bridge/ming_bridge.py --model design \
  --model-path /path/to/Ming-Image-0.2-Design \
  --ming-repo /path/to/Ming-Image \
  --port 8092
```

The flag reference is in the Layer Studio `docs/bridge.md`. Keep the bridge on loopback (its default, `--host 127.0.0.1`). Point the tools at `http://localhost:8092`, and set `MING_API_KEY` in the environment: `generate` and `decompose` read the key from there and fail if it is missing.

The first load took 271.8 to 300.3 s in the recorded runs. Do not send jobs during the load. `GET /v1/health` reports the bridge's role and whether it is ready. `python -m tools generate --wait 600` polls it until the role is `design` before it sends the job, so use that flag on the first call.

## Settings that matter

| Setting | Value we used | Why |
|---|---|---|
| Model | `inclusionAI/Ming-Image-0.2-Design`, revision `3538f4c…` | Pin the revision so a later checkout gives the same weights. Record the full hash in your project's provenance notes. |
| Steps | 12 | The recorded runs used 12. |
| CFG | 1.0 | The recorded runs used 1.0 for generation. |
| Seed | 42 for scene 1; 42 and 123 for sections | Seeds are the cheapest way to get a different composition. |
| Precision | bf16, eager attention | Matches the recorded runs. |
| Size | see below | The bridge caps each side at 2048 px. |

## The size cap

Our first request for scene 2 asked for 2560 x 1440 and returned HTTP 400 at once. No GPU work was done. The bridge limits each side to 2048 px.

So sections 2 and 3 were generated at **2048 x 1152** and upscaled with Lanczos to 2560 x 1440 afterwards. Scene 1 was generated at 2560 x 1440 through a local wrapper that did not have this cap, which is why its layer work started from native 2560 pixels.

Use the size your endpoint accepts, then upscale. Do not assume the output is larger than what the model drew. The scene 2 and 3 layers have no more detail than the 2048 px source.

`--size` takes `WxH`, with each side at most 2048 (the default is 2048x1152). To reach 2560 x 1440 we generate at 2048 x 1152 and upscale afterwards with Pillow's Lanczos filter. That upscale is a separate step outside the tool:

```bash
python -m tools generate \
  --url http://localhost:8092 \
  --prompt-file examples/relic-zero/sections/section2/prompts/section2_r1_source.txt \
  --size 2048x1152 --seed 42 --steps 12 --cfg 1.0 \
  --out work/candidates/s2_r1_seed42_2048.png \
  --meta work/candidates/design_meta.jsonl

python3 -c "from PIL import Image; Image.open('work/candidates/s2_r1_seed42_2048.png').resize((2560, 1440), Image.LANCZOS).save('work/candidates/s2_r1_seed42.png')"
```

Each 2048 x 1152 item took 20.2 to 22.2 s on the server in round 1, and 20.8 to 22.5 s in round 2. Model load and the first call are the expensive part.

## Make a candidate set

Make a candidate set, not one image. For section 2 we made six candidates in two rounds: seeds 42, 7 and 123 in round 1, and 211, 555 and 999 in round 2. For section 3 we made three in round 1. Nine candidates in all.

![Section 2 candidates on one sheet](../site/media/02-candidates-section2.jpg)

Write the rejection reasons next to each file, so the next round can change the prompt in a targeted way. Round 2 was not a clear win: it got the slab count right on two seeds, but every round-2 causeway sat at about 0.67 to 0.69 of the height, which put the ground too far from scene 1.

## How we picked

Pick a candidate by checking the things your engine will depend on, not by eye alone.

1. **Continuity with the previous scene.** The walkable floor at the boundary should be close to the floor of the scene before. For section 2 we chose seed 42 because its causeway top sat at 0.772 of the height, the closest of the six section-2 candidates to scene 1's ground at 0.785. The step at the boundary was the smallest available.
2. **A real walkable floor.** Count the flat tops you can stand on. Seed 42 had a pit and flat tops, which is what the level needed.
3. **No characters, text or HUD.** Reject any candidate with a figure in it that you did not ask for.
4. **Surfaces in a known band.** Section 3's chosen seed 123 had two floating platforms, a stone stair and a door, and no characters.

Section 3 was chosen for seed 123 because the other two round-1 seeds were worse: seed 42 had about four floating platforms and a cluttered stair, and seed 7 had its ground at about 0.83 of the height.

> **What can go wrong.** Neither chosen section matched its spec exactly. Section 2 had seven floating slabs where the spec asked for four, one slab top above the band, and a pit half as wide as planned. Section 3's ground sat at 0.822 of the height, not 0.785, and its stair had about seven tiers with uneven tops. We accepted both, and measured the real surfaces from the pixels instead of trusting the spec (chapters 05 and 08).

## Keep the record

For every candidate, save the prompt, the seed, the size and the server time. Pass `--meta work/candidates/design_meta.jsonl` to `generate`. Each call appends one JSON line with `file`, `seed`, `size` (as `[w, h]`), `steps`, `cfg`, `server_ms`, `wall_s` and `model`, and the tool also prints the same line. The hero run's log, `examples/relic-zero/hero/gen_meta.jsonl`, was written by an earlier version of the tool: its fields (`name`, `w`, `h`, `fake`) differ, so read it as a record, not as the current format. Keep the log with the candidate files, so anyone reproducing the run can see which seed produced which picture. `generate` saves PNGs with their metadata stripped; check the finished files with `python3 scripts/png_text_scan.py` before you publish them.

Next: split the chosen picture into layers in chapter 03.
