// Shared helpers for the A9b unit tests. Not a test file (no ".test." in the name).
import { readFileSync } from 'node:fs';
import { createSim } from '../../src/game/sim.js';
import { createRouteDriver } from '../route.mjs';

const PHASE4 = new URL('../../', import.meta.url);

export function loadLevel() {
  return JSON.parse(readFileSync(new URL('levels/relic-zero.level.json', PHASE4), 'utf8'));
}

export function input(held = {}, pressed = {}) {
  return {
    held: { left: !!held.left, right: !!held.right, jump: !!held.jump },
    pressed: { jump: false, pause: false, restart: false, confirm: false, mute: false, ...pressed },
  };
}

export const IDLE = input();

// Creates a sim, presses confirm on the title screen, and returns it with the events drained so far.
export function startSim(level = loadLevel()) {
  const sim = createSim(level);
  const events = [];
  sim.step(input({}, { confirm: true }));
  events.push(...sim.drainEvents());
  return { sim, events };
}

// Steps n times. inputFn(snapshot, i) returns the input for step i. Returns the events emitted.
export function run(sim, n, inputFn = () => IDLE, events = []) {
  for (let i = 0; i < n; i++) {
    sim.step(inputFn(sim.snapshot(), i));
    events.push(...sim.drainEvents());
  }
  return events;
}

// Plays the reference route (tests/route.mjs) through the real sim, exactly as sim_probe.mjs does.
export function runRoute({ maxSeconds = 60, level = loadLevel() } = {}) {
  const sim = createSim(level);
  const events = [];
  sim.step(input({}, { confirm: true }));
  events.push(...sim.drainEvents());
  const drv = createRouteDriver();
  let prevJump = false;
  let steps = 0;
  for (let f = 0; f < maxSeconds * 60; f++) {
    const keys = drv.next(sim.snapshot());
    if (!keys) break;
    const jump = !!keys.jump;
    sim.step(input({ left: keys.left, right: keys.right, jump }, { jump: jump && !prevJump }));
    prevJump = jump;
    steps++;
    events.push(...sim.drainEvents());
    if (sim.state.mode === 'won' || sim.state.mode === 'lost') break;
  }
  return { sim, events, steps, snapshot: sim.snapshot() };
}

export const ofType = (events, type) => events.filter((e) => e.type === type);
