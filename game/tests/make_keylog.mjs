// Generate a timed key script from a headless run of the reference route controller in the real simulation
// (frame-exact, no network latency). Replaying it in a browser sends real key events at those times.
// Usage: node tests/make_keylog.mjs OUT.json
import { readFileSync, writeFileSync } from 'node:fs';
import { createSim } from '../src/game/sim.js';
import { createRouteDriver } from './route.mjs';

const level = JSON.parse(readFileSync(new URL('../levels/relic-zero.level.json', import.meta.url)));
const sim = createSim(level);
const drv = createRouteDriver();
const none = { left: false, right: false, jump: false };
const CODES = { left: 'ArrowLeft', right: 'ArrowRight', jump: 'Space' };
sim.step({ held: none, pressed: { confirm: true } }); // Enter (sent separately by the capture driver)
const held = { ...none };
const events = [];
let prevJump = false;
for (let f = 0; f < 60 * 90; f++) {
  const s = sim.snapshot();
  const keys = drv.next(s);
  if (!keys) break;
  for (const k of Object.keys(CODES)) {
    const want = !!keys[k];
    if (want !== held[k]) {
      events.push({ at_ms: Math.round(((f + 1) * 1000) / 60), key: CODES[k], type: want ? 'down' : 'up' });
      held[k] = want;
    }
  }
  const jump = !!keys.jump;
  sim.step({ held: { left: !!keys.left, right: !!keys.right, jump }, pressed: { jump: jump && !prevJump } });
  prevJump = jump;
  sim.drainEvents();
  if (sim.state.mode !== 'play') break;
}
for (const k of Object.keys(CODES)) if (held[k]) events.push({ at_ms: events.at(-1).at_ms + 17, key: CODES[k], type: 'up' });
const s = sim.snapshot();
writeFileSync(process.argv[2], JSON.stringify({ source: 'headless sim run of tests/route.mjs', sim_result: { mode: s.mode, playT: s.playT, hp: s.player.hp, relics: s.relics.collected }, events }, null, 1));
console.log(JSON.stringify({ mode: s.mode, playT: s.playT, hp: s.player.hp, events: events.length }));
