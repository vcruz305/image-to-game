# REVIEW: "Pull back" (HF-2), against SPEC.md

Render: `(delivery render, not shipped)` (delivery, silent, 1920x1080, 30 fps, 43.4 s / 1302 frames).
Measurements: `SPEC_MEASURED.json` (written by `tools/prep.py`). Snapshots: `(snapshot folder, not shipped)`.
Contact sheet: `<scratch>`.

## HF-4: parallax slide tray + text fixes (render: `(delivery render, not shipped)`)

Backup of the HF-3 state: `<scratch>` (compositions).

- **P0 S3 parallax slide tray (replaces the isometric stack).** Perspective 2400 px, perspective-origin 50% 45%. Rig (rotation + scale 0.5) centred on screen (1010, 720). 6.20-6.90 image1 tilts to rotateY -52, rotateX 6, scale 0.5. 6.90 swap to 6 planes (sky, mountains, ruins, terrain, foreground, sprites) with a 3 px #FFF6E8 outline at 70%; no shadow plane. Separation 6.95-7.81 in pairs from the centre outwards (0.08 s apart, power4.out 0.7 s). Sprite lift 8.30-8.90 (+250 Z x factor, y -60, back.out 1.4). Orbit 8.90-10.70, rotateY -52 to -44, linear. Collapse 10.70-11.40 to the S4 left-third slot (centre 320, 540), amber 11.00-11.40.
- **Z scale factor: 0.60** (`ZF` in s3.html; every Z value is SPEC x 0.60). Measured in a standalone browser harness (projected corners, full timeline 6.95-11.40). 0.62 left the sprite plane at x 84 during the orbit (10.7 s); 0.60 gives a union of x 107..1761 (safe box 96..1824).
- **Deviation: stack centre (1010, 640) -> (1010, 720).** At 8.0 s the sprite top-right corner (862, 242) and its label sat inside the title block (x 96..957, y 96..276). Moving down 80 px clears them; x is unchanged. The bottom corners of the lowest sheets now run ~45 px below the frame edge (cropped, not visible as edges).
- **Deviation: sheet order on screen is reversed from the note.** With rotateY -52 and +Z toward the viewer, the nearest sheet (sprites) lands on the LEFT and the farthest (sky) on the RIGHT. The labels follow the on-screen order (left to right: 7 sprites, foreground, terrain, ruins, mountains, sky). Flipping the order would need rotateY +52 (mirrors the tilt) or reversed Z values (puts the opaque sky in front of the others). Not changed; decision for the lead.
- **Labels** (8.0 pose, centred above each top-edge centre, 24 px gap, Inter 700 38 px, measured via projected markers). Edge centre -> label box (left, top), box width 420, centred text:
  - sky (1393, 505) -> (1183, 443)
  - mountains (1259, 485) -> (1049, 423)
  - ruins (1112, 464) -> (902, 402)
  - terrain (947, 439) -> (737, 377)
  - foreground (764, 412) -> (554, 350)
  - 7 sprites (556, 381) -> (346, 319), amber
  - E3 entrance 7.70 + 0.06 s steps. Fates from the 10.6 s drift (vs 8.0): sky (51 px), mountains (31 px): fade 8.85. Sprite label: fade at 8.30, since the lift carries it up into the title block (measured). Ruins (13 px), terrain (7 px), foreground (25 px): stay through the orbit, fade 10.70.
- **Title clearance:** the sprite plane top corner is ~16 px below the title glyphs at 8.7 s (closest point), not touching. The title itself was not moved.
- **P1 S5 hero/title:** line is two lines, "MING DREW" / "HIS MOVES TOO" ("MOVES" amber), top 96 (80 px). Hero left 260.8 -> 950.8 px: feet x = 950.8 + 208 x 2.4 = 1450 (display scale unchanged, jump unchanged). At 16.4 s the nearest hero pixel is ~230 px from the "TOO" letters.
- **P1 S7 "THEN I PLAYED IT.":** bottom-left, left 96, bottom 96 (bottom edge y 984). Same entrance and exit. Clear of the objective banner and HUD at 19.0 s.
- **P1 S1/S2 hook lines:** S1 line top 96 -> 160; S2 lines top 160 (line 1) and 270 (line 2). Clear of the hearts, the relic counter and the objective banner at 0.0 s (14-20 px). **OPEN at 2.0 s:** the game's own pickup popup ("Relic 1 / 7", dark box, x ~815-1105, y ~172-240) is on screen from film 1.8 to 3.1 s (hook footage), and "GAME" (x ~800-1105) sits on top of it. The popup is in the game's footage, not a layer. Options for the lead: line 1 at top ~250 (clears the popup, still below the HUD), or exit the S1 line before 1.8 s. Not changed (the note gave 160).

Checks: `lint` 0 errors, 4 warnings (timeline_track_too_dense on s2, s4, s5, s8; kept). `check --json`: ok, 0 errors, 0 layout warnings; info only (S5 ground container_overflow, intentional scroll). Craft warnings as in HF-3 (film_silent, line_unread x3, SPEC timing).

Snapshots (vision, full res): `(snapshot folder, not shipped)` (0, 2.0, 6.6, 7.4, 8.0, 8.7, 9.8, 10.6, 11.2, 16.4, 19.0, 20.3 viewed; 15.4 written, not viewed). Measurement harness: `<scratch>` (not part of the project).

Not done: `preview --background` (not on the allowed CLI list for this run); no audio (silent by decision).

## HF-3: review notes applied (render: `(delivery render, not shipped)`)

Backup of the HF-2 state: `<scratch>` (compositions, tools, this file).

- **P0 S3 isometric stack.** Tilt 6.20-6.90 to rotateX 56 / rotateZ -36 / scale 0.50 with perspective 2600. Separation 6.95-7.97 (stagger 0.08, power4.out 0.7). Each sheet has a 4 px #FFF6E8 outline at 60% and a #000 25% hard shadow at translateZ -6 (offset 14,14 px so the edge reads). Sprites are one plane (7 sprites). Lift 8.30-8.90 (back.out 1.4). Orbit 8.90-10.70 rotateZ -36 to -28, linear. Collapse at 10.85-11.40 as before. Ground: sky_bg blur 24, brightness 1.0 (prep.py), plus #1A120C at 35%.
  - **Deviation: Z values x K (K = 0.50).** In this renderer the rig scale shrinks the sheets but not translateZ, so the SPEC Z values lifted the stack about 2x too far and the top went off the frame. Z targets are now SPEC x 0.5 (sheet spacing 85/170/255/340/425 px, sprites 425 -> 575).
  - **Deviation: stack centre (1180,600) -> (1360,610)** (rig x 400, y 70). Moved right/down so the text block clears most of the stack. Overlap is reduced, not zero: the lifted sprites come within ~0-20 px of "IT" and "SPRITES" at 8.6-8.9.
- **Labels: deviation from "right of the corner".** At this geometry the right-hand corners sit at x 1773-1918 (sky sheet touches the frame edge), so 38 px labels would run off-frame. Labels sit LEFT of each sheet's left-hand corner (8.0 pose, measured on a colour-outlined diagnostic copy): sky (896,568) right edge, mountains (933,895), ruins (850,761), terrain (877,850), foreground (826,806), 7 sprites (653,486) riding the lift to (567,379). They fade out at 8.85, before the orbit (left corners move up to ~195 px during the orbit, so they cannot stay put). The four lower labels are tightly stacked; association is by order, not by a clear gap.
- **P1 copy case:** the `sc` class forced sentence case; removed. Lines are uppercase: "MING LAYER SPLIT IT" / "5 LAYERS + 7 SPRITES" ("7 SPRITES" amber); "3 IMAGES. 1 LEVEL."; "MING DREW HIS MOVES TOO" ("MOVES" amber). End-card question is uppercase too (SPEC has it in caps). Captions stay sentence case.
- **P1 S4 underline:** top 744 (strip bottom 720 + 24), 6 px #1A120C, from x 0 to 1920. Label "7,680 px wide" Inter 700 38 px, right 96 (x 1824), top 762. **Bug fixed:** the line's clip ended at 13.60, so it vanished before the zoom. Clip now ends at 14.00. Verified at 13.6: dark pixels span x 0-1919.
- **P1 S4 -> S5 zoom:** scale 14 about the explorer's strip centre (132,247 = image1 px 528,988) plus translate (828,-67) so his centre lands on frame centre, 14.00-14.40, power3.in. He is 327 px tall in image1, so 14x gives ~1144 px and fills the frame vertically by 14.40. The duration is 0.40 s, not 0.45 s, so the fill happens by 14.40 as the lead asked. Cut to S5 at 14.45 is unchanged.
- **P1 end card:** question Archivo Black 120 px, line-height 1.05, **letter-spacing -0.03em** (deviation: at 0 spacing "TURN INTO A GAME NEXT?" measured ~1790 px, over the 1728 max; now x 105-1815). Credit Inter 700 34 px, width 1728, wraps to two centred lines. Red ground unchanged.
- **P2 S2 caption:** Inter 700 40 px (inline style), x 96, bottom ~1014.

Checks: `lint` 0 errors, 4 warnings (timeline_track_too_dense on s2, s4, s5, s8, kept). `check`: 0 errors, 0 warnings, info only.

Snapshots (vision, full res): `<scratch>` (6.6, 7.4, 8.0, 8.6, 9.6, 10.9, 11.3, 13.2, 14.10, 14.30, 14.42, 15.2, 42.0), plus `snap5/` (4.6, 13.6, 42.0 after the tracking fix) and `snap6/` (13.6 after the clip fix).

Remaining after HF-3: the S3 labels are fixed-position and gone after 8.85; the stack's top sprite corner still touches the frame top during the lift (~0-20 px); the 0.4 s S4 zoom is a fast cut into the hero.

## Creative calls and deviations (the spec is wrong about the footage in these places)

- **T0 = 1.633 s, not 1.8–2.1 s.** The title panel is removed at footage frame 49 (largest luminance jump in frames 40–70; the panel is over the game from frame 34).
- **The camera is not at the left edge at F.** Matching shows the game is a 1920x1080 window of the painting (k = 1.5 image px per screen px, not 1.0). At F = T0+3.0 (frame 139) the window is at x0=796, y0=223, which runs into image2 at x>2560. So S2 uses a 3-image strip crop (`assets/bake/pull.png`), not image1 alone. Residual: NCC 0.756; mean abs diff 24.9/255 (HUD rows masked).
- **F = frame 139** (the S1 hard freeze at film 3.00, as the SPEC's timing implies). The match is not clean on the right third: the game draws a dark gate column there, which the painting does not have.
- **Seams:** camera centre crosses image1|image2 at 6.40 s and image2|image3 at 16.93 s (camera track, NCC on the strip).
- **Events by eye (low confidence, not measured):** gate lift 7.40 s, temple door 25.30 s, win panel 28.00 s.
- **Length 43.374 s** (root `data-duration`), not ~44.0: S7 is 21.474 s after the measured events, S8 3.4 s.
- **Ground behind the S3 stack:** sky_bg is z0+z1 over a blurred flatten of image1 (the RGBA layers leave a void at the bottom). Blur 18 and brightness 0.65 are applied as the SPEC says.
- **S4 to S5 is a cut**, not a continuous zoom: the 14x explorer plate ends at 14.45 and the ground layers start with the hero's arrival.
- **S3 to S4 swap:** the layered stack collapses into the S4 slot, then S4 shows the flat original. The two look close but are not pixel-identical.
- **S6 whip:** I did not install-and-use the registry `whip-pan` block (it is a standalone blueprint demo, not a footage transition). The whip is a horizontal 0.30 s move with blur on the freeze still. `whip-pan.html` was removed as unused.
- **S8 grid wipe:** the registry `grid-pixelate-wipe` component's cell approach (16x9, scale 0→1 from centre, 0.6 s) is inlined in `s8.html`, cell colour red. The component file is installed but unused.
- **Library:** `index.html` loads `assets/gsap.min.js` (local) instead of the CDN, so the render is offline.
- **Hook frame 0:** the title panel showed at frame 0 in the first render because the video had not seeked to media-start. Fixed with `assets/hook_T0.mp4` (footage trimmed from 1.6333 s, 90 frames, no sound); S1 plays it from 0.

## Fix pass after review (final render)

- Frame 0: S1 plays `assets/hook_T0.mp4` (trimmed from 1.6333 s). Title panel gone at 0.0; the sheet shows gameplay + THIS WHOLE GAME.
- 16.4 black blob: it was in the source sky layer `z0_sky.png` (lower-left), used as the S5 base. S5 now uses `assets/bake/sky_s5.png` (blob keyed out over the blurred painting). The z2 ruins blob is also keyed in prep.py. Confirmed gone on the 16.4 frame.
- S7 line is now `THEN I PLAYED IT.` in caps (PLAYED amber).
- End card: question is Archivo Black 84 px, two lines (CSS unchanged); credit 30 px. The thumbnail made it look small; no size change.

## What was measured vs only looked at

- Measured: T0 (frame diff), F match (NCC + full-res mean abs diff), camera track for all frames (NCC on the strip), seam crossings, the S7 speed-lane arithmetic.
- Looked at (vision only): the gate, temple door, win panel times; every QA snapshot; the render contact sheet.
- Not checked: any audio (silent by decision); the phone sheet at 360 px (not produced); the delivery render was not played back in the Studio preview.

## Checks

- `lint`: 0 errors, 4 warnings: `timeline_track_too_dense` on s2, s4, s5, s8 (kept on purpose: one scene per file, as asked).
- `check --json` (before the last fixes): runtime ok, motion ok, audio info only. Layout had 6 `text_occluded` errors on the S3 stack labels; I marked those labels `data-layout-allow-occlusion` as intentional 3D layering. Contrast warning: THIS WHOLE GAME at 2.7:1 on the bright sky (ink as the SPEC requires; hard shadow applied). Craft warnings: `film_silent` (expected), `line_unread` on the S2 caption (1.35 s, SPEC timing), "7,680 px wide" (0.6 s, SPEC timing), closing credit (~2.0 s, the SPEC minimum), `text_below_floor` on S3 labels (30 px, scaled by perspective in 3D).

## Weakest shots and what I would change

1. S2 match: the dark gate column in the right third of the freeze. Would change: re-measure with the gate masked, or move the match to a frame where the gate is not in view.
2. S3 labels: 30 px in perspective reads small (the "sky"/"sprites" labels are the smallest). Would enlarge to 40 px and keep the hard shadow.
3. S4→S5 cut: a 2-frame plate of the explorer zoom would carry the motion across the cut.
4. Gate and door times are by eye: measure them with a frame diff on the gate sprite before trusting the S7 speed lanes.
5. Caption timing (S2 and "7,680 px wide") is under the reading floor by SPEC; I kept the SPEC timing.

## Remaining P0/P1

- P1: S2 match right third (gate column), see 1.
- P1: S6 and S4 transitions are not the registry blocks (see deviations).
- P2: S3 labels small in 3D; contrast on THIS WHOLE GAME at 2.7:1 (SPEC-mandated ink).
