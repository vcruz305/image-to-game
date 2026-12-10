---
title: "The engine: loop, physics, parallax, enemies and tests"
order: 6
summary: "How the vanilla JavaScript engine runs the level: fixed-step loop, input, physics, the parallax renderer, enemies with telegraphs, relics, doors and checkpoints, the tests, and what the playtests taught us."
figures:
  - ../site/media/06-engine-frame.jpg
---

# The engine: loop, physics, parallax, enemies and tests

The engine is plain HTML, CSS and ES modules, drawn with Canvas 2D. It has no framework, no CDN, no remote fonts and no analytics. You can read every file in an afternoon, which is the point: when the hero falls through a floor, you should be able to find the line that let him.

The game reads the level data from chapter 05, draws the layers from chapter 04, plays the animations from chapter 07 and stores nothing but the current run.

![Gameplay frame from the release build: the explorer on the temple floor](../site/media/06-engine-frame.jpg)

## Layout

The game lives in `game/`. The layout below is the one the repository uses; check the file list in your copy if it has moved.

```text
game/
  index.html            the page and the canvas
  styles.css            the HUD, panels and touch controls
  build.py              copies the assets, checks hashes, writes dist/ and dist-test/
  levels/               relic-zero-world.level.json (default) and relic-zero.level.json
  release/              README-game.md and NOTICES.md, copied into the playable zip
  src/main.js           entry point: wires the loop, input, UI and the pause
  src/buildflags.js     build flags written by build.py
  src/core/             loop.js (fixed-step loop), input.js, rng.js
  src/game/             sim.js (the simulation), physics.js, level.js (level loading)
  src/render/           renderer.js, assets.js, anim.js (poses and atlas frames)
  src/ui/ui.js          HUD, panels and touch buttons
  src/audio/sfx.js      sound effects
  tests/unit/           node:test unit tests (104 tests in 13 suites)
  tests/e2e/            browser end-to-end harness
  tests/audio/          audio smoke tests
  tests/sim_probe.mjs   simulation probe, world level and --classic
```

## The loop

The simulation runs at a fixed 60 steps per second. The browser's animation frame only decides when to draw and how many fixed steps to take. That split matters. If the simulation used the raw frame time, a slow machine would make jumps higher and enemies faster.

The loop keeps an accumulator. Each animation frame adds the elapsed time, capped at 0.1 s, and runs whole simulation steps of 1/60 s, at most five per frame. If the five-step cap is reached, the leftover time is dropped, so a slow machine slows the game down instead of making it run in bursts. The renderer receives the leftover fraction as its interpolation factor.

```js
// game/src/core/loop.js, exactly as shipped
// Fixed-step game loop: simulation at a constant dt, rendering once per animation frame with an
// interpolation factor. Long frames are clamped and catch-up steps are capped so a stalled tab cannot
// spiral; the leftover is dropped (the game slows briefly instead of teleporting).
export function createLoop({ step, render, dt = 1 / 60, maxFrame = 0.1, maxSteps = 5 }) {
  let acc = 0;
  let last = null;
  let raf = 0;
  let running = false;

  function frame(ts) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const now = ts / 1000;
    if (last === null) last = now;
    const frameDt = Math.min(Math.max(now - last, 0), maxFrame);
    last = now;
    acc += frameDt;
    let n = 0;
    while (acc >= dt && n < maxSteps) {
      step(dt);
      acc -= dt;
      n++;
    }
    if (n === maxSteps && acc >= dt) acc = 0;
    render(acc / dt, frameDt, ts);
  }

  return {
    start() {
      if (running) return;
      running = true;
      last = null;
      acc = 0;
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    get running() {
      return running;
    },
  };
}
```

The loop pauses when the tab is hidden or loses focus, and it clears held keys on blur. Without that, a key held when you switch tabs keeps the hero running.

## Input

The release build supports keyboard and touch.

- Move with A and D, or the arrow keys.
- Jump with Space, W or Up. Holding jump gives a higher jump, so the jump is variable.
- Pause with Esc or P. Restart with R. Mute with M.
- On touch, three buttons (left, right, jump) support multi-touch and release on cancel.

Input is read by the simulation, not by the renderer, so the same input always drives the same steps. Replaying a recorded keylog does not always reproduce the run exactly: in our captures, one of two open-loop replays drifted and did not finish.

## Physics

The physics is small on purpose. It has:

- **coyote time and a jump buffer**, so a jump pressed a few frames early or late still counts;
- **braking** on the ground;
- **AABB collision** against the floor and the one-way surfaces from chapter 05. A one-way surface stops the hero only when he falls onto it from above;
- a **kill plane** below the world, and **world edges** on the left and right;
- the **step-up rule** from chapter 05, which lets the hero walk onto a surface 40 px higher.

The limits from chapter 05 (364 px of rise, 70 px of gap) are the engine's own numbers. If you change the tuning, rerun the validator, because a change to the jump height changes which jumps are possible.

## The parallax renderer

The renderer draws each layer at its own parallax factor. A layer at 1.0 moves with the world. A layer at 0.6 moves more slowly, so it reads as far away.

For scene 1 we used these factors, back to front: sky 0.6, far mountains 0.72, midground 0.86, the gameplay plane 1.0 and foreground 1.0. The foreground was held at 1.0 because at any other value its clipped edges showed at the extremes of the camera.

Every frame draws about 20 images: the five layers, the sprites and the effects. We measured a median frame time of 16.7 ms, with the 95th percentile at 16.8 ms, in headless Chromium at 1920 x 1080 on a DGX Spark. Those are headless numbers, not what a monitor would show.

> **Coverage.** At the far corner of the camera, the parallax layers leave a strip of the view with nothing behind it. Without a backfill, we measured 2.06% of the view uncovered at the worst camera position. We filled it with a blurred copy of the two far layers, and labelled that fill as algorithmic in the asset manifest.

## Enemies

There are two enemies, both from the scene 1 picture.

- **The orb drone** patrols, then telegraphs for 0.55 s with a red alert, dives, is stunned, and recovers. You can stomp it.
- **The crawler** patrols the floor. Before it charges, it winds up for 0.45 s: it stops, crouches, steps back a few pixels and its core flashes. It charges at 330 px/s.

A touch from the side costs one of three hearts, followed by a short invulnerability. Stomping either enemy does not. The telegraphs are there so a player can read what is about to happen, and the jump over a winding-up crawler is a deliberate choice the level allows.

## Relics, doors and checkpoints

The seven relics are in the level data, each with a host surface. A relic is collected by touching it, and the count goes up. Doors read their requirement from the level: the scene 1 gate opens at three relics, and the temple door at the end of scene 3 opens at seven. A door that is still locked shows its requirement.

Checkpoints sit at the start of each section, on the floor. When the player dies, or falls into a pit, they respawn at the last checkpoint with three hearts. Relics stay collected. Enemies in the section reset.

## Tests

The tests are the best way to know that the engine does what you think. Run the unit tests first:

```bash
node --test game/tests/unit/
```

The unit suite in this repository has 104 tests in 13 suites. The runner prints the totals at the end: `ℹ tests 104`, `ℹ pass 104` and `ℹ fail 0` on a green run.

The browser tests use Chrome DevTools Protocol to send real key and touch events. The headless route is a deterministic sim probe that wins the level from a recorded route:

```bash
node game/tests/sim_probe.mjs
node game/tests/sim_probe.mjs --classic
```

The first run wins the world level from the recorded route, and the second wins the single-screen level. Each ends with a `final` line whose `mode` is `won`, and exits 0.

> **What can go wrong.** Three real defects came from an independent review of the first release candidate. They were all found by playing, not by the unit tests:
>
> - **The drone's warning was off-screen.** When the explorer stood on the floor, the camera held the top edge, and the drone's red alert was drawn above the view. The fix was a warning badge pinned to the top edge, below the HUD.
> - **A stunned drone could re-hit a standing player.** Knockback kept the two overlapping, and the player was hit again when invulnerability ended. A stunned drone now deals no contact damage, and a unit test reproduces the case.
> - **The Layers panel overlapped other panels.** It was 86% opaque, so text showed through, and it paused the game without resuming it. The panel is now opaque and exclusive, and it resumes only if it paused the game.
>
> The route bot is also sensitive to delay. With 0 to 6 steps of input lag (up to 100 ms) it won 48 of 48 runs. With 8 to 18 steps (133 to 300 ms) it lost 26 of 45 runs, always at the first drone or crawler. We did not measure human reaction times, so treat the first drone as a design question to check in a playtest, not as a settled bug.

Next: animate the hero, which the engine draws in chapter 07.
