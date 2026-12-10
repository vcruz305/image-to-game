/* Relic Zero STUB for the A9 harness. Not the game.
 * Mode machine: boot -> title -(Enter)-> play <-(Escape)-> paused
 *               play -> won when x >= 900 ; won -(R|Enter)-> play ; R restarts from play/paused.
 * Input: ArrowLeft/KeyA, ArrowRight/KeyD (held), Space/ArrowUp/KeyW (jump), Enter (confirm), Escape/KeyP (pause), KeyR (restart).
 * Blur clears held actions (not pressed edges). Hidden tab auto-pauses. Touch buttons use pointer events.
 * Test adapter (only with ?test=1): window.__RELIC_ZERO_TEST__ = {snapshot(), frames, errors, perf()}.
 */
(() => {
  'use strict';
  const TEST = new URLSearchParams(location.search).get('test') === '1';
  const body = document.body;
  const canvas = document.getElementById('c');
  const g = canvas.getContext('2d');
  const hud = document.getElementById('hud');

  const WORLD_W = 1920, GROUND_Y = 900, START_X = 100, SPEED = 300, WIN_X = 900, DT = 1 / 60;
  const RELIC_XS = [300, 600, 850];
  const KEYMAP = {
    ArrowLeft: ['left'], KeyA: ['left'],
    ArrowRight: ['right'], KeyD: ['right'],
    Space: ['jump', 'confirm'], ArrowUp: ['jump'], KeyW: ['jump'],
    Enter: ['confirm'],
    Escape: ['pause'], KeyP: ['pause'],
    KeyR: ['restart'],
  };
  const HELD = { left: false, right: false, jump: false };
  const edges = []; // pressed edges: 'confirm' | 'pause' | 'restart'

  let mode = 'title', t = 0, frames = 0, acc = 0, lastTs = null, prevTs = null, camX = 0;
  let player, relics;
  const perfSamples = [];
  const errorsList = [];

  function resetSim() {
    player = { x: START_X, y: GROUND_Y, vx: 0, vy: 0, onGround: true, hp: 3, facing: 1, anim: { clip: 'idle', t: 0 } };
    relics = RELIC_XS.map((x, i) => ({ id: i + 1, x, alive: true }));
    t = 0;
  }
  function setMode(m) { mode = m; body.dataset.mode = m; }

  function step() {
    while (edges.length) {
      const a = edges.shift();
      if (mode === 'title' && a === 'confirm') { resetSim(); setMode('play'); }
      else if (mode === 'play' && a === 'pause') setMode('paused');
      else if (mode === 'paused' && a === 'pause') setMode('play');
      else if (a === 'restart' && (mode === 'play' || mode === 'paused' || mode === 'won')) { resetSim(); setMode('play'); }
      else if (mode === 'won' && a === 'confirm') { resetSim(); setMode('play'); }
    }
    if (mode !== 'play') return;
    t += DT;
    const dir = (HELD.right ? 1 : 0) - (HELD.left ? 1 : 0);
    player.x = Math.max(0, Math.min(WORLD_W, player.x + dir * SPEED * DT));
    if (dir) { player.facing = dir; player.anim.clip = 'run'; } else player.anim.clip = 'idle';
    player.anim.t += DT;
    for (const r of relics) if (r.alive && Math.abs(player.x - r.x) < 60) r.alive = false;
    camX = Math.max(0, Math.min(WORLD_W - 1280, player.x - 320));
    if (player.x >= WIN_X) setMode('won');
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b1d1a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#23483f'; g.fillRect(0, H * 0.8, W, H * 0.2);
    if (player) {
      const sx = (x) => x - camX;
      g.fillStyle = '#e8c35a';
      for (const r of relics) if (r.alive) { g.beginPath(); g.arc(sx(r.x), H * 0.7, 14, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#7fd1ff';
      g.fillRect(sx(player.x) - 25, H * 0.8 - 60, 50, 60);
    }
    g.fillStyle = '#d9f2e6';
    g.font = '20px monospace';
    g.fillText(mode.toUpperCase(), 16, H - 120);
    const hudText = player ? `mode=${mode} x=${player.x.toFixed(1)} relics=${relics.filter((r) => !r.alive).length}/${relics.length}` : `mode=${mode}`;
    if (hud.textContent !== hudText) hud.textContent = hudText;
  }

  function frame(ts) {
    requestAnimationFrame(frame);
    if (prevTs !== null && TEST) perfSamples.push(ts - prevTs);
    prevTs = ts;
    if (lastTs === null) lastTs = ts;
    const dt = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 5) { step(); acc -= DT; n++; }
    if (n === 5) acc = 0;
    frames++;
    draw();
  }

  // Input
  window.addEventListener('keydown', (e) => {
    const acts = KEYMAP[e.code];
    if (!acts) return;
    e.preventDefault();
    for (const a of acts) {
      if (a === 'left' || a === 'right' || a === 'jump') HELD[a] = true;
      else if (!e.repeat) edges.push(a);
    }
  });
  window.addEventListener('keyup', (e) => {
    const acts = KEYMAP[e.code];
    if (!acts) return;
    for (const a of acts) if (a === 'left' || a === 'right' || a === 'jump') HELD[a] = false;
  });
  // Focus loss: clear held actions. Pressed edges are kept.
  window.addEventListener('blur', () => { HELD.left = HELD.right = HELD.jump = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      HELD.left = HELD.right = HELD.jump = false;
      if (mode === 'play') setMode('paused');
    }
  });

  // Touch buttons (pointer events, capture, cancel-safe)
  for (const btn of document.querySelectorAll('[data-touch]')) {
    const a = btn.dataset.touch;
    const down = (e) => {
      e.preventDefault();
      try { btn.setPointerCapture(e.pointerId); } catch {}
      HELD[a] = true;
      if (a === 'jump') edges.push('confirm');
    };
    const up = () => { HELD[a] = false; };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
  }

  if (TEST) {
    window.addEventListener('error', (e) => errorsList.push(String(e.message)));
    window.__RELIC_ZERO_TEST__ = {
      snapshot() {
        return JSON.parse(JSON.stringify({
          mode,
          t,
          player,
          relics: { collected: relics ? relics.filter((r) => !r.alive).length : 0, total: relics ? relics.length : RELIC_XS.length },
          enemies: [],
          doorOpen: false,
          won: mode === 'won',
          lost: false,
          cam: { x: camX, y: 180 },
        }));
      },
      get frames() { return frames; },
      errors: errorsList,
      perf() { return perfSamples.splice(0, perfSamples.length); },
    };
  }

  resetSim();
  setMode('title');
  requestAnimationFrame(frame);
})();
