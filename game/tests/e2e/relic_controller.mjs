// Browser e2e controller for Relic Zero (test build). Each tick it reads the read-only snapshot and sends REAL
// key events (CDP Input.dispatchKeyEvent) according to the reference route in ../route.mjs. It never writes
// game state.
import { createRouteDriver } from '../route.mjs';

const CODES = { left: 'ArrowLeft', right: 'ArrowRight', jump: 'Space' };

export async function drive(h) {
  const drv = createRouteDriver();
  const held = { left: false, right: false, jump: false };
  let lastStep = '';
  const t0 = h.elapsedMs();
  while (h.elapsedMs() - t0 < 120000) {
    const s = await h.snapshot();
    if (!s) throw new Error('snapshot unavailable (need test build)');
    if (s.mode === 'won') break;
    if (s.mode === 'lost') throw new Error(`lost during route at step ${drv.stepName}`);
    const keys = drv.next(s) || {};
    if (drv.stepName !== lastStep) {
      h.log(`t=${s.playT} step=${drv.stepName} x=${s.player.x} y=${s.player.y} hp=${s.player.hp} relics=${s.relics.collected}`);
      lastStep = drv.stepName;
    }
    for (const k of Object.keys(CODES)) {
      const want = !!keys[k];
      if (want !== held[k]) {
        await h.key(CODES[k], want ? 'down' : 'up');
        held[k] = want;
      }
    }
    await h.wait(8);
  }
  for (const k of Object.keys(CODES)) if (held[k]) await h.key(CODES[k], 'up');
}
