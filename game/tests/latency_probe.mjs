// Robustness probe for the reference route controller under browser-like conditions: the controller sees
// snapshots that are `lag` steps old and is only called every `every` steps (keys are held in between).
// Usage: node tests/latency_probe.mjs
import { readFileSync } from 'node:fs';
import { createSim } from '../src/game/sim.js';
import { createRouteDriver } from './route.mjs';

const level = JSON.parse(readFileSync(new URL('../levels/relic-zero.level.json', import.meta.url)));
function run(lag, every, seed) {
  const sim = createSim(level);
  const drv = createRouteDriver();
  sim.step({ held: {}, pressed: { confirm: true } });
  const hist = [];
  let keys = { left: false, right: false, jump: false };
  let prevJump = false;
  let rnd = seed;
  const r = () => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648);
  let next = 0;
  for (let f = 0; f < 60 * 60; f++) {
    hist.push(sim.snapshot());
    if (f >= next) {
      const s = hist[Math.max(0, hist.length - 1 - lag)];
      const k = drv.next(s);
      if (k === null) break;
      keys = { left: !!k.left, right: !!k.right, jump: !!k.jump };
      next = f + Math.max(1, Math.round(every * (0.6 + 0.8 * r())));
    }
    sim.step({ held: keys, pressed: { jump: keys.jump && !prevJump } });
    prevJump = keys.jump;
    sim.drainEvents();
    if (sim.state.mode === 'won' || sim.state.mode === 'lost') break;
  }
  const s = sim.snapshot();
  return { mode: s.mode, t: s.playT, hp: s.player.hp };
}
let fails = 0;
const LAGS = process.env.LAGS ? process.env.LAGS.split(",").map(Number) : [0, 2, 4, 6];
const EVERYS = process.env.EVERYS ? process.env.EVERYS.split(",").map(Number) : [1, 2, 3, 5];
for (const lag of LAGS) {
  for (const every of EVERYS) {
    for (const seed of [1, 2, 3]) {
      const o = run(lag, every, seed);
      if (o.mode !== 'won') fails++;
      console.log(`lag=${lag} every=${every} seed=${seed} -> ${o.mode} t=${o.t} hp=${o.hp}`);
    }
  }
}
console.log(`FAILS ${fails}`);
