// game/tests/e2e/fixture/controller.mjs
// Tiny example controller for the stub fixture. Drives ONLY through real key events
// (h.hold) and reads state through h.snapshot()/h.mode(). It never writes game state.
export async function drive(h) {
  h.log('controller: hold ArrowRight until mode is won');
  for (;;) {
    const s = await h.snapshot();
    const mode = s ? s.mode : await h.mode();
    if (mode === 'won') break;
    if (s && s.player.x > 500 && !h.__jumped) {
      h.__jumped = true;
      await h.tap('Space'); // exercise a second key without affecting the stub
    }
    await h.hold('ArrowRight', 100);
  }
  h.log('controller: saw won, returning');
}
