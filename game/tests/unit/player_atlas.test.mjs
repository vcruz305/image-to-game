// RZ-8: frame-atlas explorer. Clip selection, land/jump/run interruption, distance-driven run frames, hold/loop
// rules, flip, and the atlas.json contract (the frames the state machine names must exist in the atlas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim } from '../../src/game/sim.js';
import { ATLAS, atlasClip, atlasFrame, createPlayerAnimator } from '../../src/render/anim.js';
import { input, startSim } from './_helpers.mjs';

const ATLAS_JSON = JSON.parse(readFileSync(new URL('../../../assets/player/atlas.json', import.meta.url), 'utf8'));
const WORLD = JSON.parse(readFileSync(new URL('../../levels/relic-zero-world.level.json', import.meta.url), 'utf8'));
const ANIMS = ATLAS_JSON.animations;
const RUN_MAX = WORLD.tuning.run_max;
const DT = 1 / 60;

// minimal body: grounded and still unless a test says otherwise
const body = (o = {}) => ({ onGround: true, vx: 0, vy: 0, hurtT: 0, facing: 1, ...o });

// step an animator through `secs` of render time with a fixed body; returns the frames seen
function run(anim, p, secs, mode = 'play', dist = 0) {
  const out = [];
  for (let t = 0; t < secs - 1e-9; t += DT) out.push(anim.update(p, DT, mode, dist));
  return out;
}

test('atlas.json contract: every clip frame exists, sizes and anchor are as built', () => {
  assert.deepEqual(ATLAS_JSON.frame_size, [326, 344]);
  assert.deepEqual(ATLAS_JSON.feet_px, [208, 337]);
  for (const [name, a] of Object.entries(ANIMS)) {
    for (const f of a.frames) assert.ok(ATLAS_JSON.frames[f.replace('.png', '')], `${name}: missing ${f}`);
  }
  assert.deepEqual(ANIMS.hurt.frames, ['hurt_00.png', 'hurt_01.png'], 'hurt_02 (front view) dropped');
  assert.deepEqual(ANIMS.win.frames, ['win_00.png', 'win_01.png', 'win_03.png'], 'win_02 (front view) dropped');
  assert.equal(ANIMS.land.frames[0], 'land_00.png');
  assert.equal(ANIMS.run.frames.length, ATLAS.RUN_FRAMES);
  assert.equal(ATLAS_JSON.image_sha256.length, 64);
});

test('clip selection from the raw body state', () => {
  assert.equal(atlasClip(body(), 'play', false), 'idle');
  assert.equal(atlasClip(body({ vx: 300 }), 'play', false), 'run');
  assert.equal(atlasClip(body({ vx: 20 }), 'play', false), 'idle', 'below RUN_MIN_SPEED is idle');
  assert.equal(atlasClip(body({ onGround: false, vy: -500 }), 'play', false), 'jump');
  assert.equal(atlasClip(body({ onGround: false, vy: 500 }), 'play', false), 'fall');
  assert.equal(atlasClip(body({ hurtT: 0.3 }), 'play', false), 'hurt');
  assert.equal(atlasClip(body(), 'lost', false), 'hurt');
  assert.equal(atlasClip(body({ vx: 300 }), 'won', false), 'win');
  assert.equal(atlasClip(body(), 'play', true), 'land');
  assert.equal(atlasClip(body({ onGround: false, vy: 500 }), 'play', true), 'fall', 'airborne beats land');
});

test('land plays once on touchdown (~0.18 s) and holds nothing: returns to idle', () => {
  const anim = createPlayerAnimator(ANIMS);
  run(anim, body({ onGround: false, vy: 400 }), 0.2); // falling
  const seq = run(anim, body(), ATLAS.LAND_S + 0.05);
  assert.equal(seq[0].clip, 'land');
  const landFrames = seq.filter((s) => s.clip === 'land').map((s) => s.frame);
  assert.deepEqual([...new Set(landFrames)], ['land_00.png', 'land_01.png', 'land_02.png'], 'all three land frames, in order');
  assert.equal(landFrames.at(-1), 'land_02.png');
  assert.equal(seq.at(-1).clip, 'idle', 'after LAND_S the explorer is idle');
});

test('land is interrupted by run and by jump', () => {
  const a = createPlayerAnimator(ANIMS);
  run(a, body({ onGround: false, vy: 400 }), 0.2);
  run(a, body(), 0.05); // landed, still
  assert.equal(a.clip, 'land');
  assert.equal(a.update(body({ vx: 300 }), DT, 'play', 0).clip, 'run', 'run input cuts the land');

  const b = createPlayerAnimator(ANIMS);
  run(b, body({ onGround: false, vy: 400 }), 0.2);
  run(b, body(), 0.05);
  assert.equal(b.update(body({ onGround: false, vy: -700 }), DT, 'play', 0).clip, 'jump', 'jump cuts the land');
});

test('jump plays once while rising and holds the last frame; fall loops', () => {
  const anim = createPlayerAnimator(ANIMS);
  const rise = run(anim, body({ onGround: false, vy: -800 }), 1.0);
  assert.equal(rise[0].frame, 'jump_00.png');
  assert.equal(rise.at(-1).frame, 'jump_03.png', 'holds the last jump frame while still rising');
  const fall = run(anim, body({ onGround: false, vy: 800 }), 0.5);
  assert.equal(fall[0].clip, 'fall');
  const seen = new Set(fall.map((s) => s.frame));
  assert.deepEqual([...seen].sort(), ['fall_00.png', 'fall_01.png']);
});

test('hurt plays hurt_00 -> hurt_01 and holds hurt_01 (no front-view frame)', () => {
  const anim = createPlayerAnimator(ANIMS);
  const seq = run(anim, body({ hurtT: 0.45 }), 0.45);
  assert.equal(seq[0].frame, 'hurt_00.png');
  assert.equal(seq.at(-1).frame, 'hurt_01.png');
  assert.ok(seq.every((s) => s.clip === 'hurt'));
});

test('win plays once and holds win_03', () => {
  const anim = createPlayerAnimator(ANIMS);
  const seq = run(anim, body(), 2.0, 'won');
  assert.equal(seq.at(-1).clip, 'win');
  assert.equal(seq.at(-1).frame, 'win_03.png');
  assert.ok(!seq.some((s) => s.frame === 'win_02.png'));
});

test('run frame is distance-driven: same distance, same frame, whatever the time', () => {
  const a = createPlayerAnimator(ANIMS);
  const first = a.update(body({ vx: 300 }), DT, 'play', 100).frame;
  for (let i = 0; i < 300; i++) a.update(body({ vx: 300 }), DT, 'play', 100); // five seconds standing on distance 100
  assert.equal(a.update(body({ vx: 300 }), DT, 'play', 100).frame, first, 'no time-based drift while distance is fixed');
});

test('run frame index walks one 8-frame loop per RUN_CYCLE_PX of travel, in order, no repeats', () => {
  const C = ATLAS.RUN_CYCLE_PX;
  const seq = [];
  for (let k = 0; k < 8; k++) seq.push(atlasFrame(ANIMS, 'run', 0, (k + 0.5) * (C / 8)));
  assert.deepEqual(seq, ANIMS.run.frames, 'eight evenly spaced distances map to run_00..run_07 in order');
  assert.equal(atlasFrame(ANIMS, 'run', 0, C), atlasFrame(ANIMS, 'run', 0, 0), 'loop wraps at RUN_CYCLE_PX');
  assert.equal(atlasFrame(ANIMS, 'run', 0, -1), 'run_07.png', 'negative distance wraps back');
});

test('run cadence at full speed is inside the 8-18 fps band', () => {
  const fps = (ATLAS.RUN_FRAMES * RUN_MAX) / ATLAS.RUN_CYCLE_PX;
  assert.ok(fps >= 8 && fps <= 18, `fps ${fps.toFixed(2)}`);
});

test('run driven by the sim: frames advance while moving and stop when stopped', () => {
  const { sim } = startSim(WORLD);
  const anim = createPlayerAnimator(ANIMS);
  const seen = new Set();
  for (let i = 0; i < 180; i++) {
    sim.step(input({ right: true }));
    const p = sim.state.player;
    const a = anim.update(p, DT, sim.state.mode, p.runT * RUN_MAX);
    if (a.clip === 'run') seen.add(a.frame);
  }
  assert.ok(seen.size >= 6, `run frames seen while accelerating: ${seen.size}`);
  for (let i = 0; i < 120; i++) sim.step(input({})); // coast to a stop
  assert.ok(Math.abs(sim.state.player.vx) < 1, 'the player has stopped');
  const still = new Set();
  for (let i = 0; i < 60; i++) {
    sim.step(input({}));
    const q = sim.state.player;
    const a2 = anim.update(q, DT, sim.state.mode, q.runT * RUN_MAX);
    if (a2.clip === 'idle') continue; // idle plays its own loop
    still.add(a2.frame);
  }
  assert.ok(still.size <= 1, `no run frame advance while standing still (saw ${[...still]})`);
});

test('flip follows facing: left-facing mirrors the right-facing art', () => {
  const anim = createPlayerAnimator(ANIMS);
  assert.equal(anim.update(body({ facing: 1 }), DT, 'play', 0).flip, false);
  assert.equal(anim.update(body({ facing: -1 }), DT, 'play', 0).flip, true);
});

test('paused time does not advance the clip (dt = 0)', () => {
  const anim = createPlayerAnimator(ANIMS);
  run(anim, body({ onGround: false, vy: -800 }), 0.2);
  const t0 = anim.update(body({ onGround: false, vy: -800 }), 0, 'paused', 0).t;
  for (let i = 0; i < 100; i++) anim.update(body({ onGround: false, vy: -800 }), 0, 'paused', 0);
  assert.equal(anim.update(body({ onGround: false, vy: -800 }), 0, 'paused', 0).t, t0);
});

test('createSim is untouched: the world level still steps and the explorer lands on the spawn surface', () => {
  const sim = createSim(WORLD);
  sim.step(input({}, { confirm: true }));
  for (let i = 0; i < 120; i++) sim.step(input({}));
  assert.equal(sim.state.player.onGround, true);
});
