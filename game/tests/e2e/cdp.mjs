// game/tests/e2e/cdp.mjs
// Zero-dependency Chrome DevTools Protocol client for the Relic Zero e2e harness.
// Requires Node >= 22 (global fetch + WebSocket). No npm packages.
//
// Exports:
//   launchChrome({chromePath, width, height, headless, extraArgs}) -> {port, httpBase, wsUrl, close()}
//   attach(httpBase, {viewport, dpr, mobile}) -> CdpPage (new about:blank target, network policy installed)
//   browserInfo(httpBase) -> Browser.getVersion result
//   Session  (send / on / waitForEvent)
//   CdpPage  (navigate, forceVisible, evaluate, key, hold, tap, touch, screenshot, setViewport, ...)
//   KEY_TABLE, isAllowedUrl, frameStats, sleep, waitFor

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Poll fn until it returns a truthy value. Errors thrown by fn count as "not yet".
export async function waitFor(fn, timeoutMs, intervalMs = 50) {
  const t0 = performance.now();
  for (;;) {
    let v;
    try {
      v = await fn();
    } catch {
      v = undefined;
    }
    if (v) return { ok: true, value: v, elapsedMs: Math.round(performance.now() - t0) };
    if (performance.now() - t0 >= timeoutMs) {
      return { ok: false, value: undefined, elapsedMs: Math.round(performance.now() - t0) };
    }
    await sleep(intervalMs);
  }
}

// Key table: Input.dispatchKeyEvent parameters. Lookup is by KeyboardEvent.code.
export const KEY_TABLE = {
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  KeyA: { key: 'a', code: 'KeyA', vk: 65 },
  KeyD: { key: 'd', code: 'KeyD', vk: 68 },
  KeyW: { key: 'w', code: 'KeyW', vk: 87 },
  KeyR: { key: 'r', code: 'KeyR', vk: 82 },
  KeyM: { key: 'm', code: 'KeyM', vk: 77 },
  KeyP: { key: 'p', code: 'KeyP', vk: 80 },
};

// Network policy: only loopback http(s)/ws(s) and data:/blob:/about: may load.
export function isAllowedUrl(u) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  if (x.protocol === 'data:' || x.protocol === 'blob:' || x.protocol === 'about:') return true;
  if (['http:', 'https:', 'ws:', 'wss:'].includes(x.protocol)) {
    return x.hostname === '127.0.0.1' || x.hostname === 'localhost';
  }
  return false;
}

// Frame-time statistics from rAF timestamps (ms). Nearest-rank percentiles.
export function frameStats(times) {
  const deltas = [];
  for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
  const n = deltas.length;
  if (n === 0) return { count: 0, median: null, p95: null, p99: null, max: null, over20ms: 0, frames: times.length };
  const sorted = [...deltas].sort((a, b) => a - b);
  const pct = (q) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))];
  const r = (v) => Math.round(v * 100) / 100;
  return {
    count: n,
    frames: times.length,
    median: r(pct(0.5)),
    p95: r(pct(0.95)),
    p99: r(pct(0.99)),
    max: r(sorted[n - 1]),
    over20ms: deltas.filter((d) => d > 20).length,
  };
}

// Injected before any page script on every new document. Captures window errors,
// unhandled rejections, resource load failures, window blur count, and rAF timestamps.
export const INIT_SCRIPT = `(() => {
  if (window.__e2eInstalled) return;
  window.__e2eInstalled = true;
  const errors = [];
  window.__e2eErrors = errors;
  window.__e2eBlurs = 0;
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) {
      errors.push({ source: 'resource', message: 'resource failed: <' + t.tagName.toLowerCase() + '> ' + (t.currentSrc || t.src || t.href || '') });
      return;
    }
    errors.push({ source: 'window', message: String(e.message), url: e.filename || '', line: e.lineno || 0,
      stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 600) : '' });
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    errors.push({ source: 'unhandledrejection', message: String((r && r.message) || r),
      stack: r && r.stack ? String(r.stack).slice(0, 600) : '' });
  });
  window.addEventListener('blur', (e) => { if (e.target === window) window.__e2eBlurs++; });
  const times = [];
  window.__rafTimes = times;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((ts) => { times.push(performance.now()); return cb(ts); });
})();`;

// ---------------------------------------------------------------------------
// Chrome launcher
// ---------------------------------------------------------------------------

// Chrome can keep writing to its profile for a moment after the browser exits
// (network-state flush), so retry the removal until the directory is gone.
async function removeProfile(dir) {
  for (let i = 0; i < 12; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* retry below */
    }
    if (!fs.existsSync(dir)) return true;
    await sleep(250);
  }
  return false;
}

function waitExit(child, ms) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
    const t = setTimeout(() => resolve(false), ms);
    child.once('exit', () => {
      clearTimeout(t);
      resolve(true);
    });
  });
}

export async function launchChrome({
  chromePath = '/usr/bin/google-chrome',
  width = 1280,
  height = 720,
  headless = true,
  extraArgs = [],
  startTimeoutMs = 20000,
} = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-e2e-chrome-'));
  const args = [
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--window-size=${width},${height}`,
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=Translate,OptimizationHints,MediaRouter',
    '--remote-allow-origins=*',
    ...(headless ? ['--headless=new'] : []),
    ...extraArgs,
  ];

  // detached: Chrome leads its own process group so close() signals exactly this browser's tree.
  const child = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let stderrTail = '';
  let closed = false;

  // Signal only this launch's process group (group id = child pid).
  const killGroup = (sig) => {
    try {
      process.kill(-child.pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        /* already gone */
      }
    }
  };

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      killGroup('SIGKILL');
      reject(new Error(`chrome did not print DevTools URL within ${startTimeoutMs}ms: ${stderrTail.slice(-800)}`));
    }, startTimeoutMs);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-16384);
      const m = stderrTail.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.once('exit', (code, sig) => {
      clearTimeout(timer);
      reject(new Error(`chrome exited before DevTools was ready (code=${code} sig=${sig}): ${stderrTail.slice(-800)}`));
    });
  });

  const port = Number(new URL(wsUrl).port);
  const httpBase = `http://127.0.0.1:${port}`;

  const close = async () => {
    if (closed) return true;
    closed = true;
    killGroup('SIGTERM');
    if (!(await waitExit(child, 5000))) {
      killGroup('SIGKILL');
      await waitExit(child, 5000);
    }
    // Let renderer/network children finish their shutdown writes before removing the profile.
    await sleep(300);
    return removeProfile(userDataDir);
  };

  return { port, httpBase, wsUrl, pid: child.pid, userDataDir, close };
}

// ---------------------------------------------------------------------------
// Session: one WebSocket, request/response + events in a single message handler
// ---------------------------------------------------------------------------

export class Session {
  constructor(ws, label = 'cdp') {
    this.ws = ws;
    this.label = label;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.internalErrors = [];
    this.closed = false;
    ws.onmessage = (ev) => this._onMessage(ev.data);
    ws.onclose = () => {
      this.closed = true;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`${label}: socket closed before response to ${p.method} (id ${id})`));
      }
      this.pending.clear();
    };
  }

  _onMessage(raw) {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      this.internalErrors.push(`${this.label}: unparsable CDP message`);
      return;
    }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`${p.method} failed: ${msg.error.message}${msg.error.data ? ` (${msg.error.data})` : ''}`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method) this._emit(msg.method, msg.params || {});
  }

  _emit(method, params) {
    const set = this.listeners.get(method);
    if (!set) return;
    for (const cb of [...set]) {
      try {
        const r = cb(params);
        if (r && typeof r.catch === 'function') {
          r.catch((e) => this.internalErrors.push(`listener ${method}: ${e.message}`));
        }
      } catch (e) {
        this.internalErrors.push(`listener ${method}: ${e.message}`);
      }
    }
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(cb);
    return () => this.listeners.get(method)?.delete(cb);
  }

  waitForEvent(method, pred = () => true, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let off = () => {};
      const timer = setTimeout(() => {
        off();
        reject(new Error(`timeout ${timeoutMs}ms waiting for event ${method}`));
      }, timeoutMs);
      off = this.on(method, (params) => {
        if (!pred(params)) return;
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (this.closed) return Promise.reject(new Error(`${this.label}: session closed (${method})`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`timeout ${timeoutMs}ms waiting for ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

// ---------------------------------------------------------------------------
// HTTP / target plumbing
// ---------------------------------------------------------------------------

async function httpJson(url, method = 'GET') {
  const r = await fetch(url, { method });
  if (!r.ok) throw new Error(`${method} ${url} -> HTTP ${r.status}`);
  return r.json();
}

function openWs(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error(`websocket open timeout: ${url}`));
    }, timeoutMs);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(ws);
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`websocket error: ${url}`));
    };
  });
}

async function newTarget(httpBase) {
  // Chrome >= 111 requires PUT for /json/new; GET kept as fallback for older builds.
  try {
    return await httpJson(`${httpBase}/json/new?about:blank`, 'PUT');
  } catch {
    return httpJson(`${httpBase}/json/new?about:blank`, 'GET');
  }
}

export async function browserInfo(httpBase) {
  const v = await httpJson(`${httpBase}/json/version`);
  const ws = await openWs(v.webSocketDebuggerUrl);
  const s = new Session(ws, 'browser');
  try {
    return await s.send('Browser.getVersion');
  } finally {
    s.close();
  }
}

// ---------------------------------------------------------------------------
// CdpPage: helpers bound to one page target
// ---------------------------------------------------------------------------

export class CdpPage {
  constructor({ s, httpBase, targetId }) {
    this.s = s;
    this.httpBase = httpBase;
    this.targetId = targetId;
    this.requests = [];
    this.byNetId = new Map();
    this.blocked = [];
    this.errors = [];
    this.harnessErrors = [];
    this.heldKeys = new Set();
    this.t0 = performance.now();
  }

  // Enable domains, install the error/rAF init script, and the Fetch network policy.
  // Called on a fresh about:blank target, before navigate().
  async prepare({ viewport, dpr = 1, mobile = false } = {}) {
    const s = this.s;
    await s.send('Page.enable');
    await s.send('Runtime.enable');
    await s.send('Log.enable');
    await s.send('Network.enable');
    await s.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SCRIPT });
    await s.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });

    s.on('Network.requestWillBeSent', (p) => {
      const existing = this.byNetId.get(p.requestId);
      if (existing) {
        existing.url = p.request.url; // redirect hop
        return;
      }
      const rec = {
        requestId: p.requestId,
        url: p.request.url,
        method: p.request.method,
        type: p.type || '',
        status: null,
        blocked: false,
        failed: null,
        t: Math.round(performance.now() - this.t0),
      };
      this.byNetId.set(p.requestId, rec);
      this.requests.push(rec);
    });
    s.on('Network.responseReceived', (p) => {
      const rec = this.byNetId.get(p.requestId);
      if (rec) rec.status = p.response.status;
    });
    s.on('Network.loadingFailed', (p) => {
      const rec = this.byNetId.get(p.requestId);
      if (rec && !rec.blocked) rec.failed = p.errorText;
    });
    s.on('Fetch.requestPaused', (p) => {
      const netId = p.networkId || p.requestId;
      const url = p.request.url;
      let rec = this.byNetId.get(netId);
      if (!rec) {
        rec = { requestId: netId, url, method: p.request.method, type: p.resourceType || '', status: null, blocked: false, failed: null, t: Math.round(performance.now() - this.t0) };
        this.byNetId.set(netId, rec);
        this.requests.push(rec);
      }
      if (isAllowedUrl(url)) {
        s.send('Fetch.continueRequest', { requestId: p.requestId }).catch((e) => this.harnessErrors.push(`continueRequest: ${e.message}`));
      } else {
        rec.blocked = true;
        this.blocked.push({ url, method: p.request.method, type: p.resourceType || '', reason: 'BlockedByClient', t: rec.t });
        s.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch((e) => this.harnessErrors.push(`failRequest: ${e.message}`));
      }
    });

    s.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      this.errors.push({ source: 'exception', message: (d.exception && d.exception.description) || d.text || 'exception', url: d.url || '', line: d.lineNumber });
    });
    s.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error' && p.type !== 'assert') return;
      const msg = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ');
      this.errors.push({ source: 'console', message: msg });
    });
    s.on('Log.entryAdded', (p) => {
      if (p.entry && p.entry.level === 'error') {
        this.errors.push({ source: `log:${p.entry.source}`, message: p.entry.text, url: p.entry.url || '' });
      }
    });
    s.on('Inspector.targetCrashed', () => this.errors.push({ source: 'crash', message: 'renderer crashed' }));
    s.on('Page.javascriptDialogOpening', (p) => {
      this.errors.push({ source: 'dialog', message: p.message });
      s.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });

    if (viewport) await this.setViewport(viewport.w, viewport.h, dpr, mobile);
    return this;
  }

  async navigate(url, timeoutMs = 20000) {
    const loaded = this.s.waitForEvent('Page.loadEventFired', () => true, timeoutMs);
    const r = await this.s.send('Page.navigate', { url }, timeoutMs);
    if (r.errorText) throw new Error(`navigate ${url}: ${r.errorText}`);
    await loaded;
    return this;
  }

  async evaluate(expr, { awaitPromise = false, timeoutMs = 15000 } = {}) {
    const r = await this.s.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise, userGesture: true }, timeoutMs);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(`evaluate threw: ${(d.exception && d.exception.description) || d.text}`);
    }
    return r.result ? r.result.value : undefined;
  }

  async forceVisible() {
    await this.s.send('Page.bringToFront');
    await this.s.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await this.s.send('Page.setWebLifecycleState', { state: 'active' });
    return this;
  }

  async setFocusEmulation(enabled) {
    await this.s.send('Emulation.setFocusEmulationEnabled', { enabled });
  }

  async setViewport(w, h, dpr = 1, mobile = false) {
    await this.s.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
    if (mobile) await this.s.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    return this;
  }

  // Key events. type: 'down' | 'up'.
  async key(code, type = 'down') {
    const k = KEY_TABLE[code];
    if (!k) throw new Error(`unknown key code ${code}; supported: ${Object.keys(KEY_TABLE).join(', ')}`);
    const isDown = type === 'down';
    const params = {
      type: isDown ? 'keyDown' : 'keyUp',
      key: k.key,
      code: k.code,
      windowsVirtualKeyCode: k.vk,
      nativeVirtualKeyCode: k.vk,
      autoRepeat: false,
      isKeypad: false,
      isSystemKey: false,
      modifiers: 0,
    };
    if (isDown && k.text) {
      params.text = k.text;
      params.unmodifiedText = k.text;
    }
    await this.s.send('Input.dispatchKeyEvent', params);
    if (isDown) this.heldKeys.add(code);
    else this.heldKeys.delete(code);
  }

  async hold(code, ms) {
    await this.key(code, 'down');
    try {
      await sleep(ms);
    } finally {
      await this.key(code, 'up');
    }
  }

  async tap(code, ms = 50) {
    await this.key(code, 'down');
    await sleep(ms);
    await this.key(code, 'up');
  }

  // points: full set of active touch points AFTER this event (CDP semantics).
  // type: 'start' | 'move' | 'end' | 'cancel'
  async touch(points, type = 'start') {
    const map = { start: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' };
    const t = map[type];
    if (!t) throw new Error(`touch type must be one of ${Object.keys(map).join('|')}`);
    const touchPoints = points.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i + 1, radiusX: 1, radiusY: 1, force: 1 }));
    await this.s.send('Input.dispatchTouchEvent', { type: t, touchPoints });
  }

  async screenshot(file) {
    const r = await this.s.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 30000);
    const buf = Buffer.from(r.data, 'base64');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    return { file, bytes: buf.length };
  }

  async mode() {
    return this.evaluate("(document.body ? (document.body.dataset.mode || null) : null)");
  }

  async waitForMode(mode, timeoutMs) {
    return waitFor(async () => (await this.mode()) === mode, timeoutMs, 50);
  }

  // Read-only: deep copy from the test adapter. null when no adapter (release build).
  async snapshot() {
    const raw = await this.evaluate(
      "(() => { const t = window.__RELIC_ZERO_TEST__; if (!t || typeof t.snapshot !== 'function') return null; return JSON.stringify(t.snapshot()); })()",
    );
    return raw == null ? null : JSON.parse(raw);
  }

  async hasAdapter() {
    // The game installs the adapter after async asset loading; wait (bounded) until boot has finished.
    const expr = "!!(window.__RELIC_ZERO_TEST__ && typeof window.__RELIC_ZERO_TEST__.snapshot === 'function')";
    for (let i = 0; i < 50; i++) {
      if ((await this.evaluate(expr)) === true) return true;
      const booted = await this.evaluate("document.body && document.body.dataset.ready === '1' || document.body.dataset.mode === 'error'");
      if (booted) return (await this.evaluate(expr)) === true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }

  // Merge CDP-captured errors with page-side captures; dedupe identical messages.
  async finalErrors() {
    let injected = [];
    try {
      const raw = await this.evaluate(
        "JSON.stringify((window.__e2eErrors || []).concat((window.__RELIC_ZERO_TEST__ && Array.isArray(window.__RELIC_ZERO_TEST__.errors) ? window.__RELIC_ZERO_TEST__.errors : []).map((m) => ({ source: 'adapter', message: String(m && m.message || m) }))))",
      );
      injected = JSON.parse(raw || '[]');
    } catch (e) {
      this.harnessErrors.push(`finalErrors: ${e.message}`);
    }
    const seen = new Set();
    const out = [];
    for (const e of [...this.errors, ...injected]) {
      const k = `${e.source}|${String(e.message).slice(0, 200)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(e);
    }
    return out;
  }

  async close() {
    for (const k of [...this.heldKeys]) await this.key(k, 'up').catch(() => {});
    this.s.close();
    await fetch(`${this.httpBase}/json/close/${this.targetId}`).catch(() => {});
  }
}

// Create a new about:blank page target on an existing browser, connect, and prepare it.
export async function attach(httpBase, opts = {}) {
  const target = await newTarget(httpBase);
  const ws = await openWs(target.webSocketDebuggerUrl);
  const s = new Session(ws, `page:${target.id}`);
  const page = new CdpPage({ s, httpBase, targetId: target.id });
  try {
    await page.prepare(opts);
  } catch (e) {
    s.close();
    await fetch(`${httpBase}/json/close/${target.id}`).catch(() => {});
    throw e;
  }
  return page;
}
