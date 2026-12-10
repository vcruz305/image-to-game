// Keyboard + touch input mapped to the contract's actions.
// held: left/right/jump (true while any bound key or touch pointer is down)
// pressed: edge flags consumed by sample(), which the game calls once per fixed simulation step.
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'jump', ArrowUp: 'jump', KeyW: 'jump',
  Escape: 'pause', KeyP: 'pause',
  KeyR: 'restart',
  Enter: 'confirm',
  KeyM: 'mute',
};
const HELD = ['left', 'right', 'jump'];
const PRESSED = ['jump', 'pause', 'restart', 'confirm', 'mute'];

export function createInput(win = window) {
  const keyCodes = new Set();
  const touch = { left: new Set(), right: new Set(), jump: new Set() };
  const pressed = Object.fromEntries(PRESSED.map((a) => [a, false]));

  const heldOf = (a) => {
    for (const c of keyCodes) if (KEYMAP[c] === a) return true;
    return touch[a] ? touch[a].size > 0 : false;
  };

  function onKeyDown(e) {
    const a = KEYMAP[e.code];
    if (!a) return;
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
    if (typing) return;
    e.preventDefault(); // only bound game keys; other keys keep their default behaviour
    if (e.repeat) return;
    keyCodes.add(e.code);
    if (a === 'jump') {
      pressed.jump = true;
      if (e.code === 'Space') pressed.confirm = true;
    } else if (a in pressed) {
      pressed[a] = true;
    }
  }

  function onKeyUp(e) {
    if (KEYMAP[e.code]) keyCodes.delete(e.code);
  }

  function clear() {
    keyCodes.clear();
    for (const s of Object.values(touch)) s.clear();
  }

  win.addEventListener('keydown', onKeyDown, { passive: false });
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('blur', clear);
  win.document.addEventListener('visibilitychange', () => {
    if (win.document.visibilityState !== 'visible') clear();
  });

  // Touch/pointer buttons: <button data-action="left|right|jump|pause">.
  function bindButton(el) {
    const a = el.dataset.action;
    const release = (e) => {
      if (touch[a]) touch[a].delete(e.pointerId);
      el.classList.remove('down');
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* capture is best effort */ }
      el.classList.add('down');
      if (touch[a]) touch[a].add(e.pointerId);
      if (a === 'jump') pressed.jump = true;
      if (a === 'pause') pressed.pause = true;
    });
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  return {
    bindButton,
    clear,
    press(a) {
      if (a in pressed) pressed[a] = true;
    },
    sample() {
      const out = {
        held: Object.fromEntries(HELD.map((a) => [a, heldOf(a)])),
        pressed: { ...pressed },
      };
      for (const k of PRESSED) pressed[k] = false;
      return out;
    },
    peekHeld: () => Object.fromEntries(HELD.map((a) => [a, heldOf(a)])),
  };
}
