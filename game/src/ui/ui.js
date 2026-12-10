// DOM overlay UI: title, HUD, pause, win/lose, touch controls, mute, behind-the-scenes proof panel.
// UI reads sim snapshots and consumes events; it never mutates simulation state directly. The only exception
// is input.press(), which goes through the same action channel as the keyboard.
export function createUI(root, { input, level, assetsBase, onToggleLayer, onReducedMotion, onMute }) {
  const $ = (sel) => root.querySelector(sel);
  const hud = $('#hud');
  const relicsEl = $('#hud-relics');
  const heartsEl = $('#hud-hearts');
  const timeEl = $('#hud-time');
  const objEl = $('#hud-objective');
  const countEl = $('#hud-count');
  const toast = $('#toast');
  const panels = {
    title: $('#panel-title'),
    paused: $('#panel-pause'),
    won: $('#panel-win'),
    lost: $('#panel-lose'),
  };
  let lastMode = null;
  let toastT = 0;
  let lastHud = '';

  // RZ-P5: every relic count in the UI comes from the loaded level (world = 7, classic = 3), never a literal.
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const word = (n) => WORDS[n] ?? String(n);
  $('#title-tag').textContent = `Recover the ${word(level.relic_total)} relic crystals and awaken the temple door.`;
  $('#win-count').textContent = word(level.relic_total);

  // relic icons use the extracted crystal sprites (same pixels as the game objects)
  relicsEl.innerHTML = level.relics
    .map((r, i) => `<img class="relic-icon" data-i="${i}" alt="relic ${i + 1}" src="${assetsBase}${level.sprites[r.sprite].file}">`)
    .join('');

  for (const b of root.querySelectorAll('[data-action]')) input.bindButton(b);
  for (const b of root.querySelectorAll('[data-press]')) {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      input.press(b.dataset.press);
      b.blur();
    });
  }

  const muteBtn = $('#btn-mute');
  const mutePauseBtn = $('#btn-mute-pause'); // RZ-C2: touch players lost the topbar; same handler here
  const setMuteLabel = (m) => {
    muteBtn.setAttribute('aria-pressed', String(m));
    muteBtn.textContent = m ? 'Sound: off' : 'Sound: on';
    if (mutePauseBtn) {
      mutePauseBtn.setAttribute('aria-pressed', String(m));
      mutePauseBtn.textContent = m ? 'Sound: off' : 'Sound: on';
    }
  };
  muteBtn.addEventListener('click', () => {
    onMute();
    muteBtn.blur();
  });
  if (mutePauseBtn) {
    mutePauseBtn.addEventListener('click', () => {
      onMute();
      mutePauseBtn.blur();
    });
  }

  const rm = $('#opt-reduced-motion');
  if (rm) {
    rm.checked = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    onReducedMotion(rm.checked);
    rm.addEventListener('change', () => onReducedMotion(rm.checked));
  }

  // behind-the-scenes panel
  const bts = $('#panel-bts');
  let btsPaused = false;
  function setBts(open) {
    bts.hidden = !open;
    document.body.classList.toggle('bts-open', open);
    if (open) {
      btsPaused = lastMode === 'play';
      if (btsPaused) input.press('pause');
      const img = $('#bts-source');
      if (!img.src) img.src = assetsBase + level.source_image;
    } else if (btsPaused) {
      btsPaused = false;
      if (lastMode === 'paused') input.press('pause'); // resume what the panel paused
    }
  }
  $('#btn-bts').addEventListener('click', () => {
    setBts(bts.hidden);
    $('#btn-bts').blur();
  });
  // RZ-C2: touch layouts hide the topbar, so the Layers panel also lives in the pause panel.
  const btsPauseBtn = $('#btn-bts-pause');
  if (btsPauseBtn) {
    btsPauseBtn.addEventListener('click', () => {
      setBts(true); // open from the pause panel (pause panel hides while bts-open)
      btsPauseBtn.blur();
    });
  }
  $('#bts-close').addEventListener('click', () => setBts(false));
  for (const cb of root.querySelectorAll('#bts-layers input[type=checkbox]')) {
    cb.addEventListener('change', () => onToggleLayer(cb.value, cb.checked));
  }

  function showToast(text, dur = 1.6) {
    toast.textContent = text;
    toast.classList.add('show');
    toastT = dur;
  }

  function onEvent(ev) {
    switch (ev.type) {
      case 'collect':
        showToast(ev.count < ev.total ? `Relic ${ev.count} / ${ev.total}` : 'All relics found!');
        break;
      case 'unlock':
        showToast(ev.role === 'gate' ? 'The gate lifts. Press on!' : 'The temple door awakens. Enter it!', 2.4);
        break;
      case 'checkpoint':
        showToast('Checkpoint', 1.4);
        break;
      case 'respawn':
        showToast(ev.reason === 'pit' ? 'Fell into the pit. Back at the checkpoint.' : 'Back at the checkpoint.', 1.8);
        break;
      case 'hint':
        showToast(`The door is sealed. ${ev.need} relic${ev.need === 1 ? '' : 's'} missing.`);
        break;
      case 'stomp':
        showToast(ev.id === 'enemy_orb_drone' ? 'Drone disabled!' : 'Crawler disabled!', 1.0);
        break;
      case 'win':
        $('#win-time').textContent = ev.time.toFixed(1);
        $('#win-hearts').textContent = String(ev.hp);
        $('#win-count').textContent = word(ev.relics ?? ev.total ?? level.relic_total);
        break;
      default:
        break;
    }
  }

  // Objective text for the section the explorer is in (DESIGN: per-stage objective). Legacy single-section levels
  // keep the original two lines.
  function objectiveText(snap) {
    const sec = (level.sections || []).find((x) => x.id === snap.section);
    if (!sec || !sec.objective) {
      return snap.doorOpen ? 'Enter the glowing temple door' : `Collect the relics (${snap.relics.collected}/${snap.relics.total})`;
    }
    const here = (level.doors || []).filter((d) => d.section === sec.id);
    const allOpen = here.length > 0 && here.every((d) => snap.doors.find((x) => x.id === d.id)?.open);
    return allOpen && sec.objective_open ? sec.objective_open : sec.objective;
  }

  function update(snap, dt) {
    if (snap.mode !== lastMode) {
      for (const [m, el] of Object.entries(panels)) el.hidden = m !== snap.mode;
      hud.hidden = snap.mode === 'title';
      document.body.dataset.mode = snap.mode;
      lastMode = snap.mode;
    }
    const key = `${snap.relics.collected}|${snap.player.hp}|${Math.floor(snap.playT * 10)}|${snap.doorOpen}|${snap.section}|${snap.doors.map((d) => d.open).join(',')}`;
    if (key !== lastHud) {
      lastHud = key;
      relicsEl.querySelectorAll('.relic-icon').forEach((el) => {
        el.classList.toggle('got', snap.relics.ids.includes(level.relics[+el.dataset.i].id));
      });
      heartsEl.innerHTML = Array.from({ length: level.player.hp }, (_, i) => `<span class="heart${i < snap.player.hp ? '' : ' empty'}"></span>`).join('');
      timeEl.textContent = snap.playT.toFixed(1);
      objEl.textContent = objectiveText(snap);
      countEl.textContent = `Relics ${snap.relics.collected}/${snap.relics.total}`;
    }
    if (toastT > 0) {
      toastT -= dt;
      if (toastT <= 0) toast.classList.remove('show');
    }
  }

  return { update, onEvent, showToast, setMuted: setMuteLabel };
}
