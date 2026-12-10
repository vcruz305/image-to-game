// Visual checks for review fixes D1 (drone edge warning) and D3 (Layers panel exclusive + resume).
// Real key events / clicks only. Usage: node tests/e2e/review_fix_check.mjs --url URL --out DIR [--attach http://127.0.0.1:9333]
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, attach, sleep } from './cdp.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const out = arg('out'); mkdirSync(out, { recursive: true });
let browser = null;
const base = arg('attach') || (browser = await launchChrome({ chromePath: '/usr/bin/google-chrome', width: 1280, height: 720 }), `http://127.0.0.1:${browser.port}`);
const page = await attach(base, { viewport: { w: 1280, h: 720 }, dpr: 1 });
const res = {};
try {
  await page.navigate(arg('url'));
  await page.hasAdapter();
  await page.forceVisible();
  await page.tap('Enter');
  await page.waitForMode('play', 5000);
  // D1: walk to x≈1180 on the floor, stand still, capture during the drone alert
  await page.key('ArrowRight', 'down');
  for (let i = 0; i < 200; i++) { const s = await page.snapshot(); if (s.player.x >= 1180) break; await sleep(20); }
  await page.key('ArrowRight', 'up');
  let alertShot = false;
  for (let i = 0; i < 400 && !alertShot; i++) {
    const s = await page.snapshot();
    const d = s.enemies.find((e) => e.kind === 'drone');
    if (d && d.st === 'alert') { await page.screenshot(`${out}/D1_alert_from_floor.png`); res.D1 = { player: [s.player.x, s.player.y], drone: [d.x, d.y], cam: s.cam }; alertShot = true; }
    await sleep(15);
  }
  res.D1_captured = alertShot;
  // D3: open Layers during play -> only the Layers panel visible; close -> resumes play
  await sleep(1500);
  const before = await page.mode();
  await page.evaluate(`document.querySelector('#btn-bts').click()`);
  await sleep(400);
  res.D3_open = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('.panel')].filter(p => !p.hidden && getComputedStyle(p).visibility !== 'hidden').map(p => p.id))`));
  res.D3_mode_open = await page.mode();
  await page.screenshot(`${out}/D3_layers_open.png`);
  await page.evaluate(`document.querySelector('#bts-close').click()`);
  await sleep(400);
  res.D3_mode_before = before;
  res.D3_mode_after_close = await page.mode();
  res.errors = await page.finalErrors();
  res.pass = res.D1_captured && res.D3_open.length === 1 && res.D3_open[0] === 'panel-bts' && res.D3_mode_after_close === before;
} finally {
  writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 1));
  console.log(JSON.stringify(res));
  await page.close().catch(() => {});
  if (browser) await browser.close();
}
process.exit(res.pass ? 0 : 1);
