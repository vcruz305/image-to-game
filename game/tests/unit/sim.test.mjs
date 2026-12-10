// A9b: simulation behaviour: determinism, full route, relics, restart/reset, pause, failure path.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadLevel, startSim, run, input, IDLE, runRoute, ofType } from './_helpers.mjs';

const level = loadLevel();
const SPAWN = level.player.spawn;
const CRAWLER_SPAWN = level.enemies.find((e) => e.kind === 'crawler').spawn;
const DRONE_SPAWN = level.enemies.find((e) => e.kind === 'drone').center;

// Snapshot fields that must equal the spawn state after a reset.
function assertSpawnState(snap, label) {
  assert.equal(snap.mode, 'play', `${label}: mode`);
  assert.equal(snap.relics.collected, 0, `${label}: relics collected`);
  assert.deepEqual(snap.relics.ids, [], `${label}: relic ids`);
  assert.deepEqual([snap.player.x, snap.player.y], SPAWN, `${label}: player position`);
  assert.equal(snap.player.hp, level.player.hp, `${label}: hp full`);
  assert.equal(snap.player.vx, 0, `${label}: vx`);
  assert.equal(snap.player.vy, 0, `${label}: vy`);
  assert.equal(snap.won, false, `${label}: won flag`);
  assert.equal(snap.lost, false, `${label}: lost flag`);
  assert.equal(snap.doorOpen, false, `${label}: door closed`);
  const crawler = snap.enemies.find((e) => e.kind === 'crawler');
  const drone = snap.enemies.find((e) => e.kind === 'drone');
  assert.deepEqual([crawler.x, crawler.y], CRAWLER_SPAWN, `${label}: crawler spawn`);
  assert.deepEqual([drone.x, drone.y], DRONE_SPAWN, `${label}: drone spawn`);
  assert.ok(snap.enemies.every((e) => e.alive), `${label}: all enemies alive`);
}

describe('determinism', () => {
  test('running the route twice gives identical events and final snapshot', () => {
    const a = runRoute();
    const b = runRoute();
    assert.ok(a.events.length > 0, 'events were produced');
    assert.deepEqual(b.events, a.events);
    assert.deepEqual(b.snapshot, a.snapshot);
    assert.equal(b.steps, a.steps);
  });

  test('the same input script gives identical results across two sims (not route-specific)', () => {
    const script = (s, i) => input({ right: i % 90 < 60, jump: i % 90 === 10 || i % 90 === 11 }, { jump: i % 90 === 10 });
    const r = (() => {
      const { sim, events } = startSim();
      run(sim, 900, script, events);
      return { events, snap: sim.snapshot() };
    })();
    const q = (() => {
      const { sim, events } = startSim();
      run(sim, 900, script, events);
      return { events, snap: sim.snapshot() };
    })();
    assert.deepEqual(q, r);
  });
});

describe('complete route', () => {
  test('reaches mode won with 3 relics within 60 s of sim time', () => {
    const { sim, events, snapshot } = runRoute({ maxSeconds: 60 });
    assert.equal(snapshot.mode, 'won', `mode after route (playT=${snapshot.playT})`);
    assert.equal(snapshot.relics.collected, 3);
    assert.equal(snapshot.relics.total, 3);
    assert.ok(snapshot.t <= 60, `sim time ${snapshot.t} <= 60`);
    const win = ofType(events, 'win');
    assert.equal(win.length, 1);
    assert.ok(win[0].time <= 60, `win time ${win[0].time}`);
    assert.equal(sim.state.won, true);
  });

  test('win happens exactly once, and no further win or lose occurs while idle after it', () => {
    const { sim, events } = runRoute({ maxSeconds: 60 });
    assert.equal(sim.state.mode, 'won');
    const before = events.length;
    run(sim, 120, () => IDLE, events); // 2 s, still in won mode (restart is not pressed)
    const later = events.slice(before);
    assert.equal(sim.state.mode, 'won');
    assert.equal(ofType(events, 'win').length, 1);
    assert.equal(ofType(later, 'win').length, 0);
    assert.equal(ofType(events, 'lose').length, 0);
  });
});

describe('relic exactly once', () => {
  test('each relic id appears in exactly one collect event; unlock fires once after the third relic', () => {
    const { events } = runRoute({ maxSeconds: 60 });
    const collects = ofType(events, 'collect');
    for (const r of level.relics) {
      assert.equal(collects.filter((e) => e.id === r.id).length, 1, `${r.id} collected once`);
    }
    assert.equal(collects.length, 3, 'exactly 3 collect events');
    assert.deepEqual(collects.map((e) => e.count), [1, 2, 3]);
    const unlocks = ofType(events, 'unlock');
    assert.equal(unlocks.length, 1, 'unlock fires once');
    assert.equal(unlocks[0].id, level.door.id);
    const idxThird = events.indexOf(collects[2]);
    const idxUnlock = events.indexOf(unlocks[0]);
    assert.ok(idxUnlock > idxThird, 'unlock follows the third collect');
  });

  test('a relic is collected once even while the player keeps overlapping it', () => {
    const { sim, events } = startSim();
    const r = level.relics[0];
    sim.state.player.x = r.center[0];
    sim.state.player.y = r.center[1] + 100; // body overlaps the relic, safe from enemies at this spot
    run(sim, 180, () => IDLE, events);
    assert.equal(ofType(events, 'collect').filter((e) => e.id === r.id).length, 1);
  });
});

describe('restart and reset', () => {
  test('restart after a win (after 0.6 s) resets to play with spawn state', () => {
    const { sim, events } = runRoute({ maxSeconds: 60 });
    assert.equal(sim.state.mode, 'won');
    // Before 0.6 s in won mode, restart must be ignored (the 0.6 s lockout).
    run(sim, 10, () => input({}, { restart: true }), events);
    assert.equal(sim.state.mode, 'won', 'restart ignored within 0.6 s of the win');
    // Then keep idle until endT > 0.6, and press restart.
    run(sim, 40, () => IDLE, events);
    run(sim, 1, () => input({}, { restart: true }), events);
    const snap = sim.snapshot();
    assertSpawnState(snap, 'after win+restart');
    assert.ok(events.some((e) => e.type === 'restart'), 'restart event emitted');
  });

  test('pause then restart resets to play with spawn state', () => {
    const { sim, events } = startSim();
    // Play for 4 s so relics, enemies and the player have all moved.
    run(sim, 240, (snap, i) => input({ right: i % 120 < 80 }, { jump: i % 120 === 5 }), events);
    assert.ok(sim.snapshot().player.x !== SPAWN[0] || sim.snapshot().player.y !== SPAWN[1], 'player moved away first');
    run(sim, 1, () => input({}, { pause: true }), events);
    assert.equal(sim.state.mode, 'paused');
    run(sim, 1, () => input({}, { restart: true }), events);
    assertSpawnState(sim.snapshot(), 'after pause+restart');
    assert.ok(events.some((e) => e.type === 'pause'));
    assert.ok(events.some((e) => e.type === 'restart'));
  });

  test('restart from play also resets to spawn state (route state wiped)', () => {
    const { sim, events } = runRoute({ maxSeconds: 4 }); // partway through, at least one collect
    run(sim, 1, () => input({}, { restart: true }), events);
    assertSpawnState(sim.snapshot(), 'after play+restart');
  });
});

describe('pause freezes the world', () => {
  test('while paused, 120 steps do not change the player, enemies or state.t', () => {
    const { sim, events } = startSim();
    run(sim, 180, (snap, i) => input({ right: i % 100 < 70 }, { jump: i % 100 === 5 }), events);
    run(sim, 1, () => input({}, { pause: true }), events);
    assert.equal(sim.state.mode, 'paused');
    const before = sim.snapshot();
    const tBefore = sim.state.t;
    const playTBefore = sim.state.playT;
    run(sim, 120, () => input({ right: true, left: false, jump: true }, { jump: true }), events);
    const after = sim.snapshot();
    assert.equal(sim.state.t, tBefore, 'state.t unchanged');
    assert.equal(sim.state.playT, playTBefore, 'state.playT unchanged');
    assert.deepEqual(after.player, before.player, 'player unchanged');
    assert.deepEqual(after.enemies, before.enemies, 'enemies unchanged');
    assert.deepEqual(after.relics, before.relics, 'relics unchanged');
    assert.equal(after.mode, 'paused');
  });

  test('resume (pause pressed again) continues the simulation', () => {
    const { sim, events } = startSim();
    run(sim, 1, () => input({}, { pause: true }), events);
    run(sim, 1, () => input({}, { pause: true }), events);
    assert.equal(sim.state.mode, 'play');
    assert.ok(ofType(events, 'resume').length === 1);
    const t0 = sim.state.t;
    run(sim, 60, () => IDLE, events);
    assert.ok(Math.abs(sim.state.t - t0 - 1) < 1e-6, 'one second of sim time passes after resume');
  });
});

describe('failure path', () => {
  test('standing still in play mode: no damage within 60 s (enemies never reach spawn)', () => {
    const { sim, events } = startSim();
    run(sim, 60 * 60, () => IDLE, events);
    assert.equal(ofType(events, 'damage').length, 0, 'no damage while idle');
    // The crawler patrols 1420..2330 and never reaches spawn x=576, so the design requires a walk to reach it.
    const crawler = sim.snapshot().enemies.find((e) => e.kind === 'crawler');
    assert.ok(crawler.x >= level.enemies[0].patrol[0], 'crawler stays on its patrol');
  });

  test('scripted walk into the crawler patrol: lose fires once, mode becomes lost, hp reaches 0', () => {
    const { sim, events } = startSim();
    const chase = (snap) => {
      const c = snap.enemies.find((e) => e.kind === 'crawler');
      const dx = c.x - snap.player.x;
      return input({ right: dx > 0, left: dx < 0 });
    };
    for (let i = 0; i < 60 * 120 && sim.state.mode === 'play'; i++) {
      sim.step(chase(sim.snapshot()));
      events.push(...sim.drainEvents());
    }
    assert.equal(sim.state.mode, 'lost', 'mode is lost');
    const snap = sim.snapshot();
    assert.equal(snap.player.hp, 0, 'hp reached 0');
    assert.equal(snap.lost, true);
    assert.equal(ofType(events, 'lose').length, 1, 'lose fired exactly once');
    assert.equal(ofType(events, 'damage').length, level.player.hp, 'one damage event per heart');
    // Idle in lost mode does not produce more damage or another lose.
    const before = events.length;
    run(sim, 120, () => IDLE, events);
    assert.equal(ofType(events.slice(before), 'lose').length, 0);
    assert.equal(ofType(events, 'lose').length, 1);
  });

  test('restart works after a loss: mode play, hp full, spawn state', () => {
    const { sim, events } = startSim();
    const chase = (snap) => {
      const c = snap.enemies.find((e) => e.kind === 'crawler');
      const dx = c.x - snap.player.x;
      return input({ right: dx > 0, left: dx < 0 });
    };
    for (let i = 0; i < 60 * 120 && sim.state.mode === 'play'; i++) {
      sim.step(chase(sim.snapshot()));
      events.push(...sim.drainEvents());
    }
    assert.equal(sim.state.mode, 'lost');
    run(sim, 40, () => IDLE, events); // wait out the 0.6 s lockout
    run(sim, 1, () => input({}, { restart: true }), events);
    assertSpawnState(sim.snapshot(), 'after loss+restart');
  });
});
