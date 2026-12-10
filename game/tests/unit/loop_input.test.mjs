// A9b: fixed-step loop timing under a stubbed requestAnimationFrame, and input edge/held handling.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createLoop } from '../../src/core/loop.js';
import { createInput } from '../../src/core/input.js';

// ---------------------------------------------------------------- manual rAF scheduler
function installRaf() {
  const saved = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
  let pending = [];
  let nextId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    pending.push({ id, cb });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    pending = pending.filter((p) => p.id !== id);
  };
  return {
    // Fires the pending frame callbacks with timestamp ts (milliseconds, like rAF).
    fire(ts) {
      const batch = pending;
      pending = [];
      for (const p of batch) p.cb(ts);
    },
    get pending() {
      return pending.length;
    },
    restore() {
      globalThis.requestAnimationFrame = saved.raf;
      globalThis.cancelAnimationFrame = saved.caf;
    },
  };
}

// Seeded PRNG (mulberry32) so jittery schedules are reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Runs a loop over a list of frame timestamps (ms). The first timestamp only primes the loop.
function drive(timestamps, opts = {}) {
  const raf = installRaf();
  try {
    let steps = 0;
    const perFrame = [];
    let frameSteps = 0;
    const loop = createLoop({
      step: () => {
        steps++;
        frameSteps++;
      },
      render: () => {},
      dt: 1 / 60,
      maxFrame: opts.maxFrame ?? 0.1,
      maxSteps: opts.maxSteps ?? 5,
    });
    loop.start();
    for (const ts of timestamps) {
      frameSteps = 0;
      raf.fire(ts);
      perFrame.push(frameSteps);
    }
    loop.stop();
    return { steps, perFrame };
  } finally {
    raf.restore();
  }
}

const TOTAL_MS = 10000;

describe('loop: frame-rate independence (10 s of wall time)', () => {
  test('60 Hz gives 600 fixed steps (+-1)', () => {
    const ts = [];
    for (let k = 0; k * (1000 / 60) <= TOTAL_MS + 1e-9; k++) ts.push(k * (1000 / 60));
    const { steps } = drive(ts);
    assert.ok(Math.abs(steps - 600) <= 1, `steps=${steps}`);
  });

  test('30 Hz gives 600 fixed steps (+-1)', () => {
    const ts = [];
    for (let k = 0; k * (1000 / 30) <= TOTAL_MS + 1e-9; k++) ts.push(k * (1000 / 30));
    const { steps } = drive(ts);
    assert.ok(Math.abs(steps - 600) <= 1, `steps=${steps}`);
  });

  test('144 Hz gives 600 fixed steps (+-1)', () => {
    const ts = [];
    for (let k = 0; k * (1000 / 144) <= TOTAL_MS + 1e-9; k++) ts.push(k * (1000 / 144));
    const { steps } = drive(ts);
    assert.ok(Math.abs(steps - 600) <= 1, `steps=${steps}`);
  });

  for (const seed of [1, 42, 20261208]) {
    test(`seeded jittery schedule (seed ${seed}, intervals 1..60 ms) gives 600 fixed steps (+-1)`, () => {
      const rnd = mulberry32(seed);
      const ts = [0];
      let now = 0;
      while (now < TOTAL_MS) {
        // Gaps stay under 60 ms: with maxSteps=5 (83 ms of sim per frame), longer frames drop time by design.
        const gap = 1 + rnd() * 59;
        now = Math.min(now + gap, TOTAL_MS);
        ts.push(now);
      }
      assert.equal(ts[ts.length - 1], TOTAL_MS);
      const { steps, perFrame } = drive(ts);
      assert.ok(Math.abs(steps - 600) <= 1, `steps=${steps} over ${ts.length - 1} frames`);
      assert.ok(perFrame.every((n) => n <= 5), 'no frame exceeds maxSteps');
    });
  }

  test('a 5 s stall is clamped: the stall frame runs exactly maxSteps (5) fixed steps, not 300', () => {
    // 1 s at 60 Hz, then a single 5 s gap, then 1 s at 60 Hz.
    const ts = [];
    for (let k = 0; k <= 60; k++) ts.push(k * (1000 / 60)); // 0 .. 1000 ms
    const stallAt = 1000 + 5000;
    ts.push(stallAt);
    const tail = [];
    for (let k = 1; k <= 60; k++) tail.push(stallAt + k * (1000 / 60));
    ts.push(...tail);
    const { steps, perFrame } = drive(ts);
    const stallIdx = 61; // index of the stall frame in ts; perFrame[0] is the priming frame
    assert.equal(perFrame[stallIdx], 5, 'stall frame ran maxSteps');
    assert.ok(perFrame.every((n) => n <= 5), 'no frame exceeds maxSteps');
    // Normal time adds about 2 s of steps (120); the stall must not add 300 steps.
    assert.ok(steps <= 120 + 5 + 2, `total steps=${steps}`);
    assert.ok(steps >= 120 + 5 - 2, `total steps=${steps}`);
  });

  test('after a stall the loop keeps running at the normal rate (no spiral of death)', () => {
    const ts = [0, 5000];
    for (let k = 1; k <= 600; k++) ts.push(5000 + k * (1000 / 60));
    const { perFrame } = drive(ts);
    const tailSteps = perFrame.slice(2).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(tailSteps - 600) <= 1, `10 s after the stall: ${tailSteps} steps`);
  });
});

describe('loop: start/stop', () => {
  test('stop() cancels the pending frame and no more steps run', () => {
    const raf = installRaf();
    try {
      let steps = 0;
      const loop = createLoop({ step: () => steps++, render: () => {} });
      loop.start();
      raf.fire(0);
      raf.fire(100);
      loop.stop();
      assert.equal(raf.pending, 0, 'no frame is pending after stop');
      raf.fire(200);
      assert.equal(steps, 5, 'frame at t=100 ran 5 steps (maxSteps); nothing after stop');
      assert.equal(loop.running, false);
    } finally {
      raf.restore();
    }
  });
});

// ---------------------------------------------------------------- input
function fakeWindow() {
  const winHandlers = {};
  const docHandlers = {};
  const doc = {
    visibilityState: 'visible',
    addEventListener(type, fn) {
      (docHandlers[type] ||= []).push(fn);
    },
    fire(type) {
      for (const fn of docHandlers[type] || []) fn({});
    },
  };
  return {
    document: doc,
    addEventListener(type, fn) {
      (winHandlers[type] ||= []).push(fn);
    },
    fire(type, ev = {}) {
      for (const fn of winHandlers[type] || []) fn(ev);
    },
  };
}

const keyEv = (code, extra = {}) => ({ code, repeat: false, target: { tagName: 'BODY' }, preventDefault() { this.prevented = true; }, ...extra });

describe('input', () => {
  let win;
  let input;
  before(() => {
    win = fakeWindow();
    input = createInput(win);
  });

  test('held left/right/jump follow keydown/keyup; sample() reports held without consuming it', () => {
    win.fire('keydown', keyEv('ArrowLeft'));
    const a = input.sample();
    assert.equal(a.held.left, true);
    assert.equal(a.held.right, false);
    const b = input.sample();
    assert.equal(b.held.left, true, 'held persists across samples');
    win.fire('keyup', keyEv('ArrowLeft'));
    assert.equal(input.sample().held.left, false);
  });

  test('pressed flags are edge-triggered and consumed by sample()', () => {
    win.fire('keydown', keyEv('KeyW'));
    const first = input.sample();
    assert.equal(first.pressed.jump, true, 'jump edge seen once');
    const second = input.sample();
    assert.equal(second.pressed.jump, false, 'edge consumed');
    assert.equal(second.held.jump, true, 'held still true while the key is down');
    win.fire('keyup', keyEv('KeyW'));
  });

  test('Space sets jump and confirm (edge); Escape sets pause; KeyR sets restart; Enter sets confirm', () => {
    win.fire('keydown', keyEv('Space'));
    const s = input.sample();
    assert.equal(s.pressed.jump, true);
    assert.equal(s.pressed.confirm, true);
    win.fire('keyup', keyEv('Space'));
    win.fire('keydown', keyEv('Escape'));
    assert.equal(input.sample().pressed.pause, true);
    win.fire('keyup', keyEv('Escape'));
    win.fire('keydown', keyEv('KeyR'));
    assert.equal(input.sample().pressed.restart, true);
    win.fire('keyup', keyEv('KeyR'));
    win.fire('keydown', keyEv('Enter'));
    assert.equal(input.sample().pressed.confirm, true);
    win.fire('keyup', keyEv('Enter'));
  });

  test('key repeat does not re-trigger pressed.jump', () => {
    const ev = keyEv('Space');
    win.fire('keydown', ev);
    assert.equal(input.sample().pressed.jump, true, 'first press');
    win.fire('keydown', keyEv('Space', { repeat: true }));
    win.fire('keydown', keyEv('Space', { repeat: true }));
    const s = input.sample();
    assert.equal(s.pressed.jump, false, 'auto-repeat ignored');
    assert.equal(s.held.jump, true, 'still held');
    win.fire('keyup', keyEv('Space'));
    win.fire('keydown', keyEv('Space'));
    assert.equal(input.sample().pressed.jump, true, 'a new physical press counts again');
    win.fire('keyup', keyEv('Space'));
  });

  test('unbound keys are ignored and not prevented', () => {
    const ev = keyEv('KeyQ');
    win.fire('keydown', ev);
    const s = input.sample();
    assert.deepEqual(s.held, { left: false, right: false, jump: false });
    assert.equal(Object.values(s.pressed).some(Boolean), false);
    assert.equal(ev.prevented, undefined);
  });

  test('keys typed into an INPUT or TEXTAREA are not captured', () => {
    win.fire('keydown', keyEv('ArrowRight', { target: { tagName: 'INPUT' } }));
    assert.equal(input.sample().held.right, false);
    win.fire('keydown', keyEv('KeyD', { target: { tagName: 'TEXTAREA' } }));
    assert.equal(input.sample().held.right, false);
  });

  test('held keys clear on window blur', () => {
    win.fire('keydown', keyEv('ArrowRight'));
    assert.equal(input.sample().held.right, true, 'held before blur');
    win.fire('blur');
    assert.equal(input.sample().held.right, false, 'cleared by blur');
    assert.deepEqual(input.peekHeld(), { left: false, right: false, jump: false });
    // The key is still physically down, so no keyup arrives. Nothing re-adds it.
    assert.equal(input.sample().held.right, false, 'stays cleared while still no new keydown');
  });

  test('held keys clear when the document becomes hidden, but not when visible', () => {
    win.fire('keydown', keyEv('ArrowLeft'));
    assert.equal(input.peekHeld().left, true);
    win.document.visibilityState = 'visible';
    win.document.fire('visibilitychange');
    assert.equal(input.peekHeld().left, true, 'visible does not clear');
    win.document.visibilityState = 'hidden';
    win.document.fire('visibilitychange');
    assert.equal(input.peekHeld().left, false, 'hidden clears');
    win.document.visibilityState = 'visible';
    win.fire('keyup', keyEv('ArrowLeft'));
  });

  test('touch buttons: pointerdown holds and edge-presses jump; pointerup releases; blur clears touch', () => {
    const handlers = {};
    const el = {
      dataset: { action: 'jump' },
      classList: { add() {}, remove() {} },
      setPointerCapture() {},
      addEventListener(type, fn) {
        handlers[type] = fn;
      },
    };
    input.bindButton(el);
    handlers.pointerdown({ pointerId: 7, preventDefault() {} });
    const s = input.sample();
    assert.equal(s.held.jump, true, 'touch holds jump');
    assert.equal(s.pressed.jump, true, 'touch edge-presses jump');
    assert.equal(input.sample().pressed.jump, false, 'edge consumed');
    handlers.pointerup({ pointerId: 7 });
    assert.equal(input.sample().held.jump, false, 'released on pointerup');
    handlers.pointerdown({ pointerId: 8, preventDefault() {} });
    assert.equal(input.peekHeld().jump, true);
    win.fire('blur');
    assert.equal(input.peekHeld().jump, false, 'blur clears a held touch');
  });
});
