// A9b: physics and controls: landing, one-way platforms, edges, coyote time.
// Several tests set sim.state.player fields directly (MUTATION, unit tests only) to craft a starting state.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadLevel, startSim, run, input, IDLE, ofType } from './_helpers.mjs';
import { findLanding, supportAt } from '../../src/game/physics.js';

const level = loadLevel();
const PB = level.player.box;
const T = level.tuning;

describe('physics helpers', () => {
  const surfaces = level.surfaces;
  test('findLanding returns the highest surface crossed downward between prevFoot and foot', () => {
    const s = findLanding(surfaces, 1100, 800, 840, PB.half_w, T.support_frac);
    assert.equal(s.id, 'platform_1');
  });
  test('findLanding ignores a surface that is not crossed (foot starts below it)', () => {
    assert.equal(findLanding(surfaces, 1100, 900, 920, PB.half_w, T.support_frac), null);
  });
  test('findLanding ignores a surface the player does not horizontally support', () => {
    // x=1400 is off the right end of platform_1 (ends at 1304) and left of platform_2 (starts at 1459)
    assert.equal(findLanding(surfaces, 1400, 800, 840, PB.half_w, T.support_frac)?.id, undefined);
  });
  test('supportAt requires the foot to be on the surface line', () => {
    assert.equal(supportAt(surfaces, 1100, 834, PB.half_w, T.support_frac).id, 'platform_1');
    assert.equal(supportAt(surfaces, 1100, 820, PB.half_w, T.support_frac), null);
  });
});

describe('jumping and landing', () => {
  test('jump from the floor at x=905 while holding right lands on platform_1', () => {
    const { sim, events } = startSim();
    sim.state.player.x = 905; // MUTATION (unit test only): place the explorer on the floor
    // Press and hold jump on the same frame (edge + held), and hold right.
    // The jump edge is only on the first step; jump stays held (no variable-height cut).
    // Run only until the first landing (the crawler further right would otherwise interfere after ~1 s).
    for (let i = 0; i < 120 && !ofType(events, 'land').some((e) => e.surface === 'platform_1'); i++) {
      sim.step(input({ right: true, jump: true }, { jump: i === 0 }));
      events.push(...sim.drainEvents());
    }
    const jumps = ofType(events, 'jump');
    assert.equal(jumps.length, 1, 'one jump');
    const lands = ofType(events, 'land');
    const onP1 = lands.filter((e) => e.surface === 'platform_1');
    assert.equal(onP1.length, 1, `landed on platform_1 once; lands: ${JSON.stringify(lands)}`);
    assert.equal(onP1[0].y, 834, 'landing snapped to platform_1 line');
    assert.ok(onP1[0].x >= 934 - PB.half_w * T.support_frac && onP1[0].x <= 1304 + PB.half_w * T.support_frac, 'landing x supported');
    assert.equal(ofType(events, 'damage').length, 0, 'no damage during the jump');
  });

  test('falling at max speed (vy=2200) onto platform_2 lands on it and never tunnels through', () => {
    const { sim, events } = startSim();
    const p = sim.state.player; // MUTATION (unit test only): craft a fall state above platform_2
    p.x = 1600;
    p.y = 600;
    p.px = p.x;
    p.py = p.y;
    p.vy = 2200;
    p.onGround = false;
    const feet = [];
    for (let i = 0; i < 10 && !sim.state.player.onGround; i++) {
      sim.step(IDLE);
      feet.push(sim.state.player.y);
      events.push(...sim.drainEvents());
    }
    const lands = ofType(events, 'land');
    assert.equal(lands.length, 1, 'exactly one landing');
    assert.equal(lands[0].surface, 'platform_2');
    assert.equal(sim.state.player.y, 696, 'snapped to the platform line');
    assert.ok(feet.every((y) => y <= 696), `foot never passed below the platform: ${feet}`);
    assert.equal(lands[0].impact, 2200, 'impact recorded at max fall speed');
  });

  test('falling from a 1 px gap above platform_2 at max speed still lands (no tunnelling at the threshold)', () => {
    const { sim, events } = startSim();
    const p = sim.state.player; // MUTATION (unit test only)
    p.x = 1600;
    p.y = 695;
    p.px = p.x;
    p.py = p.y;
    p.vy = 2200;
    p.onGround = false;
    sim.step(IDLE);
    events.push(...sim.drainEvents());
    assert.equal(ofType(events, 'land').filter((e) => e.surface === 'platform_2').length, 1);
  });

  test('a one-way platform does not block a rising player from below (passes through upward)', () => {
    const { sim, events } = startSim();
    const p = sim.state.player; // MUTATION (unit test only): below platform_2, rising fast
    p.x = 1600;
    p.y = 740;
    p.px = p.x;
    p.py = p.y;
    p.vy = -2200;
    p.onGround = false;
    for (let i = 0; i < 6; i++) {
      sim.step(IDLE);
      events.push(...sim.drainEvents());
    }
    assert.equal(ofType(events, 'land').length, 0, 'no landing when moving up through the platform');
    assert.ok(sim.state.player.y < 696, 'player rose above the platform line');
  });
});

describe('edges and coyote time', () => {
  // Start on platform_3 (x 1923..2291, y 836) far from the spawn drone and crawler; walk right off the right edge.
  function standOnP3RightEdge() {
    const { sim, events } = startSim();
    const p = sim.state.player; // MUTATION (unit test only): stand on platform_3 near its right end
    p.x = 2200;
    p.y = 836;
    p.px = p.x;
    p.py = p.y;
    p.vx = 0;
    p.onGround = true;
    return { sim, events };
  }

  test('walking off a platform edge sets onGround to false', () => {
    const { sim, events } = standOnP3RightEdge();
    assert.equal(sim.state.player.onGround, true, 'starts grounded');
    let edgeStep = -1;
    for (let i = 0; i < 120 && edgeStep < 0; i++) {
      sim.step(input({ right: true }));
      events.push(...sim.drainEvents());
      if (!sim.state.player.onGround) edgeStep = i;
    }
    assert.ok(edgeStep >= 0, 'onGround became false');
    const p = sim.state.player;
    assert.ok(p.x - PB.half_w * T.support_frac >= 2291, `left the surface at x=${p.x}`);
    assert.equal(p.y, 836, 'still at platform height on the step it left');
  });

  function walkOffAndCountSteps(pressAfterSteps) {
    const { sim, events } = standOnP3RightEdge();
    // Walk until the edge (onGround becomes false); count steps from there.
    let edge = -1;
    for (let i = 0; i < 120 && edge < 0; i++) {
      sim.step(input({ right: true }));
      events.push(...sim.drainEvents());
      if (!sim.state.player.onGround) edge = i;
    }
    assert.ok(edge >= 0, 'walked off the edge');
    // Keep holding right, and press jump after `pressAfterSteps` more steps.
    for (let j = 1; j <= pressAfterSteps; j++) {
      sim.step(input({ right: true }));
      events.push(...sim.drainEvents());
    }
    const before = events.length;
    sim.step(input({ right: true }, { jump: true }));
    events.push(...sim.drainEvents());
    const jumpedNow = ofType(events.slice(before), 'jump').length === 1;
    return { jumpedNow, sim, events };
  }

  test('a jump pressed about 0.05 s after walking off an edge still jumps (coyote time)', () => {
    const { jumpedNow, events } = walkOffAndCountSteps(2); // edge step + 3 steps ~ 0.05 s
    assert.equal(jumpedNow, true, 'jump fired within coyote time');
    assert.equal(ofType(events, 'jump').length, 1);
  });

  test('a jump pressed about 0.2 s after walking off an edge does not jump', () => {
    const { jumpedNow, sim, events } = walkOffAndCountSteps(11); // edge step + ~12 steps = 0.2 s
    assert.equal(jumpedNow, false, 'no jump after coyote expires');
    // Let the player fall for a full second; no jump may occur during the fall either.
    run(sim, 60, () => IDLE, events);
    assert.equal(ofType(events, 'jump').length, 0, 'no jump at all');
    assert.ok(ofType(events, 'land').length >= 1, 'the player falls and lands');
  });
});
