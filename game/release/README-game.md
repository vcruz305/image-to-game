# RELIC ZERO

Relic Zero is a small browser platformer built from one AI-generated picture.

- **Ming-Image-0.2-Design** generated the scene as one flat 2560×1440 PNG.
- **Ming-Image-0.2-Design-Layer** split that PNG into 5 transparent scene layers and 7 sprites: the explorer, two guardians, three relic crystals and a ring. A separate rigging run split the explorer into 6 parts for animation.
- A **coding agent** wrote everything else: the level and collision, physics, enemy behaviour, procedural animation, effects, interface and synthesized sound.

Both image models ran locally on one NVIDIA DGX Spark. The game runs entirely in your browser. It has no server-side logic and makes no network requests beyond its own files.

## How to run

1. Extract `image-to-game-playable.zip`. You get a folder named `image-to-game/`.
2. Open a terminal in that folder and start a local web server:

   ```
   python3 -m http.server 8080 --bind 127.0.0.1
   ```

3. Open http://127.0.0.1:8080/ in a modern desktop browser. Chrome/Chromium was tested; other browsers were not.
4. Stop the server with Ctrl+C.

Opening `index.html` directly from disk (`file://`) is **not supported**: browsers refuse to load ES modules from `file://`. Always use the local server.

The command binds to `127.0.0.1`, so only this computer can reach the game. To play from another device on your network, choose a different `--bind` address deliberately and only on a network you trust.

## How to play

Collect the three relic crystals on the floating platforms. The temple door on the right then opens; walk into it to win. Land on a guardian from above to disable it. Side contact costs one of your three hearts. The orb drone flashes red before it dives.

- Move: A / D or ← / →
- Jump: Space, W or ↑ (hold for a higher jump)
- Pause: Esc or P
- Restart: R
- Mute: M
- Touch screens: on-screen ◀ ▶ ▲ buttons. Touch was tested in browser emulation only, not on a physical phone.

The **Layers** button (bottom right) opens a behind-the-scenes panel. It shows the original PNG and lets you toggle each separated layer in the live game.

## What is generated and what is coded

From the models (Ming-Image-0.2-Design-Layer, from the one source PNG):
- 5 scene layers: sky, far mountains, midground ruins, terrain and foreground.
- 7 sprites: explorer, orb drone, crawler, three crystals and the ring.
- 6 explorer rig parts: legs, torso, head, scarf, front arm and backpack.
- Where objects overlapped in the source, the hidden pixels behind them were **inferred by the model**. They were not recovered from any ground truth.

Algorithmic, not model art:
- `assets/derived/backfill.png`: a blurred diffusion of the sky and mountain layers. It shows only where no extracted layer has pixels, at most about 2% of the view at the camera extremes.
- `assets/fx/*_mask.png`: waterfall masks used only to clip the code-drawn water streaks. They are never drawn.

Code (written by the coding agent):
- The level, collision geometry, physics, enemies, objective and UI.
- Animation: transforms (bob, squash, tilt, part rotation) applied to the extracted sprites and rig parts. No new poses were drawn or generated.
- Effects: water streaks, glows, particles and screen shake.
- Sound: synthesized at runtime with the Web Audio API. There are no sample files.

`assets/source/relic-zero-original.png` is the untouched original. It appears only in the Layers panel, never as the gameplay background.

## Notices

See `NOTICES.md`. No model weights are included.
