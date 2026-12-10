// Review D5 regression tests: the crawler charge must always be telegraphed by a wind-up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLevel, startSim, run, input, IDLE } from './_helpers.mjs';

const level = loadLevel();

function freshChase() {
  const { sim } = startSim();
  const chase = (s) => {
    const c = s.enemies.find((e) => e.kind === 'crawler');
    const dx = c.x - s.player.x;
    return input({ right: dx > 0, left: dx < 0 });
  };
  return { sim, chase };
}

test('D5: every charge is preceded by >= 0.4 s of wind-up (chase scenario, full session)', () => {
  const { sim, chase } = freshChase();
  let prev = null; // last observed crawler state
  let charges = 0;
  let windupsBeforeCharges = 0;
  let minWindupSteps = Infinity;
  for (let i = 0; i < 60 * 90; i++) {
    sim.step(chase(sim.snapshot()));
    sim.drainEvents();
    if (sim.state.mode !== 'play') break;
    const c = sim.state.enemies.find((e) => e.kind === 'crawler');
    const cur = { st: c.st, windupT: c.windupT };
    if (prev && cur.st === 'charge' && prev.st !== 'charge') {
      charges++;
      assert.equal(prev.st, 'windup', `charge at step ${i} preceded by '${prev.st}', not wind-up`);
      const total = c.def.windup_s ?? 0.45;
      // The wind-up started at the first step whose st was 'windup'. Since st stayed 'windup' across that run,
      // steps spent = the number of consecutive wind-up steps observed, counted from windupT = total.
      const stepsInWindup = Math.round((total - Math.max(0, cur.windupT)) * 60) + (cur.windupT === 0 ? 1 : 0);
      minWindupSteps = Math.min(minWindupSteps, stepsInWindup);
      assert.ok(stepsInWindup >= 24,
        `wind-up lasted ${stepsInWindup} steps (${(stepsInWindup / 60).toFixed(3)} s) < 24 steps (0.4 s) at step ${i}`);
      windupsBeforeCharges++;
    }
    prev = cur;
  }
  assert.ok(charges > 0, `chase produced charges (got ${charges})`);
  assert.equal(windupsBeforeCharges, charges, 'every charge was preceded by a wind-up');
  assert.ok(minWindupSteps >= 24, `min wind-up ${minWindupSteps} steps >= 24`);
});

test('D5: charge transitions (wind-up -> charge -> wind-up), stand-still near the crawler', () => {
  const { sim } = startSim();
  // Place the player on the floor inside the crawler's detection range, then stand still.
  const c = sim.state.enemies.find((e) => e.kind === 'crawler');
  sim.state.player.x = c.x - 300;
  sim.state.player.y = 1150;
  let chargeRuns = 0;
  let prevSt = null;
  for (let i = 0; i < 60 * 12; i++) {
    sim.step(IDLE);
    sim.drainEvents();
    const cur = c.st;
    if (cur === 'charge' && prevSt !== 'charge') chargeRuns++;
    prevSt = cur;
  }
  assert.ok(chargeRuns >= 1, `charge runs happened (got ${chargeRuns})`);
});

test('D5: the crawler holds still during the telegraph except a few-px back-step, then charges', () => {
  const { sim } = startSim();
  const c = sim.state.enemies.find((e) => e.kind === 'crawler');
  sim.state.player.x = c.x - 300;
  sim.state.player.y = 1150;
  // step until wind-up starts
  let started = false;
  let xAtStart = null;
  for (let i = 0; i < 600 && !started; i++) {
    sim.step(IDLE);
    sim.drainEvents();
    if (c.st === 'windup') { started = true; xAtStart = c.x; }
  }
  assert.ok(started, 'wind-up started');
  // hold still through the whole telegraph; the only motion is the few-px back-step
  let back = 0;
  let lastX = xAtStart;
  let steps = 0;
  while (c.st === 'windup' && steps < 120) {
    sim.step(IDLE);
    sim.drainEvents();
    steps++;
    back += Math.abs(c.x - lastX);
    lastX = c.x;
  }
  assert.ok(steps >= 24, `wind-up lasted ${steps} steps (>= 24 = 0.4 s at 60 Hz)`);
  assert.ok(steps <= 30, `wind-up lasted ${steps} steps (<= 30 = 0.5 s, no overrun)`);
  assert.ok(back <= 6, `back-step within a few px (moved ${back.toFixed(2)} px)`);
  assert.ok(back > 0, 'back-step actually moves (few px)');
  assert.equal(c.st, 'charge', 'wind-up transitions into charge');
});

test('D5: wind-up and charge are deterministic (two identical runs match step by step)', () => {
  const trace = () => {
    const { sim } = startSim();
    const c = sim.state.enemies.find((e) => e.kind === 'crawler');
    sim.state.player.x = c.x - 300;
    sim.state.player.y = 1150;
    const out = [];
    for (let i = 0; i < 60 * 10; i++) {
      sim.step(IDLE);
      sim.drainEvents();
      out.push([sim.state.t.toFixed(4), c.st, c.x.toFixed(3), c.windupT.toFixed(4), c.vx]);
    }
    return out;
  };
  assert.deepEqual(trace(), trace());
});

test('D5: snapshot exposes the crawler state as windup/charge/patrol', () => {
  const { sim } = startSim();
  const c = sim.state.enemies.find((e) => e.kind === 'crawler');
  sim.state.player.x = c.x - 300;
  sim.state.player.y = 1150;
  const seen = new Set();
  for (let i = 0; i < 60 * 10; i++) {
    sim.step(IDLE);
    sim.drainEvents();
    const snapC = sim.snapshot().enemies.find((e) => e.kind === 'crawler');
    assert.ok(['patrol', 'windup', 'charge'].includes(snapC.st), `snapshot st ${snapC.st}`);
    seen.add(snapC.st);
  }
  assert.ok(seen.has('windup'), 'snapshot reports windup');
});
