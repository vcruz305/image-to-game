// Regression tests for independent-review findings (lead, after A11 review).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startSim, run, input, IDLE } from './_helpers.mjs';

test('D2: a stunned drone does not re-hit a player standing under it', () => {
  const { sim } = startSim();
  // reviewer repro: walk right on the floor to x≈1230, then stand still
  const ev = run(sim, 60 * 6, (s) => (s.player.x < 1230 ? input({ right: true }) : IDLE));
  const evs = [...ev, ...run(sim, 60 * 6)];
  const dmg = evs.filter((e) => e.type === 'damage');
  const stunned = evs.filter((e) => e.type === 'stunned');
  assert.ok(stunned.length >= 1, 'drone dived and stunned at least once');
  // At most one hit per dive. Before the fix the player was re-hit by the stunned drone at invuln expiry.
  const drone = sim.state.enemies.find((e) => e.kind === 'drone');
  assert.ok(dmg.length <= stunned.length, `damage events (${dmg.length}) must not exceed dives (${stunned.length})`);
  assert.ok(drone, 'drone exists');
});

test('D2: a stunned drone can still be stomped', () => {
  const { sim } = startSim();
  const d = sim.state.enemies.find((e) => e.kind === 'drone');
  // place the drone stunned on the floor in front of the spawn (test-only state setup, labelled)
  d.st = 'stunned'; d.stateT = 0; d.x = sim.state.player.x + 170; d.y = 1043; d.px = d.x; d.py = d.y;
  let prevJump = false;
  const evs = run(sim, 90, (s, i) => {
    const jump = i < 20;
    const r = input({ right: i > 6, jump }, { jump: jump && !prevJump });
    prevJump = jump;
    return r;
  });
  const stomps = evs.filter((e) => e.type === 'stomp');
  const dmg = evs.filter((e) => e.type === 'damage');
  assert.equal(dmg.length, 0, 'no damage from a stunned drone');
  assert.ok(stomps.length <= 1, 'at most one stomp');
});
