// RZ-C3 stride tests: leg swing phase, amplitude bounds, airborne tuck, reduced motion, fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../../src/game/sim.js';
import { legSwing, playerRigPose, STRIDE } from '../../src/render/anim.js';
import { loadLevel, startSim, run, IDLE } from './_helpers.mjs';
import { readFileSync } from 'node:fs';

const runPlayer = (runT, clip = 'run') => ({ anim: { clip, t: 0 }, runT, vx: 640 });

test('stride phase advances with distance (runT), not wall time', () => {
  // legSwing is a pure function of runT: same runT -> same angle regardless of any clock
  const a = legSwing(runPlayer(0.25));
  const b = legSwing(runPlayer(0.25));
  assert.deepEqual(a, b, 'deterministic in runT');
  // different runT -> different angle (phase actually moves with distance)
  const c = legSwing(runPlayer(0.25 + 1e-6));
  assert.notEqual(a.front, c.front, 'phase advances with runT');
  // the sim's runT only grows while moving: stepping with no input keeps it constant
  const { sim } = startSim();
  const p = sim.state.player;
  const t0 = p.runT;
  run(sim, 30);
  assert.equal(p.runT, t0, 'runT frozen while vx = 0');
  assert.equal(legSwing(p).front, 0, 'no swing while standing');
});

test('runT advances while running (distance-driven phase)', () => {
  const { sim } = startSim();
  const p = sim.state.player;
  run(sim, 60, () => ({ held: { left: false, right: true, jump: false }, pressed: { jump: false, pause: false, restart: false, confirm: false, mute: false } }));
  assert.ok(p.runT > 0, 'runT grows while moving');
  assert.ok(p.vx > 0);
});

test('amplitudes within bounds (16-20 deg at full speed, halved under reduced motion)', () => {
  const deg = (r) => Math.abs((r * 180) / Math.PI);
  // sweep runT over a full cycle at full speed
  let maxF = 0, maxB = 0;
  for (let i = 0; i < 200; i++) {
    const s = legSwing(runPlayer(i * 0.005));
    maxF = Math.max(maxF, deg(s.front));
    maxB = Math.max(maxB, deg(s.back));
  }
  assert.ok(maxF >= 16 && maxF <= 20, `front amplitude ${maxF} deg`);
  assert.ok(maxB >= 16 && maxB <= 20, `back amplitude ${maxB} deg`);
  // legs are anti-phase
  const s0 = legSwing(runPlayer(0.125));
  assert.ok(Math.abs(s0.front + s0.back) < 1e-9, 'legs anti-phase');
  // reduced motion halves the amplitude
  let maxR = 0;
  for (let i = 0; i < 200; i++) {
    const s = legSwing(runPlayer(i * 0.005, 'run'), { reducedMotion: true });
    maxR = Math.max(maxR, deg(s.front));
  }
  assert.ok(Math.abs(maxR - maxF / 2) < 1, `reduced amplitude ${maxR} vs ${maxF / 2}`);
  // speed scaling: amplitude proportional to speedK
  const slow = legSwing(runPlayer(0.125), { speedK: 0.5 });
  const full = legSwing(runPlayer(0.125), { speedK: 1 });
  assert.ok(Math.abs(slow.front - full.front * 0.5) < 1e-9, 'amplitude scales with speedK');
  // knee lift stays within 1-2 px on the forward swing
  for (let i = 0; i < 200; i++) {
    const s = legSwing(runPlayer(i * 0.005));
    if (s.front < 0) assert.ok(s.lift >= 0 && s.lift <= 2, `lift ${s.lift}`); // negative canvas angle = foot swinging forward
    else assert.equal(s.lift, 0);
  }
});

test('airborne = fixed tuck pose (near leg forward: -12 deg canvas, far leg back: +8 deg), independent of runT', () => {
  for (const clip of ['jump_rise', 'fall']) {
    const a = legSwing(runPlayer(0.3, clip));
    const b = legSwing(runPlayer(1.7, clip));
    assert.deepEqual(a, b, `${clip} pose is fixed`);
    assert.ok(Math.abs((a.front * 180) / Math.PI + 12) < 1e-9);
    assert.ok(Math.abs((a.back * 180) / Math.PI - 8) < 1e-9);
  }
});

test('idle/land/hurt/win keep legs straight', () => {
  for (const clip of ['idle', 'land', 'hurt', 'win']) {
    const s = legSwing(runPlayer(0.4, clip));
    assert.deepEqual(s, { front: 0, back: 0, lift: 0 }, clip);
  }
});

test('playerRigPose exposes leg angles for run/air and zeroes them elsewhere; bob stays in phase', () => {
  const p = runPlayer(0.125);
  const rp = playerRigPose(p);
  assert.ok(Math.abs(rp.leg_front - STRIDE.AMP * Math.sin(0.125 * STRIDE.BOB_RATE * Math.PI)) < 1e-9);
  assert.ok(Math.abs(rp.leg_back + rp.leg_front) < 1e-9);
  // arm swing uses the same phase as the legs (in phase with the stride)
  const armPhase = Math.sin(0.125 * STRIDE.BOB_RATE * Math.PI);
  assert.ok(Math.abs(rp.arm_front - 0.32 * armPhase) < 1e-9, 'arm swing in phase with stride');
  const rpi = playerRigPose(runPlayer(0.4, 'idle'));
  assert.equal(rpi.leg_front, 0);
  assert.equal(rpi.leg_back, 0);
  const rpa = playerRigPose(runPlayer(0.4, 'fall'));
  assert.ok(Math.abs(rpa.leg_front - STRIDE.AIR_FRONT) < 1e-9);
});

test('fallback path: rigid legs pose when split parts are absent (hasSplit=false)', () => {
  // playerRigPose always computes leg angles; the renderer gates them on hasSplit (split parts
  // present + images loaded). With the flag off the rigid 'legs' part is drawn unrotated.
  const p = runPlayer(0.125);
  const rp = playerRigPose(p, { hasSplit: false });
  const applied = rp.hasSplit ? rp.leg_front : 0; // renderer gate: HAS_SPLIT ? rp.leg_front : 0
  assert.equal(applied, 0, 'no leg rotation applied without split parts');
  // with split parts the same pose does swing
  const rp2 = playerRigPose(p, { hasSplit: true });
  assert.ok(Math.abs(rp2.leg_front) > 0.1);
  // the rigid 'legs' part still exists in the level rig for the fallback draw
  const level = loadLevel();
  assert.ok(level.player.rig.parts.legs, 'rigid legs part kept for fallback');
  assert.ok(level.player.rig.parts.leg_front && level.player.rig.parts.leg_back, 'split parts present');
});

test('sim run clip switches to run only while moving fast; runT resets on new sim', () => {
  const { sim } = startSim();
  assert.equal(sim.state.player.anim.clip, 'idle');
  run(sim, 30, () => ({ held: { left: false, right: true, jump: false }, pressed: { jump: false, pause: false, restart: false, confirm: false, mute: false } }));
  assert.equal(sim.state.player.anim.clip, 'run');
  const t1 = sim.state.player.runT;
  sim.reset('play');
  assert.equal(sim.state.player.runT, 0);
  assert.ok(t1 > 0);
});
test('RZ-C3 rig: static pelvis + two hinged legs; rigid legs excluded from the split draw order', () => {
  const level = loadLevel();
  const rig = level.player.rig;
  // draw order from the level: back legs first, pelvis between leg_back and torso, leg_front last
  assert.deepEqual(rig.back_to_front, ['leg_back', 'pelvis', 'torso', 'head', 'scarf', 'arm_front', 'backpack', 'leg_front']);
  assert.ok(!rig.back_to_front.includes('legs'), 'rigid legs must not be in the split draw order (ghost leg)');
  for (const id of ['pelvis', 'leg_back', 'leg_front']) assert.ok(rig.parts[id], `${id} part present`);
  // each leg pivots about its own hip, on the split row, inside the 163x154 frame
  const { leg_back: b, leg_front: f } = rig.parts;
  assert.deepEqual(b.pivot_local_px[1], f.pivot_local_px[1], 'both hips on the same row');
  assert.ok(b.pivot_local_px[0] < 82 && f.pivot_local_px[0] > 82, 'each pivot sits over its own leg');
  for (const pv of [b.pivot_local_px, f.pivot_local_px]) {
    assert.ok(pv[0] > 0 && pv[0] < 163 && pv[1] > 0 && pv[1] < 154, `pivot ${pv} inside frame`);
  }
  // rig.json (build-checked source of truth) agrees with the level rig section
  const rj = JSON.parse(readFileSync(new URL('../../../assets/scene1/rig/rig.json', import.meta.url), 'utf8'));
  assert.deepEqual(rj.back_to_front, rig.back_to_front);
  for (const id of ['pelvis', 'leg_back', 'leg_front']) {
    assert.deepEqual(rj.parts[id].pivot_local_px, rig.parts[id].pivot_local_px, `${id} pivot matches rig.json`);
    assert.equal('scene1/' + rj.parts[id].file, rig.parts[id].file);
  }
  assert.equal(rj.stride.amplitude_deg, 18);
});
