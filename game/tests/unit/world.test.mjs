// Unit tests for the three-section world: step-up, gate barrier, checkpoint respawn, camera clamp, and
// level normalization (classic levels must keep loading unchanged).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim } from '../../src/game/sim.js';
import { stepUpAt } from '../../src/game/physics.js';
import { normalizeLevel, sectionIndexAt } from '../../src/game/level.js';
import { loadLevel, input, startSim, run, IDLE } from './_helpers.mjs';
import { createWorldRouteDriver } from '../route_world.mjs';

const PHASE4 = new URL('../../', import.meta.url);
const loadWorld = () => JSON.parse(readFileSync(new URL('levels/relic-zero-world.level.json', PHASE4), 'utf8'));

// Plays the world route until `pred(snapshot)` holds or the frame budget runs out. Returns the sim.
function playUntil(pred, maxFrames = 60 * 40) {
  const level = loadWorld();
  const { sim } = startSim(level);
  const drv = createWorldRouteDriver();
  let prevJump = false;
  for (let f = 0; f < maxFrames; f++) {
    const s = sim.snapshot();
    if (pred(s)) return sim;
    if (s.mode === 'won' || s.mode === 'lost') break;
    const k = drv.next(s);
    if (!k) break;
    const jump = !!k.jump;
    sim.step(input({ left: k.left, right: k.right, jump }, { jump: jump && !prevJump }));
    prevJump = jump;
    sim.drainEvents();
  }
  return sim;
}

test('stepUpAt: finds a surface up to maxUp above the feet, not above it', () => {
  const surfaces = [
    { y: 1000, x0: 0, x1: 500, id: 'low' },
    { y: 1100, x0: 0, x1: 500, id: 'feet' },
  ];
  // feet at 1100: a surface 40 px above (top 1060) is reachable, one 41+ px above is not
  const near = [{ y: 1060, x0: 0, x1: 500, id: 'step' }];
  assert.equal(stepUpAt(near, 250, 1100, 40, 20, 0.5)?.id, 'step');
  const far = [{ y: 1050, x0: 0, x1: 500, id: 'too_high' }];
  assert.equal(stepUpAt(far, 250, 1100, 40, 20, 0.5), null);
  // maxUp 0 disables step-up entirely (legacy levels have no tuning.step_up_px)
  assert.equal(stepUpAt(near, 250, 1100, 0, 20, 0.5), null);
  // a surface that is level with or below the feet is not a step
  assert.equal(stepUpAt(surfaces.slice(1), 250, 1100, 40, 20, 0.5), null);
});

test('world: the player walks onto G1 by stepping up over the seam', () => {
  // G1 (y 1112) is 38 px above the S2 entry ground (y 1150): reachable only with step-up
  const level = normalizeLevel(loadWorld());
  assert.equal(level.tuning.step_up_px, 40);
  const sim = playUntil((s) => s.section === 's2' && s.player.onGround && s.player.y === 1112);
  const s = sim.snapshot();
  assert.equal(s.player.y, 1112, 'player should stand on G1 top');
  assert.ok(s.player.x >= 2560, 'player is past the section seam');
});

test('gate barrier stops the player until the gate unlocks', () => {
  const level = loadWorld();
  const { sim } = startSim(level);
  // walk right from the spawn with no relics: the barrier at x0 = 2395 must hold the player
  run(sim, 60 * 25, (s) => (s.mode === 'play' ? input({ right: true }) : IDLE));
  const s = sim.snapshot();
  assert.equal(s.doors.find((d) => d.id === 'gate_s1').open, false);
  assert.ok(s.player.x < 2395 - 10, `barrier should hold the player, got x=${s.player.x}`);
});

test('gate opens after 3 relics and the barrier lifts (collision removed)', () => {
  const sim = playUntil((s) => s.doors.find((d) => d.id === 'gate_s1').open);
  const s = sim.snapshot();
  assert.equal(s.doors.find((d) => d.id === 'gate_s1').open, true);
  assert.ok(s.relics.collected >= 3, 'gate needs 3 relics');
  // the exit door stays locked until all 7 relics are collected
  assert.equal(s.doors.find((d) => d.id === 'temple_door').open, false);
});

test('checkpoint: pit fall respawns at the last checkpoint, keeps relics, refills hearts', () => {
  const sim = playUntil((s) => s.checkpoint === 'cp_s2_start' && s.relics.collected >= 3);
  const before = sim.snapshot();
  assert.equal(before.checkpoint, 'cp_s2_start');
  const relics = before.relics.collected;
  const hpBefore = before.player.hp;
  // drop the player into a pit below the world floor
  sim.state.player.y = 2400;
  sim.step(input());
  const ev = sim.drainEvents();
  const r = ev.find((e) => e.type === 'respawn');
  assert.ok(r, 'a respawn event is emitted');
  assert.equal(r.id, 'cp_s2_start');
  const after = sim.snapshot();
  assert.equal(after.relics.collected, relics, 'relics are kept');
  // DESIGN: a pit fall costs one heart; hearts refill to 3 only when that would reach 0
  assert.equal(after.player.hp, hpBefore - 1, 'a pit fall costs one heart');
  assert.ok(Math.abs(after.player.x - 2710) < 40, `respawn at checkpoint x, got ${after.player.x}`);
  assert.equal(after.mode, 'play', 'death with checkpoints does not end the run');
});

test('camera: clamps to the world and follows across sections', () => {
  const level = loadWorld();
  const sim = playUntil((s) => s.section === 's3');
  const s = sim.snapshot();
  assert.ok(s.cam.x >= 0 && s.cam.x <= level.world.w - 1280 / 1, 'camera stays inside the 7680 world');
  assert.ok(s.cam.x > 4000, `camera followed into section 3, cam.x=${s.cam.x}`);
  // at the far right edge the camera stops at the world end
  const end = playUntil((x) => x.player.x > level.world.w - 200, 60 * 60);
  assert.ok(end.snapshot().cam.x <= level.world.w - 1280 + 1, 'camera clamped at world end');
});

test('sectionIndexAt: maps world x to the owning section, clamped at the ends', () => {
  const L = normalizeLevel(loadWorld());
  assert.equal(sectionIndexAt(L, 0), 0);
  assert.equal(sectionIndexAt(L, 2559), 0);
  assert.equal(sectionIndexAt(L, 2560), 1);
  assert.equal(sectionIndexAt(L, 5120), 2);
  assert.equal(sectionIndexAt(L, 99999), 2);
  assert.equal(sectionIndexAt(L, -5), 0);
});

test('normalizeLevel: classic level becomes one section with its layers and exit door', () => {
  const raw = loadLevel();
  const before = JSON.stringify(raw);
  const L = normalizeLevel(raw);
  assert.equal(JSON.stringify(raw), before, 'raw level is not mutated');
  assert.equal(L.sections.length, 1);
  assert.equal(L.sections[0].offset_x, 0);
  assert.equal(L.layers.length, raw.layers.length);
  assert.equal(L.doors.length, 1);
  assert.equal(L.doors[0].role, 'exit');
  assert.equal(L.has_checkpoints, false);
  assert.equal(normalizeLevel(L), L, 'normalizing twice is a no-op');
});

test('classic level: a fatal fall still ends the run (no checkpoints, lose screen kept)', () => {
  const sim = createSim(loadLevel());
  sim.step(input({}, { confirm: true }));
  sim.state.player.hp = 1;
  sim.state.player.y = loadLevel().world.kill_y + 50; // past the kill line: pit
  sim.step(IDLE);
  const ev = sim.drainEvents();
  assert.equal(sim.snapshot().mode, 'lost');
  assert.ok(ev.some((e) => e.type === 'lose'), 'lose event emitted');
  assert.ok(!ev.some((e) => e.type === 'respawn'), 'classic level never respawns at a checkpoint');
});
