---
title: "The prompt: a scene that splits into layers"
order: 1
summary: "How to write a side-scroller scene prompt that Ming Layer can decompose, the five concepts we generated, the scores, and why Relic Zero won."
figures:
  - ../site/media/01-five-concepts.jpg
---

# The prompt: a scene that splits into layers

Everything after this chapter depends on one picture. If the picture has the wrong depth planes, a floor that is not continuous, or a hero that is not in profile, no amount of cleanup will fix it. So the prompt is the first real decision.

You are not writing a prompt for a pretty image. You are writing one for a picture that a second model will split into layers, and then a game will walk on. Keep three goals in mind while you write:

- **Depth.** Give the scene four or five planes that differ in colour value, so a model can tell them apart.
- **Gameplay.** Put a continuous floor, a few platforms with clear gaps and a hero who can read as a character.
- **Separability.** Keep silhouettes crisp and free of text, so each character can be cut out.

## What we asked for

We ran five concepts, each at 2560 x 1440, seed 42, 12 steps, with the same brief. The brief is in `examples/relic-zero/concepts/05_relic_zero_source.txt`. Its main requirements were:

- a strict side-on camera with flat side-scroller perspective;
- at least four parallax planes: sky, far scenery, midground, the gameplay plane and foreground decoration;
- a full-body explorer, facing right, about one quarter of the way across the scene;
- a continuous floor with three elevated platforms and jumpable gaps;
- collectible crystals above the platforms, and two enemies of different types;
- no text, no title, no HUD, no logos and no watermark.

The executed prompt was structured JSON (the layout, colours and plane descriptions), with the sentence above as its source text. We wrote the JSON by hand, following the released schema, because the model card recommends a separate rewriting model and that model was not loaded. The `examples/relic-zero/concepts/` folder keeps both the JSON (`05_relic_zero.json`) and the sentence (`05_relic_zero_source.txt`), so you can compare them.

## The five concepts

![Five concepts side by side, one per row, with their scores](../site/media/01-five-concepts.jpg)

| # | Concept | Visual (25) | Gameplay (20) | Decomp (20) | Parallax (15) | Separability (10) | Animation (10) | Total |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 01 | Neon Exodus | 20 | 19 | 19 | 13 | 10 | 9 | 90 |
| 02 | Echoes of Aether | 24 | 14 | 14 | 15 | 8 | 9 | 84 |
| 03 | Lunar Protocol | 21 | 17 | 17 | 14 | 8 | 8 | 85 |
| 04 | Clockwork Rebellion | 22 | 19 | 17 | 13 | 10 | 10 | 91 |
| 05 | **Relic Zero** | 23 | 19 | 18 | 15 | 9 | 10 | **94** |

These scores are one reviewer's judgement against the weights above, not a measurement. Treat them as a checklist.

- **Neon Exodus** had the cleanest gameplay geometry, but its purple-on-purple palette put the distant and mid skylines close in value, which weakens parallax.
- **Echoes of Aether** had the most striking art, but its ground was not continuous, and its soft painterly edges made extraction harder.
- **Lunar Protocol** read as a photoreal 3D render more than a 2D game, and its back plain was drawn in perspective.
- **Clockwork Rebellion** was the richest in moving parts, but its copper-on-copper background made the depth planes hard to separate. It was the runner-up.
- **Relic Zero** had consistent 16-bit pixel art, five clearly separated planes, a continuous temple floor and three mossy platforms with gaps. It had two defects we accepted: the hero is drawn three-quarters from behind, not in profile, and the hero is about 22% of the image height, above the 15 to 20% target.

Those two defects matter later. The back view is why the hero needed new sprites (chapter 07).

## What we learned about writing the prompt

- **Make the value steps visible.** The scenes that scored lower on parallax had planes close in value. Give each plane its own dominant colour, for example pale sky, blue-grey mountains, green midground and warm gameplay floor.
- **Put the hero in one place.** Say where he stands (we used "about one quarter of the way across") and which way he faces. Concepts 01 and 05 put the hero about 22% from the left, facing right, which is what the brief asked for.
- **State what must not appear.** "No text, no HUD, no health bar" matters. One concept showed small fake interface glyphs on a screen. They were not readable text, but they could be cut out as false assets.
- **Ask for one continuous floor.** A broken floor creates gaps you did not choose, and the walkable line becomes guesswork.
- **Expect the hero to be too big.** Four of five concepts put the hero at 22 to 25% of the image height. If you need a smaller hero, say so in the sentence and in the JSON.

## Check before you generate

Read your prompt against this list before you spend ten minutes of GPU time:

1. Does it name four or more depth planes, in back-to-front order?
2. Is the camera described as strictly side-on?
3. Is there one continuous floor and at least two platforms with gaps?
4. Does it say where the hero stands and which way he faces?
5. Does it forbid text, HUD and watermarks?
6. Are the enemy and collectible positions named?

`python -m tools generate --help` takes the prompt as text with `--prompt`, or as a file with `--prompt-file`. The tool sends the whole file as the prompt and does not parse it, so pass the JSON itself, for example `--prompt-file examples/relic-zero/concepts/05_relic_zero.json`. Keep the JSON and the sentence in your project so the run can be reproduced.

> **What can go wrong.** Concept 02 had a floor that ended at about a third of the width, with clouds showing between two ledges. We did not regenerate it, because it was not a severe failure. But every gap you accept becomes a jump you must design around later. Decide early whether a gap is a feature.
