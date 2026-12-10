// Performance run: plays the level with the reference controller (real key events) and records the game's
// own rAF frame intervals (test adapter perf()), CDP Performance.getMetrics, load-to-ready time, browser
// version and GPU feature status. Automation (CDP polling) is active during the measurement; say so in reports.
// Usage: node tests/e2e/perf_run.mjs --attach http://127.0.0.1:9333 --url URL --out FILE.json [--viewport 1920x1080] [--dpr 1]
import { writeFileSync } from 'node:fs';
import { attach, sleep, frameStats } from './cdp.mjs';
import { createRouteDriver } from '../route.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [vw, vh] = arg('viewport', '1920x1080').split('x').map(Number);
const dpr = Number(arg('dpr', '1'));
const base = arg('attach');
const ver = await (await fetch(`${base}/json/version`)).json();
const page = await attach(base, { viewport: { w: vw, h: vh }, dpr });
await page.s.send('Performance.enable');
let gpu = null;
try {
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ id: 1, method: 'SystemInfo.getInfo' }));
  const m = await new Promise((r) => (ws.onmessage = (e) => r(JSON.parse(e.data))));
  gpu = { devices: m.result.gpu.devices.map((d) => `${d.vendorString} ${d.deviceString}`.trim()), featureStatus: m.result.gpu.featureStatus };
  ws.close();
} catch (e) { gpu = { error: String(e) }; }
const t0 = performance.now();
await page.navigate(arg('url'));
await page.forceVisible();
await page.waitForMode('title', 30000);
const readyWall = Math.round(performance.now() - t0);
const loadMs = Number(await page.evaluate('document.body.dataset.loadMs'));
await sleep(1000);
await page.evaluate('window.__RELIC_ZERO_TEST__.perf()'); // discard title-screen frames
const titleMetrics = (await page.s.send('Performance.getMetrics')).metrics;
await page.tap('Enter');
await page.waitForMode('play', 3000);
const drv = createRouteDriver();
const CODES = { left: 'ArrowLeft', right: 'ArrowRight', jump: 'Space' };
const held = { left: false, right: false, jump: false };
const tPlay = performance.now();
let mode = 'play';
while (performance.now() - tPlay < 60000) {
  const s = await page.snapshot();
  mode = s.mode;
  if (mode === 'won' || mode === 'lost') break;
  const keys = drv.next(s) || {};
  for (const k of Object.keys(CODES)) {
    const want = !!keys[k];
    if (want !== held[k]) { await page.key(CODES[k], want ? 'down' : 'up'); held[k] = want; }
  }
  await sleep(8);
}
for (const k of Object.keys(CODES)) if (held[k]) await page.key(CODES[k], 'up');
const playWall = (performance.now() - tPlay) / 1000;
const frames = await page.evaluate('window.__RELIC_ZERO_TEST__.perf()');
const endMetrics = (await page.s.send('Performance.getMetrics')).metrics;
const M = (arr) => Object.fromEntries(arr.map((m) => [m.name, m.value]));
const a = M(titleMetrics), b = M(endMetrics);
const st = frameStats(frames);
const sorted = [...frames].sort((x, y) => x - y);
const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
const over = (ms) => frames.filter((f) => f > ms).length;
const out = {
  browser: ver.Browser, userAgent: ver['User-Agent'], gpu, viewport: [vw, vh], dpr,
  renderInfo: await page.evaluate('window.__RELIC_ZERO_TEST__.renderInfo()'),
  url: arg('url'), result_mode: mode,
  load_to_ready_ms_in_page: loadMs, navigate_to_title_ms_wall: readyWall,
  play_interval_s: Number(playWall.toFixed(2)), frames: frames.length,
  frame_ms: { median: q(0.5), p95: q(0.95), p99: q(0.99), max: sorted.at(-1), mean: frames.reduce((s, x) => s + x, 0) / frames.length },
  frames_over_20ms: over(20), frames_over_33ms: over(33.4), stats_helper: st,
  js_heap_used_mb: { title: +(a.JSHeapUsedSize / 1048576).toFixed(1), end: +(b.JSHeapUsedSize / 1048576).toFixed(1) },
  main_thread_task_s_during_play: +(b.TaskDuration - a.TaskDuration).toFixed(3),
  script_s_during_play: +(b.ScriptDuration - a.ScriptDuration).toFixed(3),
  method: 'requestAnimationFrame timestamp deltas recorded by the game (test build), whole play interval; CDP automation polling active; headless browser',
};
writeFileSync(arg('out'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ mode, frames: out.frames, frame_ms: out.frame_ms, over20: out.frames_over_20ms, load: loadMs, gpu: gpu?.devices, browser: ver.Browser }));
await page.close();
