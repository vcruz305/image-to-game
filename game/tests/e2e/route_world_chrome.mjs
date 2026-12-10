// game/tests/e2e/route_world_chrome.mjs
// Plays the three-section world in Chrome against dist-test (the test build), driving the real keyboard through
// CDP and steering with tests/route_world.mjs. Reads the sim snapshot each frame; never writes game state.
//
//   node game/tests/e2e/route_world_chrome.mjs [--runs 3] [--timeout 240] [--shots dir]
//
// Serves game/dist-test on 127.0.0.1 (ephemeral port), launches /usr/bin/google-chrome at 1280x720, and reports
// per run: won, play time, respawns, hp at the end, relics, and the last route step. Exit code 1 if any run fails.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, attach, sleep } from './cdp.mjs';
import { createWorldRouteDriver } from '../route_world.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '../../dist-test');
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const RUNS = Number(opt('--runs', 3));
const TIMEOUT_S = Number(opt('--timeout', 240));
const SHOTS = opt('--shots', null);
const VIDEO = opt('--video', null); // dir: CDP screencast frames (jpeg + frames.json); no debug overlay
const TICK_MS = 1000 / 60;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.css': 'text/css' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const rel = u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname.slice(1));
      const file = path.join(DIST, rel);
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function playOnce(run, base) {
  const chrome = await launchChrome({ chromePath: '/usr/bin/google-chrome', width: 1280, height: 720, headless: true });
  const page = await attach(chrome.httpBase, { viewport: { w: 1280, h: 720 }, dpr: 1, mobile: false });
  const rec = { run, won: false, playT: null, respawns: null, hp: null, relics: null, lastStep: '', goal: '', stuck: false, error: null, shots: [] };
  try {
    await page.navigate(`${base}/index.html${VIDEO ? '' : '?debug=1'}`);
    await page.forceVisible();
    const frames = [];
    if (VIDEO) {
      const dir = path.join(VIDEO, `run${run}`);
      fs.mkdirSync(dir, { recursive: true });
      page.s.on('Page.screencastFrame', (p) => {
        const f = path.join(dir, `f${String(frames.length).padStart(5, '0')}.jpg`);
        fs.writeFileSync(f, Buffer.from(p.data, 'base64'));
        frames.push({ file: path.basename(f), t: p.metadata.timestamp });
        page.s.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
      });
      await page.s.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });
      rec.videoDir = dir;
      rec.frames = frames;
      await sleep(1200); // title screen in the clip
    }
    if (!(await page.hasAdapter())) throw new Error('no __RELIC_ZERO_TEST__ adapter after boot');
    await sleep(300);
    await page.key('Enter', 'down');
    await sleep(60);
    await page.key('Enter', 'up');
    const t0 = Date.now();
    const drv = createWorldRouteDriver();
    const held = { ArrowLeft: false, ArrowRight: false, Space: false };
    const setKey = async (code, want) => {
      if (held[code] === want) return;
      held[code] = want;
      await page.key(code, want ? 'down' : 'up');
    };
    let snapAt = { win: false };
    while (Date.now() - t0 < TIMEOUT_S * 1000) {
      const s = await page.evaluate('window.__RELIC_ZERO_TEST__ && window.__RELIC_ZERO_TEST__.snapshot()');
      if (!s) throw new Error('no __RELIC_ZERO_TEST__ adapter');
      if (s.mode === 'won') {
        rec.won = true;
        break;
      }
      const keys = drv.next(s);
      rec.lastStep = drv.stepName;
      rec.goal = drv.goalName;
      rec.stuck = drv.stuck;
      if (rec.stuck) break;
      if (keys) {
        await setKey('ArrowLeft', !!keys.left);
        await setKey('ArrowRight', !!keys.right && !keys.left);
        await setKey('Space', !!keys.jump);
      }
      await sleep(TICK_MS);
    }
    for (const k of Object.keys(held)) if (held[k]) await page.key(k, 'up').catch(() => {});
    const s = await page.evaluate('window.__RELIC_ZERO_TEST__.snapshot()');
    rec.playT = s.playT;
    rec.respawns = s.respawns;
    rec.hp = s.hp;
    rec.relics = `${s.relics.collected}/${s.relics.total}`;
    if (VIDEO) {
      await sleep(2500); // win panel in the clip
      await page.s.send('Page.stopScreencast').catch(() => {});
      fs.writeFileSync(path.join(rec.videoDir, 'frames.json'), JSON.stringify(rec.frames));
      rec.frames = rec.frames.length;
    }
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      const f = path.join(SHOTS, `run${run}_end.png`);
      await page.screenshot(f);
      rec.shots.push(f);
    }
  } catch (e) {
    rec.error = e.message;
  } finally {
    try {
      rec.errors = await page.finalErrors();
    } catch (e) {
      rec.errors = [`finalErrors: ${e.message}`];
    }
    try {
      await page.close();
    } catch {}
    chrome.close();
  }
  return rec;
}

const srv = await serve();
const base = `http://127.0.0.1:${srv.address().port}`;
const results = [];
try {
  for (let i = 1; i <= RUNS; i++) {
    const r = await playOnce(i, base);
    results.push(r);
    console.log(JSON.stringify(r));
  }
} finally {
  srv.close();
}
const ok = results.filter((r) => r.won && !r.error && !r.stuck && (r.errors || []).length === 0).length;
console.log(`SUMMARY wins=${ok}/${RUNS}`);
process.exit(ok === RUNS ? 0 : 1);
