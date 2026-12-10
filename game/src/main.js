// Relic Zero entry point: load level + assets, then wire input -> fixed-step sim -> renderer/UI/audio.
import { createLoop } from './core/loop.js';
import { createInput } from './core/input.js';
import { createSim } from './game/sim.js';
import { normalizeLevel } from './game/level.js';
import { createRenderer } from './render/renderer.js';
import { loadAssets } from './render/assets.js';
import { createUI } from './ui/ui.js';
import { createAudio } from './audio/sfx.js';
import { TEST_BUILD, DEV } from './buildflags.js';

const ASSETS = 'assets/';

async function boot() {
  const errBox = document.getElementById('error');
  const loading = document.getElementById('loading');
  const bar = document.getElementById('loading-bar');
  const t0 = performance.now();
  try {
    // default: the three-section world; ?level=classic loads the original single-screen level
    const classic = new URLSearchParams(location.search).get('level') === 'classic';
    const levelFile = classic ? 'levels/relic-zero.level.json' : 'levels/relic-zero-world.level.json';
    const level = normalizeLevel(await (await fetch(levelFile)).json());
    const fxDefs = await (await fetch(ASSETS + level.fx_manifest)).json();
    // RZ-8: frame atlas for the explorer (default world). The rig path (classic) does not load it.
    const atlasMeta = level.player.player_render === 'atlas' && level.player.atlas
      ? await (await fetch(ASSETS + level.player.atlas.file)).json()
      : null;
    const entries = [
      ...level.layers.map((l) => [l.id, l.file]), // every section's layers, flattened (asset root = ASSETS)
      ...Object.entries(level.sprites).map(([id, s]) => [id, s.file]),
      ...Object.entries(fxDefs.items).map(([id, d]) => ['fx:' + id, d.file]),
      ...(level.player.rig && level.player.player_render !== 'atlas' ? Object.entries(level.player.rig.parts).map(([id, d]) => ['rig:' + id, d.file]) : []),
      ...(atlasMeta ? [['player:atlas', 'player/' + atlasMeta.image]] : []), // RZ-8 explorer frames (assets/player)
    ];
    const assets = await loadAssets(ASSETS, entries, (f) => {
      bar.style.width = `${Math.round(f * 100)}%`;
    });

    const canvas = document.getElementById('game');
    const input = createInput(window);
    const sim = createSim(level);
    const debug = DEV && new URLSearchParams(location.search).has('debug');
    const renderer = createRenderer(canvas, assets, level, fxDefs, { debug, atlas: atlasMeta });
    const audio = createAudio({ volume: 0.4 });
    let muted = false;
    const ui = createUI(document.body, {
      input,
      level,
      assetsBase: ASSETS,
      onToggleLayer: (id, on) => (on ? renderer.hidden.delete(id) : renderer.hidden.add(id)),
      onReducedMotion: (v) => renderer.setReducedMotion(v),
      onMute: () => {
        muted = !muted;
        audio.setMuted(muted);
        ui.setMuted(muted);
      },
    });
    ui.setMuted(false);

    const fit = () => {
      const stage = document.getElementById('stage');
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = Math.min(vw, (vh * 16) / 9);
      stage.style.width = `${Math.floor(w)}px`;
      stage.style.height = `${Math.floor((w * 9) / 16)}px`;
      renderer.resize();
    };
    window.addEventListener('resize', fit);
    fit();

    // audio unlock on first user gesture (no autoplay dependency)
    const unlock = () => {
      audio.unlock();
      audio.ambient(true);
    };
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });

    // auto-pause when the tab is hidden or the window loses focus
    const autoPause = () => {
      if (sim.state.mode === 'play') input.press('pause');
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') {
        autoPause();
        sim.step(input.sample()); // apply the pause immediately: rAF does not run in hidden tabs
      }
    });
    window.addEventListener('blur', autoPause);

    const frameTimes = [];
    let frames = 0;
    let lastTs = 0;
    const loop = createLoop({
      step: () => {
        const inp = input.sample();
        if (inp.pressed.mute) {
          muted = !muted;
          audio.setMuted(muted);
          ui.setMuted(muted);
        }
        sim.step(inp);
        for (const ev of sim.drainEvents()) {
          renderer.onEvent(ev, sim);
          ui.onEvent(ev);
          audio.play(ev.type, ev);
        }
      },
      render: (alpha, frameDt, ts) => {
        renderer.draw(sim, alpha, frameDt);
        ui.update(sim.snapshot(), frameDt);
        frames++;
        if (lastTs) {
          frameTimes.push(ts - lastTs);
          if (frameTimes.length > 20000) frameTimes.splice(0, 10000);
        }
        lastTs = ts;
      },
    });
    loading.hidden = true;
    document.body.dataset.ready = '1';
    document.body.dataset.loadMs = String(Math.round(performance.now() - t0));
    loop.start();

    if (TEST_BUILD) {
      // adapter for automated tests (absent from the release build). snapshot/perf/renderInfo are reads; teleport is
      // the only write and exists so screenshots can frame a camera position (camera = player x - 628 at facing +1)
      window.__RELIC_ZERO_TEST__ = Object.freeze({
        snapshot: () => sim.snapshot(),
        teleport: (x, y) => sim.teleport(x, y),
        get frames() { return frames; },
        errors: [],
        perf: () => frameTimes.splice(0, frameTimes.length),
        renderInfo: () => ({ scale: renderer.scale, dpr: renderer.dpr, canvas: [canvas.width, canvas.height] }),
      });
    }
  } catch (e) {
    loading.hidden = true;
    errBox.hidden = false;
    errBox.textContent = `Relic Zero failed to start:\n${e.message || e}`;
    document.body.dataset.mode = 'error';
    console.error(e);
  }
}

boot();
