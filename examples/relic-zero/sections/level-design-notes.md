# RZ-L: Relic Zero world level (3 sections, one scroll)

Status: PROPOSED, data and validator only. No engine code was changed. Files:
- `game/levels/relic-zero-world.level.json`: the world level (world coordinates).
- `tools/validate.py`: validator (stdlib). Run: `python3 tools/validate.py`.
- Section 2 terrain: `examples/relic-zero/sections/section2/terrain.json`. Section 3 terrain: `examples/relic-zero/sections/section3/terrain.json`
  (re-measured 2026-12-09 15:38; the validator syncs against it and reports drift).

## 1. Chain of sections

World is 7680 x 1440. Section N spans `[offset_x, offset_x + 2560)`.

| sec | offset_x | ground_y | walkable content | enemies | relics | exit/gate |
|---|---|---|---|---|---|---|
| s1 Expedition ground | 0 | 1150 | 3 platforms (P1 834, P2 696, P3 836) | crawler, drone ((source repo, not shipped: game), unchanged) | 3 (gate) | gate at x 2395, requires 3 |
| s2 Waterfall ruins | 2560 | 1112 | causeway with a 131 px pit (world 3815..3945), platforms P1..P7 | drone over pit, drone over P4/P6, crawler on G2 | 2 (on P3 over the pit, on P6) | none |
| s3 Temple summit | 5120 | 1193 | ground GL, 10 stair treads T0..T9, floating PA (782) and PB (499), door terrace DA (1079) | crawler on GL, drone over PA/PB | 2 (on PA, on PB) | exit door x 7314..7572, requires 7 |

### Seams (how the sections join)
- **s1 -> s2 (rise 38 px, 1150 -> 1112):** the player walks off the section-1 floor. Bridge = `tuning.step_up_px = 40`: when grounded with no support, the sim snaps the player onto a surface whose top is at most 40 px above the foot, if it supports the centre. Without this rule the player walks into the seam and falls through. This is the only engine rule the seams need. The validator checks it.
- **s2 -> s3 (drop 81 px, 1112 -> 1193):** falls onto GL. No step needed. A 81 px fall covers 136 px horizontally, and the seam gap is 1 px.
- **Art seam:** each section's layers are drawn at `offset_x` and fade in over `seam_blend_px = 192` across the boundary (alpha ramp on the next section's layers). Section 1's painted floor ends at x 2560 and section 2's causeway starts there, so the ramp covers the tread-line mismatch.

### Physics limits (computed from `tuning`, mirroring `game/src/game/sim.js` step by step)
- Max jump rise, full hold: **364 px** (continuous v^2/2g is 378; the discrete sim is 364). Tap rise: 62 px.
- Run 640 px/s, full-hold running jump to the same level: 0.90 s air, **576 px** same-level reach.
- Support half-width 35 px (50 x 0.7): a surface is walkable from centre x in `[x0 - 35, x1 + 35]`.
- Walk-across gap limit: 70 px (`2 x 35`).

Every critical-path edge is inside these limits. The validator reports the margins:
- Tightest: `s1_ground -> s1_p1`, 87% of max rise (316 of 364).
- Stair jumps: 13 to 78% of max rise, gaps 0 to 15 px. The stair is a real climb, with 0 to 15 px horizontal gaps.
- Falls: `s1_p2 -> s1_p3` (drop 140), `s2_P6 -> s3_GL` (drop 633), `s3_PB -> s3_SF` (drop 565). These are free-fall edges.

## 2. Objective flow
1. **Section 1 (3 relics, gate):** collect the three crystals on P1, P2, P3. The third pickup unlocks `gate_s1` (barrier x 2395, y 0..1150). The barrier is a collider while locked. The gate is then a passage. It is not a win.
2. **Section 2 (2 relics, drones over the pit):** R4 sits on P3, above the pit. The player can drop into the pit, or jump onto P3 from P2 (the route the validator uses). R5 sits on the high P6 (y 560). Drones guard both.
3. **Section 3 (2 relics, stair climb):** climb T0 -> T1 -> T2, then jump onto PA (R6), then onto PB (R7). Fall off PB to SF, walk to SG, drop to DA, and enter the glowing door. The door requires all 7.

Total relics: 7 (`relic_total`). The gate needs 3; the exit needs 7. The exit is reachable only after all relics: relic hosts are on the critical path.

## 3. Enemies (reuse `crawler` and `drone` kinds and their tuning)
Telegraphs: drone alert 0.55 s (red badge when off-screen), dive, stun 1.5 s. Crawler wind-up 0.45 s (stop, crouch, purple core), then charge at 330 px/s.

- **s1 (unchanged from (source repo, not shipped: game)):** crawler patrol 1420..2330 on the floor; drone patrol 1150..1900, cruise 260.
- **s2 (3 new):**
  - `enemy_drone_s2_pit`: patrol 3560..4200, cruise 400, guards R4 over the pit.
  - `enemy_drone_s2_b`: patrol 4360..4860, cruise 400, over P4/P6.
  - `enemy_crawler_s2`: patrol 4260..5010 on G2 (floor). Starts 300+ px away from the seam landing.
- **s3 (2 new):**
  - `enemy_crawler_s3`: patrol 5740..5880 on GL, left of the stair. Starts 420 px from the P6 drop landing (the detect radius).
  - `enemy_drone_s3`: patrol 6100..6600, cruise 400, over PA/PB.
- Cruise 400 is deliberate. Drone bottom = 400 + 14 + 54 = 468, which is inside the default view (top 360) and above PB (499).
- No enemy sits in a landing zone or within a detect radius of a checkpoint on its own floor. The validator checks this. A known existing exception: the s1 drone's patrol ends 23 px from the P3 landing. That is (source repo, not shipped: game) behaviour, and the badge covers it.

## 4. Checkpoints and death
- Checkpoints at section starts: `cp_s1_start` (576, 1150), `cp_s2_start` (2710, 1112), `cp_s3_start` (5270, 1193). Each is 150 px inside its section, on the floor.
- Activation: grounded and `player.x >= cp.x`. Record the checkpoint.
- Death (hp 0) or pit fall: respawn at the last checkpoint with **hp = 3** (the "keep 3 hearts" rule). No lose screen. A pit fall still costs one heart (hp 3 -> 2, etc.); if that would reach 0, the respawn hp is 3.
- Relics persist. Enemies from the checkpoint's section onward reset to their spawn.
- Optional (not in the JSON; brief said section starts): add a checkpoint on G1 at world ~3760 before the pit. A pit fall currently walks back ~1100 px.

## 5. Schema extensions the engine must support
Fields are in `relic-zero-world.level.json`. Everything not listed here is unchanged from (source repo, not shipped: game.)

1. **World coordinates.** `world.w = 7680`, `bounds_x = [52, 7628]`, `camera.x_range = [0, 5760]`. The camera follow code is unchanged. Surfaces, relics, enemies, doors, and checkpoints are in world pixels. Each entity has a `section` field (the engine may ignore it).
2. **`sections[]`**: `{id, offset_x, w, source, asset_base, ground_y, seam_blend_px, layers[]}`.
   - The top-level `layers` moves into `sections[].layers`. Draw each section's layers at `offset_x`.
   - `asset_base`: `game_assets` (section 1, existing paths) or `repo_root` (sections 2/3). The asset loader must accept both, or the (source repo, not shipped: the level design notes) layers must be copied under the (source repo, not shipped: game) asset root.
   - Parallax: `sx = offset_x + x_local - (p * camX + (1 - p) * refX)`, where `refX = offset_x + 640`. For `p = 1`, this is just world minus camera.
   - Clip each section's layers to its span plus the seam blend.
3. **`tuning.step_up_px = 40`** (required). In the grounded branch of `updatePlayer`, if `supportAt` is null, find a surface with `foot - step_up_px <= s.y < foot` that supports the centre, and snap the foot to `s.y`.
4. **`doors[]`** replaces `door`:
   - `role`: `gate` or `exit`.
   - `gate` has `barrier {x0, x1, y0, y1}`. The barrier is a horizontal collider (the player box cannot cross it) until `collected >= requires`, then it is removed.
   - `exit`: win on overlap, grounded, collected >= requires (as today).
   - The renderer draws each door with its `glow_rect` and `layer_parallax`. The "locked" hint uses that door's `requires`.
   - `interact()` loops over doors. `state.doorOpen` becomes per door.
5. **`checkpoints[]` and `checkpoints_policy`**: see section 4. The `relic_total` field must equal `relics.length`, and `state.total` already uses that.
6. **Layer parallax rule (asset-side, not code):** any layer that carries collision geometry (`s2_z2`, `s2_z3`, `s2_z4`, `s3_z1`, `s3_z3`, `s3_z4`, and the s3 ground layers) MUST have `parallax = 1.0`. Otherwise the drawn platforms drift off the collision.
7. **Test fixtures:** (source repo, not shipped: game) unit tests load `game/levels/relic-zero.level.json` directly, so they keep passing. Any test that uses the world level needs the loader above.

Not needed: changes to `physics.js`, to the stomp/hurt rules, or to the drone and crawler logic. Their tuning is reused as is.

## 6. First-time playthrough estimate
- **Calibration:** the same reachability and route estimator gives **4.6 s** for the (source repo, not shipped: game) single-screen route. The RC2 report measured the scripted route at **10.1 to 14 s**. The scale factor is therefore about **2.2 to 3x** for a near-optimal run.
- **Estimator on the world:** s1 6.6 s, s2 8.2 s, s3 9.7 s, total about 21 to 25 s of pure route time. The validator's combined-path figure is 20.7 s.
- **Scripted-optimal world run:** 21 s x 2.2 to 3 = **about 46 to 63 s**.
- **First-time human:** about 1.3 to 1.6x the scripted run (exploration, misjudged jumps, drone dives), so I estimate **60 to 90 s, median about 70 s**. This is reasoning, not a measurement. Reasons:
  - s1 (relic hunt, gate, one drone and one crawler): 15 to 25 s.
  - s2 (pit choice, two drone dives, crawler): 15 to 25 s.
  - s3 (10-tread stair, 3 long jumps, two falls, door): 20 to 30 s.
  - One death (~10 s with the walk back) is plausible for a first run; checkpoints cap it.
- **Risk:** the upper end is close to 90 s. It would go over if the stair takes several attempts. Mitigations: checkpoints, the stair treads' 0 to 15 px gaps, and drone telegraphs. Measure with a human-proxy run after the engine change, not with the route bot alone.

## 7. Validator output (run on this JSON)
```
physics (sim.js mirror, DT=1/60): max jump rise 364px (full hold), tap rise 62px, run 640 px/s,
air time to same height 0.90s -> max same-level reach 576px; support half-width 35px; step_up 40px
schema: 3 sections, 32 surfaces, 7 relics, 7 enemies, 2 doors, 3 checkpoints
terrain sync: all 9 s2 surfaces and all 19 s3 surfaces match terrain.json + offset (0 px drift)
door s3 sync: x 7314..7572 vs terrain 7314..7572; threshold 1079 vs 1079
critical path: 18 surfaces, 17 edges, all reachable (jump 11, fall 3, jump_down 2, step 1); gate crossed with 3/3 relics
tightest critical edge: s1_ground -> s1_p1, 87% of max rise
relics: 7/7 collectible from their hosts (43 px above host)
enemies: all patrols inside their floor; drone bodies clear surfaces
scripted-route time (lower bound): ~21 s
WARN  blind landing risk: enemy_orb_drone patrol [1150,1900] is 23px from landing on s1_p3 (detect 230px)
SUMMARY: 0 error(s), 1 warning(s)   (exit 0)
```

The full run output is in the transcript of this task. It also lists every edge and its margin.

## 8. Open items and discrepancies
- **Section 1 ground:** the (source repo, not shipped: game) level measures **1150**. The (source repo, not shipped: the level design notes) notes quote 1130 (0.785 x 1440). This design uses 1150 (the measured value in the level file). Section 2's 1112 seam is therefore a 38 px rise.
- **Section 3 re-measured mid-task:** the old file (ground 1174, 4 treads, 2 floating slabs) was replaced with the 15:38 version (ground 1193, 10 treads, PA/PB, door threshold 1079). The world JSON was updated against the new file. If section 3 is re-measured again, edit the `S3_LOCAL` values in the JSON, then run the validator. It prints a DRIFT line for each changed surface. The `door` top (590) is still a visual estimate.
- **DR** (the right-hand ledge, x 2462..2560) is low confidence in the terrain file. It is not on the critical path.
- **Relic sprites:** only three exist, so R4 to R7 reuse them. Cosmetic.
- **Layers:** sections 2 and 3 use the (source repo, not shipped: the level design notes) layer PNGs (2560x1440, 5 layers each). Their alignment to the terrain has not been checked by eye in the engine. Do that check before a playtest.
- **Exit door geometry** is provisional (see the `provisional` field).
