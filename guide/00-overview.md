---
title: "Overview: what you build and what you need"
order: 0
summary: "What the Relic Zero build is, the ten steps from one prompt to a shipped browser game, the measured hardware and time budget, and who wrote what."
figures:
  - ../site/media/00-pipeline.webp
---

# Overview: what you build and what you need

You will take one AI-generated picture and turn it into a playable browser game. You will split that picture into layers with a second model, measure where the ground is, write a small engine in plain JavaScript, animate the hero from generated sprite sheets, and ship the result as a static site and a short film.

The game in this guide is **Relic Zero**. It has three connected scenes, a world 7680 px wide, seven relics to collect and two kinds of enemy. The whole playable world was built from three pictures made by the same model.

> **Disclosure.** The images, the layers and the hero frames came from Ming Image 0.2 Design and Ming Layer, both run locally. The game code, the tools and the launch video were written with an AI coding agent (a cloud model). Where a step is model output and where it is code is stated in each chapter.

## The ten steps

![The one image, its layers, three scenes, the hero frames and the game, as one strip](../site/media/00-pipeline.webp)

1. **The prompt** (chapter 01). Write a side-scroller scene that splits cleanly into depth planes.
2. **Generate** (chapter 02). Ming Image 0.2 Design makes the picture. You pick one candidate.
3. **Split into layers** (chapter 03). Ming Layer turns the picture into transparent RGBA layers and sprites.
4. **Clean the assets** (chapter 04). Apply the alpha floor, trim, check the registration and test the plate.
5. **Terrain and collision** (chapter 05). Measure the walkable tops from pixels and validate the level.
6. **The engine** (chapter 06). A fixed-step loop, physics, a parallax renderer, enemies, relics, doors and checkpoints.
7. **Animate the hero** (chapter 07). Side-view sprite sheets, slicing into an atlas, a distance-driven run cycle.
8. **Grow the world** (chapter 08). Two more scenes in the same style, seams with occluders, a 7680 px level.
9. **Ship it** (chapter 09). Build, package with checksums, publish to GitHub Pages, and cut a launch film from a spec.

Each step produces files that the next step reads. The repository keeps those files in fixed places, so you can start at any chapter with the matching example in `examples/relic-zero/`.

## What you need

**Hardware.** One machine with an NVIDIA GPU and unified memory. Our runs used a DGX Spark (128 GB unified memory). The models are large, and the numbers below are what the project measured on that box:

| Step | Model | Measured on the DGX Spark |
|---|---|---|
| Scene at 2560 x 1440, 12 steps | Ming Image 0.2 Design | 142 to 148 s per image; Ming process memory 78,131 MiB |
| Sprite sheet at 2048 px | Ming Image 0.2 Design | 23 to 25 s per sheet |
| Model load | Ming Image 0.2 Design | 271.8 to 300.3 s in the recorded demo runs; 295 s in our first job |
| Scene decomposition, bucket 1024 | Ming Image 0.2 Design-Layer | 994.6 s for the game scene; CUDA peak 78.59 GiB |
| Decomposition, bucket 512, 5 layers | Ming Image 0.2 Design-Layer | 91.1 s server time on the bridge |
| Model load | Ming Image 0.2 Design-Layer | 198.7 s in our log; 196 to 225 s in the other recorded runs |

Two rules follow from those numbers:

- **Run one model at a time.** The design model peaks near 76 GiB and the layer model near 79 GiB. Both together are more than the 121.7 GiB the system reports. Load one, run your jobs, stop it, then load the other.
- **Expect long waits.** The thirteen layer runs in the project add up to about 88 minutes of model time. Plan for waiting, not for interactive use.

**Software.** Python 3.10 or newer, Node 20 or newer, and a Chromium-based browser for the tests. The engine has no npm dependencies. The site generator needs one local package, `marked`.

**Time.** Model time is the largest part, and it depends on how many candidates you try. Our agent-driven work on the engine, tests, evidence and packaging took about 1.6 hours of wall-clock time. Budget an afternoon for the first run, not for the whole project.

## Where the models run

The layer and design models run in your own GPU environment. The tools in this repository only send HTTP requests to an endpoint you name, for example `http://localhost:8092`. The tools add the `/v1/...` route themselves. The repository contains no server address, no key and no default host. If you have no GPU, skip to chapter 06: the `examples/relic-zero/` folder contains the assets, so you can run the engine, the validator and the tests on any machine.

> **What can go wrong.** The first request for a large scene can fail before any GPU work starts. Our first design request at 2560 x 1440 returned HTTP 400, because the bridge caps each side at 2048 px. The fix was to generate at 2048 x 1152 and upscale afterwards (chapter 02). Read the endpoint's limits before you write a pipeline around it.

## Who this is for

You should be comfortable with a terminal and with reading a small amount of JavaScript. You do not need game-development experience. Each chapter explains the decision it asks you to make, lists the numbers it depends on, and says what went wrong in our build.
