// Quick headless simulation probe: runs a scripted route through the real sim at fixed steps and prints a trace.
// Usage: node tests/sim_probe.mjs [maxSeconds] [--world] [--classic]
//   default: the world level (levels/relic-zero-world.level.json) with route_world.mjs
//   --classic: the original single-screen level with route.mjs
import { readFileSync } from 'node:fs';
import { createSim } from '../src/game/sim.js';
import { createRouteDriver } from './route.mjs';
import { createWorldRouteDriver } from './route_world.mjs';

const argv = process.argv.slice(2);
const classic = argv.includes('--classic');
const numArg = argv.find((a) => /^\d+(\.\d+)?$/.test(a));
const levelFile = classic ? '../levels/relic-zero.level.json' : '../levels/relic-zero-world.level.json';
const level = JSON.parse(readFileSync(new URL(levelFile, import.meta.url)));
const sim = createSim(level);
const maxS = +(numArg || 120);
const drv = classic ? createRouteDriver() : createWorldRouteDriver();
const none = { held: { left: false, right: false, jump: false }, pressed: { jump: false, pause: false, restart: false, confirm: false, mute: false } };
sim.step({ ...none, pressed: { ...none.pressed, confirm: true } });
let prevJump = false;
let lastStep = '';
const evs = [];
for (let f = 0; f < maxS * 60; f++) {
  const s = sim.snapshot();
  const keys = drv.next(s);
  if (drv.stepName !== lastStep) {
    console.log(`t=${s.playT.toFixed(2)} step=${drv.stepName} x=${s.player.x} y=${s.player.y} hp=${s.player.hp} relics=${s.relics.collected} sec=${s.section ?? '-'}`);
    lastStep = drv.stepName;
  }
  if (!keys) break;
  const jump = !!keys.jump;
  sim.step({ held: { left: !!keys.left, right: !!keys.right, jump }, pressed: { ...none.pressed, jump: jump && !prevJump } });
  prevJump = jump;
  for (const e of sim.drainEvents()) {
    evs.push(e);
    if (e.type === 'damage') console.log('DAMAGE', JSON.stringify(sim.snapshot().player));
  }
  if (sim.state.mode === 'won' || sim.state.mode === 'lost') break;
}
const s = sim.snapshot();
console.log('final', JSON.stringify({ mode: s.mode, playT: s.playT, hp: s.player.hp, relics: s.relics, respawns: s.respawns, x: s.player.x, y: s.player.y }));
console.log('events', evs.map((e) => `${e.t}:${e.type}${e.id ? '(' + e.id + ')' : ''}${e.surface ? '@' + e.surface : ''}`).join(' '));
