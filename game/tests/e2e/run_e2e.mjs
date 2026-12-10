#!/usr/bin/env node
// game/tests/e2e/run_e2e.mjs
// Relic Zero browser e2e runner over Chrome DevTools Protocol. Zero npm dependencies.
//
// Usage:
//   node run_e2e.mjs --url http://127.0.0.1:PORT/index.html
//       [--launch [/usr/bin/google-chrome] | --attach http://127.0.0.1:9333]
//       --out <dir> [--suite smoke|play|all]
//       [--route route.json | --controller controller.mjs]
//       [--viewport 1280x720] [--dpr 1] [--mobile]
//       [--timeout-ms 60000] [--shot-every-ms 2000] [--touch-right '[data-action="right"]']
//
// Exit code 0 only if every selected test passes. Skipped tests (e.g. adapter-only checks on a
// release build) are reported as "skip" and do not fail the run.
//
// Controller contract: module exports async function drive(h). h exposes ONLY:
//   h.snapshot()  -> read-only deep copy of window.__RELIC_ZERO_TEST__.snapshot() (or null)
//   h.mode()      -> document.body.dataset.mode
//   h.key(code, 'down'|'up'), h.hold(code, ms), h.tap(code, ms?), h.wait(ms)
//   h.elapsedMs(), h.log(msg)
// Controllers never receive an evaluate/write channel.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome, attach, browserInfo, sleep, frameStats, KEY_TABLE } from './cdp.mjs';

const USAGE = `usage: node run_e2e.mjs --url URL --out DIR [--launch [CHROME] | --attach HTTP_BASE]
  [--suite smoke|play|all] [--route FILE | --controller FILE] [--viewport WxH] [--dpr N] [--mobile]
  [--timeout-ms N] [--shot-every-ms N] [--touch-right SELECTOR]`;

class SkipError extends Error {}
class AbortedError extends Error {}

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`);
    const eq = a.indexOf('=');
    if (eq > 2) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const k = a.slice(2);
    const nxt = argv[i + 1];
    if (nxt === undefined || nxt.startsWith('--')) out[k] = true;
    else {
      out[k] = nxt;
      i++;
    }
  }
  return out;
}

function parseViewport(s) {
  const m = /^(\d+)x(\d+)$/.exec(String(s));
  if (!m) throw new Error(`--viewport must be WxH, got ${s}`);
  return { w: Number(m[1]), h: Number(m[2]) };
}

function loadRoute(file) {
  const steps = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(steps)) throw new Error('route must be a JSON array of {at_ms, key, type}');
  for (const s of steps) {
    if (typeof s.at_ms !== 'number' || s.at_ms < 0) throw new Error(`route step needs numeric at_ms >= 0: ${JSON.stringify(s)}`);
    if (!KEY_TABLE[s.key]) throw new Error(`route key ${s.key} unsupported; supported: ${Object.keys(KEY_TABLE).join(', ')}`);
    if (s.type !== 'down' && s.type !== 'up') throw new Error(`route type must be down|up: ${JSON.stringify(s)}`);
  }
  return [...steps].sort((a, b) => a.at_ms - b.at_ms);
}

// ---------------------------------------------------------------------------
// play-suite driver
// ---------------------------------------------------------------------------

function abortableSleep(ms, ctrl) {
  return new Promise((resolve, reject) => {
    const end = performance.now() + ms;
    const tick = () => {
      if (ctrl.aborted) return reject(new AbortedError('driver aborted'));
      const left = end - performance.now();
      if (left <= 0) return resolve();
      setTimeout(tick, Math.min(25, left));
    };
    tick();
  });
}

function makeHandle(page, ctrl, rec) {
  const check = () => {
    if (ctrl.aborted) throw new AbortedError('driver aborted');
  };
  return {
    async snapshot() {
      check();
      return page.snapshot();
    },
    async mode() {
      check();
      return page.mode();
    },
    async key(code, type = 'down') {
      check();
      return page.key(code, type);
    },
    async hold(code, ms) {
      check();
      await page.key(code, 'down');
      try {
        await abortableSleep(ms, ctrl);
      } finally {
        await page.key(code, 'up').catch(() => {});
      }
    },
    async tap(code, ms = 50) {
      check();
      await page.key(code, 'down');
      try {
        await abortableSleep(ms, ctrl);
      } finally {
        await page.key(code, 'up').catch(() => {});
      }
    },
    async wait(ms) {
      await abortableSleep(ms, ctrl);
    },
    elapsedMs() {
      return Math.round(performance.now() - ctrl.t0);
    },
    log(msg) {
      rec.details.driverLog.push({ atMs: Math.round(performance.now() - ctrl.t0), msg: String(msg) });
    },
  };
}

async function runRouteSteps(steps, h) {
  for (const st of steps) {
    await h.wait(Math.max(0, st.at_ms - h.elapsedMs()));
    await h.key(st.key, st.type);
  }
}

async function builtinHoldRightUntilWon(h) {
  h.log('builtin: hold ArrowRight until mode is won');
  for (;;) {
    if ((await h.mode()) === 'won') return;
    await h.hold('ArrowRight', 100);
  }
}

// ---------------------------------------------------------------------------
// test definitions
// ---------------------------------------------------------------------------

const TESTS = [
  {
    suite: 'smoke',
    name: 'boot-title-mode',
    run: async ({ page, assert, rec }) => {
      const r = await page.waitForMode('title', 10000);
      rec.details.modeAfterBoot = await page.mode();
      rec.details.titleWaitMs = r.elapsedMs;
      assert('body.dataset.mode becomes "title" within 10s', r.ok, { mode: rec.details.modeAfterBoot, elapsedMs: r.elapsedMs });
    },
  },
  {
    suite: 'smoke',
    name: 'enter-starts-play',
    run: async ({ page, assert, rec }) => {
      const t = await page.waitForMode('title', 10000);
      assert('reached title first', t.ok);
      await page.tap('Enter');
      const r = await page.waitForMode('play', 3000);
      rec.details.playWaitMs = r.elapsedMs;
      assert('Enter switches mode to "play" within 3s', r.ok, { mode: await page.mode(), elapsedMs: r.elapsedMs });
    },
  },
  {
    suite: 'smoke',
    name: 'escape-pause-resume',
    run: async ({ page, assert, rec }) => {
      await page.waitForMode('title', 10000);
      await page.tap('Enter');
      assert('in play before pause', (await page.waitForMode('play', 3000)).ok);
      await page.tap('Escape');
      const p = await page.waitForMode('paused', 2000);
      assert('Escape sets mode "paused"', p.ok, { mode: await page.mode() });
      if (await page.hasAdapter()) {
        const s1 = await page.snapshot();
        await sleep(300);
        const s2 = await page.snapshot();
        assert('simulation time frozen while paused', Math.abs(s2.t - s1.t) < 1e-9, { t1: s1.t, t2: s2.t });
      } else rec.details.note = 'no adapter: pause freeze not checked';
      await page.tap('Escape');
      const r = await page.waitForMode('play', 2000);
      assert('second Escape resumes to "play"', r.ok, { mode: await page.mode() });
    },
  },
  {
    suite: 'smoke',
    name: 'keyr-restarts',
    run: async ({ page, assert, rec }) => {
      if (!(await page.hasAdapter())) throw new SkipError('no __RELIC_ZERO_TEST__ adapter (release build): position reset not verifiable');
      await page.waitForMode('title', 10000);
      await page.tap('Enter');
      await page.waitForMode('play', 3000);
      const s0 = await page.snapshot();
      await page.hold('ArrowRight', 400);
      const s1 = await page.snapshot();
      assert('player moves right while ArrowRight held', s1.player.x > s0.player.x + 5, { before: s0.player.x, after: s1.player.x });
      await page.tap('KeyR');
      const r = await page.waitForMode('play', 2000);
      await sleep(100);
      const s2 = await page.snapshot();
      assert('KeyR leaves mode "play"', r.ok && s2.mode === 'play', { mode: s2.mode });
      assert('KeyR restarts: player x back to start', Math.abs(s2.player.x - s0.player.x) <= 1, { start: s0.player.x, afterR: s2.player.x });
      assert('KeyR restarts: simulation time reset', s2.t < s1.t, { tBefore: s1.t, tAfter: s2.t });
    },
  },
  {
    suite: 'smoke',
    name: 'blur-no-stuck-keys',
    run: async ({ page, assert, rec }) => {
      if (!(await page.hasAdapter())) throw new SkipError('no adapter: blur motion not verifiable');
      await page.waitForMode('title', 10000);
      await page.tap('Enter');
      await page.waitForMode('play', 3000);
      await page.key('ArrowRight', 'down');
      await sleep(250);
      const sA = await page.snapshot();
      // Real focus loss first: disable focus emulation. Fall back to a synthetic window blur
      // only if the page did not observe a blur.
      await page.setFocusEmulation(false);
      await sleep(100);
      let blurMethod = 'focus-emulation-off';
      if ((await page.evaluate('window.__e2eBlurs || 0')) === 0) {
        await page.evaluate("window.dispatchEvent(new Event('blur'))");
        blurMethod = 'synthetic-window-blur (no native blur observed)';
      }
      rec.details.blurMethod = blurMethod;
      const sB = await page.snapshot();
      await sleep(300);
      const sC = await page.snapshot();
      assert('player moved before blur', sA.player.x > 100 + 5, { x: sA.player.x });
      assert('player stops after blur while ArrowRight still physically held', Math.abs(sC.player.x - sB.player.x) < 1, { atBlur: sB.player.x, after300ms: sC.player.x });
      await page.key('ArrowRight', 'up');
      await page.forceVisible();
      await sleep(150);
      const sD = await page.snapshot();
      await sleep(300);
      const sE = await page.snapshot();
      assert('no residual motion after keyup and refocus (no stuck key)', Math.abs(sE.player.x - sD.player.x) < 1, { x1: sD.player.x, x2: sE.player.x });
      rec.details.focusNote = `hasFocus after refocus: ${await page.evaluate('document.hasFocus()')}`;
    },
  },
  {
    suite: 'smoke',
    name: 'mobile-no-horizontal-overflow',
    viewport: { w: 844, h: 390, dpr: 2, mobile: true },
    run: async ({ page, assert, rec, env }) => {
      await page.waitForMode('title', 10000);
      const layout = await page.evaluate(`(() => {
        const de = document.documentElement, b = document.body;
        return { innerW: window.innerWidth, innerH: window.innerHeight, dpr: window.devicePixelRatio,
          docScrollW: de.scrollWidth, docClientW: de.clientWidth, bodyScrollW: b.scrollWidth, bodyClientW: b.clientWidth };
      })()`);
      rec.details.layout = layout;
      assert('mobile viewport is 844 CSS px wide', layout.innerW === 844, { innerW: layout.innerW });
      assert('no horizontal overflow (documentElement scrollWidth <= clientWidth)', layout.docScrollW <= layout.docClientW, layout);
      assert('no horizontal overflow (body scrollWidth <= clientWidth)', layout.bodyScrollW <= layout.bodyClientW, layout);

      await page.tap('Enter');
      await page.waitForMode('play', 3000);
      const pt = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(env.touchRight)});
        if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      assert(`touch target ${env.touchRight} present`, !!pt, { selector: env.touchRight });
      if (pt && (await page.hasAdapter())) {
        const a = await page.snapshot();
        await page.touch([{ x: pt.x, y: pt.y, id: 1 }], 'start');
        await sleep(300);
        const b = await page.snapshot();
        await page.touch([], 'end');
        await sleep(50);
        assert('touch-held right button moves player right', b.player.x > a.player.x + 5, { before: a.player.x, after: b.player.x });
      } else if (pt) {
        rec.details.note = 'no adapter: touch movement not verified; touch start/end dispatched only';
        await page.touch([{ x: pt.x, y: pt.y, id: 1 }], 'start');
        await sleep(100);
        await page.touch([], 'end');
      }
    },
  },
  {
    suite: 'smoke',
    name: 'screenshots-saved',
    run: async ({ page, assert, rec, env }) => {
      await page.waitForMode('title', 10000);
      const title = path.join(env.shotsDir, 'smoke-title.png');
      await page.screenshot(title);
      await page.tap('Enter');
      await page.waitForMode('play', 3000);
      await sleep(200);
      const play = path.join(env.shotsDir, 'smoke-play.png');
      await page.screenshot(play);
      for (const f of [title, play]) {
        const buf = fs.readFileSync(f);
        const isPng = buf.length > 1000 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        assert(`screenshot is a non-trivial PNG: ${path.basename(f)}`, isPng, { bytes: buf.length });
      }
      rec.details.screenshots = [title, play];
    },
  },
  {
    suite: 'play',
    name: 'play-won-then-reset',
    run: async ({ page, assert, rec, env, drive }) => {
      await page.waitForMode('title', 10000);
      await page.tap('Enter');
      assert('in play before driving', (await page.waitForMode('play', 3000)).ok);
      const hasAdapter = await page.hasAdapter();
      rec.details.adapter = hasAdapter;
      const base = hasAdapter ? await page.snapshot() : null;

      const rafStart = await page.evaluate('(window.__rafTimes || []).length');
      const ctrl = { aborted: false, t0: performance.now() };
      const h = makeHandle(page, ctrl, rec);
      let driverErr = null;
      let driverDone = false;
      const driver = (async () => {
        try {
          await drive(h);
        } catch (e) {
          if (!(e instanceof AbortedError)) driverErr = e;
        } finally {
          driverDone = true;
        }
      })();

      const deadline = ctrl.t0 + env.timeoutMs;
      let lastShot = -Infinity;
      let wonMs = null;
      const shots = [];
      let shotIdx = 0;
      while (performance.now() < deadline) {
        const m = await page.mode();
        if (m === 'won') {
          wonMs = Math.round(performance.now() - ctrl.t0);
          break;
        }
        if (driverErr) break;
        if (env.shotEveryMs > 0 && performance.now() - lastShot >= env.shotEveryMs) {
          lastShot = performance.now();
          const f = path.join(env.shotsDir, `play-${String(shotIdx++).padStart(3, '0')}.png`);
          shots.push((await page.screenshot(f)).file);
        }
        await sleep(100);
      }
      ctrl.aborted = true;
      await Promise.race([driver, sleep(2000)]);
      for (const k of [...page.heldKeys]) await page.key(k, 'up').catch(() => {});

      const times = await page.evaluate(`(window.__rafTimes || []).slice(${Number(rafStart)})`);
      rec.details.frames = frameStats(times);
      rec.details.elapsedToWonMs = wonMs;
      rec.details.timeoutMs = env.timeoutMs;
      rec.details.driver = env.driverLabel;
      rec.details.driverDone = driverDone;
      rec.details.screenshots = shots;
      rec.details.screenshotEveryMs = env.shotEveryMs;

      assert('driver finished without error', !driverErr, driverErr ? driverErr.message : undefined);
      assert(`mode reaches "won" within ${env.timeoutMs} ms`, wonMs !== null, { lastMode: await page.mode(), elapsedMs: Math.round(performance.now() - ctrl.t0) });
      assert('rAF frame samples recorded during route', rec.details.frames.count > 0, rec.details.frames);
      if (wonMs === null) return;

      // Reset: R first, Enter as fallback. Only key events; no state writes.
      await page.tap('KeyR');
      let reset = await page.waitForMode('play', 2000);
      rec.details.resetKey = 'KeyR';
      if (!reset.ok) {
        await page.tap('Enter');
        reset = await page.waitForMode('play', 2000);
        rec.details.resetKey = 'Enter';
      }
      assert('after R/Enter, mode returns to "play"', reset.ok, { mode: await page.mode() });
      if (hasAdapter) {
        await sleep(100);
        const after = await page.snapshot();
        rec.details.postResetSnapshot = after;
        assert('reset: relics collected back to 0', after.relics.collected === 0, after.relics);
        assert('reset: player x back to baseline', Math.abs(after.player.x - base.player.x) <= 1, { baseline: base.player.x, afterReset: after.player.x });
        assert('reset: simulation time restarted', after.t < base.t + 0.5, { after: after.t });
      } else {
        rec.details.note = 'no adapter: relic/position reset not verified (mode check only)';
      }
    },
  },
];

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------

function invariants(rec, requestsUrlAllowed) {
  const res = [];
  const external = rec.requests.filter((r) => !requestsUrlAllowed(r.url));
  res.push({ name: 'invariant: zero blocked or external requests', ok: rec.blocked.length === 0 && external.length === 0, detail: { blocked: rec.blocked.length, external: external.map((r) => r.url) } });
  const bad = rec.requests.filter((r) => r.status !== null && r.status >= 400).map((r) => `${r.status} ${r.url}`);
  res.push({ name: 'invariant: no 4xx/5xx responses', ok: bad.length === 0, detail: bad });
  res.push({ name: 'invariant: zero page errors', ok: rec.errors.length === 0, detail: rec.errors.slice(0, 10) });
  res.push({ name: 'invariant: harness clean', ok: rec.harnessErrors.length === 0, detail: rec.harnessErrors });
  return res;
}

async function runTest(def, env) {
  const rec = {
    suite: def.suite,
    name: def.name,
    status: 'fail',
    ok: false,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    viewport: def.viewport ?? env.viewport,
    dpr: def.viewport?.dpr ?? env.dpr,
    mobile: def.viewport?.mobile ?? env.mobile,
    assertions: [],
    details: { driverLog: [] },
    error: null,
    skipReason: null,
    requests: [],
    blocked: [],
    errors: [],
    harnessErrors: [],
  };
  const t0 = performance.now();
  const assert = (name, ok, detail) => rec.assertions.push({ name, ok: !!ok, ...(detail !== undefined ? { detail } : {}) });
  let page = null;
  const vp = def.viewport ?? { w: env.viewport.w, h: env.viewport.h };
  const dpr = def.viewport?.dpr ?? env.dpr;
  const mobile = def.viewport?.mobile ?? env.mobile;
  try {
    page = await attach(env.httpBase, { viewport: vp, dpr, mobile });
    await page.navigate(env.url);
    await page.forceVisible();
    await def.run({ page, assert, rec, env, drive: env.drive });
  } catch (e) {
    if (e instanceof SkipError) rec.skipReason = e.message;
    else rec.error = e.message;
  } finally {
    if (page) {
      try {
        rec.errors = await page.finalErrors();
      } catch (e) {
        rec.harnessErrors.push(`finalErrors: ${e.message}`);
      }
      rec.requests = page.requests.map((r) => ({ url: r.url, method: r.method, type: r.type, status: r.status, blocked: r.blocked, failed: r.failed }));
      rec.blocked = [...page.blocked];
      rec.harnessErrors.push(...page.harnessErrors, ...page.s.internalErrors);
      await page.close().catch(() => {});
    }
  }
  if (!rec.error) {
    for (const inv of invariants(rec, env.urlAllowed)) rec.assertions.push(inv);
  }
  rec.durationMs = Math.round(performance.now() - t0);
  // Failures win over skips: a skipped test whose invariants failed is a fail.
  if (rec.error) rec.status = 'fail';
  else if (rec.assertions.some((a) => !a.ok)) rec.status = 'fail';
  else if (rec.skipReason) rec.status = 'skip';
  else rec.status = 'pass';
  rec.ok = rec.status === 'pass' || rec.status === 'skip';
  return rec;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    console.log(USAGE);
    return 0;
  }
  if (!args.url) throw new Error(`--url is required\n${USAGE}`);
  if (!args.out) throw new Error(`--out is required\n${USAGE}`);
  if (args.launch && args.attach) throw new Error('use either --launch or --attach, not both');
  if (args.route && args.controller) throw new Error('use either --route or --controller, not both');
  const suite = args.suite || 'smoke';
  if (!['smoke', 'play', 'all'].includes(suite)) throw new Error('--suite must be smoke|play|all');
  const url = String(args.url);
  if (!/^https?:\/\//.test(url)) throw new Error('--url must be http(s)');
  const viewport = parseViewport(args.viewport || '1280x720');
  const dpr = Number(args.dpr || 1);
  const mobile = args.mobile === true;
  const outDir = path.resolve(String(args.out));
  const shotsDir = path.join(outDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  let routeSteps = null;
  let controllerMod = null;
  let driverLabel = 'builtin:hold-ArrowRight-until-won';
  if (args.route) {
    routeSteps = loadRoute(String(args.route));
    driverLabel = `route:${path.resolve(String(args.route))}`;
  }
  if (args.controller) {
    const mod = await import(pathToFileURL(path.resolve(String(args.controller))).href);
    if (typeof mod.drive !== 'function') throw new Error('controller must export async function drive(h)');
    controllerMod = mod;
    driverLabel = `controller:${path.resolve(String(args.controller))}`;
  }
  const drive = routeSteps
    ? (h) => runRouteSteps(routeSteps, h)
    : controllerMod
      ? (h) => controllerMod.drive(h)
      : builtinHoldRightUntilWon;

  const urlAllowed = (u) => {
    try {
      const x = new URL(u);
      if (['data:', 'blob:', 'about:'].includes(x.protocol)) return true;
      return ['127.0.0.1', 'localhost'].includes(x.hostname);
    } catch {
      return false;
    }
  };

  let launched = null;
  let httpBase;
  let mode;
  const cleanup = async () => {
    if (launched) await launched.close();
  };
  const onSignal = (sig) => {
    cleanup().finally(() => process.exit(sig === 'SIGINT' ? 130 : 143));
  };
  process.once('SIGINT', () => onSignal('SIGINT'));
  process.once('SIGTERM', () => onSignal('SIGTERM'));

  const started = new Date();
  try {
    if (args.attach) {
      httpBase = String(args.attach).replace(/\/$/, '');
      mode = { kind: 'attach', httpBase };
    } else {
      const chromePath = args.launch && args.launch !== true ? String(args.launch) : '/usr/bin/google-chrome';
      launched = await launchChrome({ chromePath, width: viewport.w, height: viewport.h, headless: true });
      httpBase = launched.httpBase;
      mode = { kind: 'launch', chromePath, pid: launched.pid, port: launched.port };
    }
    const browser = await browserInfo(httpBase);

    const env = {
      url,
      httpBase,
      viewport,
      dpr,
      mobile,
      outDir,
      shotsDir,
      timeoutMs: Number(args['timeout-ms'] || 60000),
      shotEveryMs: args['shot-every-ms'] !== undefined ? Number(args['shot-every-ms']) : 2000,
      touchRight: args['touch-right'] || '[data-action="right"]',
      drive,
      driverLabel,
      urlAllowed,
    };
    env.touchRight = env.touchRight === true ? '[data-action="right"]' : env.touchRight;

    const selected = TESTS.filter((t) => suite === 'all' || t.suite === suite);
    const tests = [];
    for (const def of selected) {
      const rec = await runTest(def, env);
      tests.push(rec);
      const tag = rec.status.toUpperCase().padEnd(4);
      const failed = rec.assertions.filter((a) => !a.ok).map((a) => a.name);
      console.log(`${tag} ${rec.suite}/${rec.name} ${rec.durationMs}ms${rec.skipReason ? ` (${rec.skipReason})` : ''}${rec.error ? ` ERROR: ${rec.error}` : ''}${failed.length ? ` FAILED: ${failed.join(' | ')}` : ''}`);
    }

    const summary = {
      total: tests.length,
      passed: tests.filter((t) => t.status === 'pass').length,
      failed: tests.filter((t) => t.status === 'fail').length,
      skipped: tests.filter((t) => t.status === 'skip').length,
    };
    const exitCode = summary.failed === 0 ? 0 : 1;
    const allBlocked = tests.flatMap((t) => t.blocked.map((b) => ({ test: t.name, ...b })));
    const allErrors = tests.flatMap((t) => t.errors.map((e) => ({ test: t.name, ...e })));
    const results = {
      schema: 'relic-zero-e2e-results/1',
      started: started.toISOString(),
      finished: new Date().toISOString(),
      url,
      suite,
      mode,
      browser: { product: browser.product, protocolVersion: browser.protocolVersion, revision: browser.revision, userAgent: browser.userAgent, jsVersion: browser.jsVersion },
      viewport: { ...viewport, dpr, mobile },
      driver: driverLabel,
      options: { timeoutMs: env.timeoutMs, shotEveryMs: env.shotEveryMs, touchRight: env.touchRight },
      summary,
      exitCode,
      tests,
      blocked: allBlocked,
      errors: allErrors,
    };
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2) + '\n');
    console.log(`SUMMARY total=${summary.total} passed=${summary.passed} failed=${summary.failed} skipped=${summary.skipped} exit=${exitCode}`);
    console.log(`results: ${path.join(outDir, 'results.json')}`);
    return exitCode;
  } finally {
    await cleanup();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error(`run_e2e: ${e.stack || e.message}`);
    process.exit(2);
  });
