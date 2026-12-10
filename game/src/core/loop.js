// Fixed-step game loop: simulation at a constant dt, rendering once per animation frame with an
// interpolation factor. Long frames are clamped and catch-up steps are capped so a stalled tab cannot
// spiral; the leftover is dropped (the game slows briefly instead of teleporting).
export function createLoop({ step, render, dt = 1 / 60, maxFrame = 0.1, maxSteps = 5 }) {
  let acc = 0;
  let last = null;
  let raf = 0;
  let running = false;

  function frame(ts) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const now = ts / 1000;
    if (last === null) last = now;
    const frameDt = Math.min(Math.max(now - last, 0), maxFrame);
    last = now;
    acc += frameDt;
    let n = 0;
    while (acc >= dt && n < maxSteps) {
      step(dt);
      acc -= dt;
      n++;
    }
    if (n === maxSteps && acc >= dt) acc = 0;
    render(acc / dt, frameDt, ts);
  }

  return {
    start() {
      if (running) return;
      running = true;
      last = null;
      acc = 0;
      raf = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    get running() {
      return running;
    },
  };
}
