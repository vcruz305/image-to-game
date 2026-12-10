# SPEC: "Pull back" (storyline A)

GOAL:   a stranger on X watches the game, then realises the whole game was one AI image pulled apart, and replies
        with an image they want turned into a game.
OUTPUT: HyperFrames, 1920 x 1080, 30 fps, data-motion-blur="on" on the root.
TIME:   ~44.0 s = ~1320 frames (final length follows the measured footage events; never pad).
SOUND:  SILENT (Victor's decision). No audio elements. `film_silent` warning is expected and kept on purpose.

## LOOK
- Medium: the game's own pixel world. Every shot's ground is a real Ming image, layer or game frame. No empty void.
  Exceptions with a cause: S4 amber colour flood (#F2A93B), S8 red flood (#D8352A).
- Ink: #FFF6E8 (warm white) for words over pictures, with a HARD pixel drop shadow `4px 4px 0 #1A120C`
  (no blur, no glow). On the amber ground ink is #1A120C, no shadow.
- Accent: amber #F2A93B on ONE word per shot (the meaning word). Red #D8352A only in the end card.
- Display: Archivo Black, 96 px (8.9% of height) for hook/return lines, 80 px for chapter lines, tracking -1%,
  uppercase for S1/S2/S6 lines only. Body: Inter 700, 34 px (credits 30 px), sentence case.
- Title-safe: text inside x 96..1824, y 54..1026. Home position of every chapter line: left x=96, top y=96.
- Pixel art images: `image-rendering: auto` (the frames are not on an integer grid; pixelated makes them jaggy).
- Prepared images only: any blur/darken of a background is baked into a PNG by `tools/prep.py` (PIL), never a CSS
  filter on footage (contract rule 11). CSS `filter: blur()` is allowed only as the short transition blur on stills
  and text listed below.

## OBJECTS (all real, from the repo; copy into assets/ with tools/prep.py)
- footage: <scratch> (1280x720, 30 fps, silent). T0 = first frame where the
  game's title panel is fully gone (between 1.8 and 2.1 s; MEASURE it frame by frame).
- image1: examples/relic-zero/relic-zero-original.png (2560x1440) = the one Ming Image 0.2 Design picture.
- layers of image1 (2560x1440 RGBA, back to front): assets/scene1/layers/z0_sky, z1_far_mountains,
  z2_midground_ruins, z3_terrain, z9_foreground.
- sprites of image1 at their original positions (2560x1440 RGBA): assets/sprites/registered/
  {player_explorer,enemy_orb_drone,enemy_crawler,relic_crystal_1,relic_crystal_2,relic_crystal_3,artifact_ring}_fullcanvas.png
- image2, image3: examples/relic-zero/sections/section2/source.png, examples/relic-zero/sections/section3/source.png (2560x1440).
- hero frames (326x344 RGBA, feet at x=208,y=337, facing right): examples/relic-zero/hero/frames/
  run_00..07, jump_00..03, fall_00..01, land_00..02.
- prep.py also writes: sky_bg.png = z0_sky + z1 composited, scaled to 1920x1080, Gaussian blur 18 px, brightness 0.65
  (ground for S3); freeze.png = the footage frame at F (below) at 1920x1080; win.png = the last footage frame.

## MATCH (measure before building S2)
Pick F = a footage time in [T0+2.6, T0+3.4] where the hero is mid-air and the camera is still at the left edge of
image1 (no scroll yet). Find the rectangle (x0, y0, w, h) of image1 that the game frame at F shows: brute-force
search with numpy on 1/4-scale greyscale images, scale k in 0.90..1.10 step 0.01 (game shows ~1280 world px across
1280 screen px) and offsets on a 4 px grid, minimising mean abs difference with the HUD rows (top 90 px) masked;
then refine at full scale +-4 px. Record x0, y0, w, h and the residual in SPEC_MEASURED.json. In the film the
original image is placed so that this rectangle exactly covers 0..1920 x 0..1080. Snapshot 3.25 s must show no jump
of the terrain/ruins edges between the frozen game frame and the image (only HUD, game sprites and painted
characters change).

## MOTION
- Arrivals: expo.out / power4.out. Camera moves and floods: power2.inOut. Zoom-through and exits: power3.in.
- Springs (sprites lifting, hero landing): back.out(1.4); never on opacity.
- Text entrances, rotated through the film (never fade+slide-up):
  E1 per word: blur 6px->0 + opacity 0->1 in 0.13 s, 0.067 s apart, no translate.
  E2 whole line: blur 8px->0 in 0.18 s.
  E3 per word colour: #8A8A8A -> ink, 0.08 s apart, no move.
- Text exits: blur-out + fade 0.15 s, word by word 0.04 s apart. Landed text is dead still.
- Transitions (5 kinds, each caused by the picture): freeze, match dissolve (same world), zoom-through an object,
  whip-pan (registry `whip-pan`), grid pixelate wipe (registry `grid-pixelate-wipe`) for the end.
- Secondary moves travel 50-70% of the hero move and start 0.1-0.2 s after it. Something new every 2-4 s.

## SHOTS (film time; frames at 30 fps)
S1 HOOK 0.00-3.00 [0-90]
  footage T0..T0+3.0 at 1.0x, full frame. Line "THIS WHOLE GAME" at home position, 96 px, ALREADY LANDED at frame 0
  (frame 0 is the thumbnail: real gameplay + the line). "GAME" in amber.
S2 PULL BACK 3.00-6.20 [90-186]
  3.00 hard freeze on F (freeze.png). 3.10-3.40 match dissolve to image1 placed on the MATCH rectangle
  (opacity crossfade 0.30 s power2.inOut; nothing else moves): HUD and game sprites vanish, the painted characters
  appear where Ming painted them. 3.45-4.45 camera pulls back from the match rectangle to image1 fitted to 1920x1080
  (power2.inOut, 1.0 s). 4.10 second line "WAS ONE IMAGE." under the first (y=96+110), E2, "IMAGE" amber.
  4.60 caption bottom-left (x=96, baseline y=1000): "Ming Image 0.2 Design · one 2560 x 1440 picture", Inter 700
  34 px, E3. 5.95-6.15 all text exits.
S3 SPLIT 6.20-11.40 [186-342]
  Stage: perspective 2200 px on a wrapper; ground = sky_bg.png (fades in behind as the plane shrinks).
  6.20-6.90 image1 plane: scale 1 -> 0.60, rotateX 0 -> 14deg, rotateY 0 -> -30deg, power2.inOut 0.7 s.
  6.90 swap (same frame, identical look) to the stack: 5 layer planes + 1 sprite plane holding the 7 registered
  sprites, all at translateZ 0.
  6.95-7.85 planes separate on Z: z0 -420, z1 -210, z2 0, z3 +210, z9 +420, sprites +420, stagger 0.08 s back to
  front, power4.out 0.7 s each.
  7.20 chapter line top-left (80 px, E1): "MING LAYER SPLIT IT" / second line 7.45 "5 layers + 7 sprites",
  "7 sprites" amber.
  7.70 labels on the left edge of each plane (Inter 700 30 px, hard shadow, E3, 0.06 s apart): sky, mountains,
  ruins, terrain, foreground.
  8.30-8.90 the 7 sprites lift off their plane toward camera: each sprite on its own plane, translateZ +420 -> +680
  and y -40, back.out(1.4) 0.5 s, stagger 0.06 s (player, drone, crawler, crystals, ring). Label "sprites" at 8.7.
  8.90-10.70 slow orbit of the whole stack: rotateY -30 -> -20deg, linear (5.5 deg/s); nothing else moves.
  10.40-10.55 text exits. 10.70-11.40 collapse: all Z -> 0, rotations -> 0, sprites back into place, stack scales to
  exactly the left third slot of S4 (x 0..640, y 360..720), power3.in 0.55 s. 11.00-11.40 the ground floods to amber
  #F2A93B (power2.inOut 0.4 s) behind it.
S4 ONE LEVEL 11.40-14.45 [342-434]
  11.45 image2 whips in from x=1920 to its slot (640..1280, y 360..720), power4.out 0.25 s, motion blur on.
  11.70 image3 the same into 1280..1920. The three now read as one 7680 px strip.
  11.95 line above the strip at x=96, y=200 (80 px, ink #1A120C, E1): "3 IMAGES. 1 LEVEL."
  12.40-13.60 an ink line 6 px draws under the strip from x=0 to 1920 (power2.inOut 1.2 s); 13.40 its label
  "7,680 px wide" (Inter 700 34 px, E3) at its right end.
  13.85-14.00 text exits. 14.00-14.45 zoom through the painted explorer in image1 (his centre in the strip): the strip
  scales about that point to ~14x in 0.45 s power3.in, motion blur on; the explorer's pixels fill the frame.
S5 HERO 14.45-18.20 [434-546]
  Ground: image1 z0 sky static + z2 ruins scrolling left at 300 px/s + z3 terrain scrolling left at 900 px/s
  (both tiled/wrapped seamlessly or long enough; linear, constant speed is the point). Hero = stacked <img> frames,
  displayed 2.4x (feet at x=760, y=930), only one visible at a time via tl.set on children.
  14.45 hero arrives from the zoom: scale 1.15 -> 1, blur 8 -> 0 px in 0.13 s.
  run_00..07 at 12 fps until 15.80; jump_00..03 15.80-16.40 while y rises 180 px (power2.out); fall_00..01
  16.40-16.95 while y returns (power2.in); land_00..02 16.95-17.20; run again 17.20-17.80.
  14.90 chapter line (80 px, E2): "MING DREW HIS MOVES TOO", "MOVES" amber.
  15.50 caption bottom-left (Inter 700 34 px, E3): "28 frames · run, jump, fall, land, hurt, win".
  17.65-17.80 text exits. 17.80-18.20 terrain stops; hero runs out to the right (x +1300, power3.in 0.40 s).
S6 RETURN 18.20-18.50 [546-555]
  registry `whip-pan` (0.30 s, horizontal) into the footage resumed at F (the frame the hook froze on).
S7 PLAY 18.50-~40.6 [555-~1218]
  footage from F to the end of the win panel, speed lanes (data-automation rate; MEASURE the event times first):
  1.0x from F to 1 s after the gate lifts; 1.6x through the rest of image2 until 1.5 s before the image3 seam;
  1.0x across the seam into image3 for 2.5 s; 1.5x until 2 s before the temple door; 1.0x through the door and the
  win panel (hold 1.5 s of it).
  18.60 line at home position (96 px, E1): "THEN I PLAYED IT." ("PLAYED" amber), exits 20.10.
  Captions bottom-left (Inter 700 44 px, hard shadow, E2, hold 1.4 s, exit blur): "image 2 of 3" when the camera
  crosses the image1/image2 seam; "image 3 of 3" at the image2/image3 seam. No other text over gameplay.
S8 END ~40.6-~44.0 [~1218-~1320]
  registry `grid-pixelate-wipe` (0.6 s) from the last win frame to a red #D8352A flood.
  +0.6 s centred two lines (Archivo Black 84 px, #FFF6E8, no shadow, E1): "WHAT IMAGE SHOULD I" / "TURN INTO A GAME
  NEXT?"; +1.4 s credit under it (Inter 700 30 px, #FFE3D0, E3): "Images: Ming Image 0.2 Design + Ming Layer, run
  locally on one NVIDIA DGX Spark. Game code: an AI coding agent." Hold the last line >= 2.0 s; end.

## BANNED
Default list (spec.md): dark/navy void with floating elements, glow/bloom/neon/flares/particles, purple/blue/mesh
gradients, glass cards, cream paper + serif + mono caps labels + pills/chips, everything centred (except the end
card), everything fading and sliding up, text that moves while read, corner labels/frame borders/HUD decoration,
three cards in a row, a title over a dimmed screenshot, the logo docked in a corner.
This film also bans: glow on relics or text; showing the poses as a row of cards (the hero acts them instead);
crossfades between different worlds (only S2's match dissolve, which is the same world); the same entrance twice in a
row; CSS filters on footage; any claim that Ming wrote the game code; "Introducing", "seamless", "in seconds".

## QA (snapshot --at these and LOOK; write findings into REVIEW.md as P0/P1/P2 lines)
0.00 thumbnail: gameplay + THIS WHOLE GAME readable. 3.05 / 3.25 / 3.45: no terrain jump across the match.
4.70 full image + both lines + caption. 7.90 stack separated, 5 labels readable. 9.0 sprites lifted.
11.30 collapse into the slot over amber. 12.2 three images + line. 14.30 zoom-through mid. 15.2 hero running + line.
16.4 top of jump. 18.35 whip. 19.0 THEN I PLAYED IT. both seam captions. end card +1.6 s.
Also: phone sheet (360 px) - every line readable; check --json clean (film_silent is expected if no sound).

## SOUND
Silent by decision. The pictures and type carry every beat.
