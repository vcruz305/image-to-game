// Deliberate failure -> restart browser test (real key events only).
// The explorer walks right without jumping into the crawler's patrol until all hearts are lost. The test then
// checks the 'lost' screen, presses Enter ("Try again") and verifies a full reset.
// Usage: node tests/e2e/fail_restart.mjs --url URL (--attach HTTPBASE | --launch CHROME) --out DIR
import { writeFileSync, mkdirSync } from 'node:fs';
import { attach, launchChrome, sleep } from './cdp.mjs';

const argv = process.argv.slice(2);
const arg = (k) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined; };
const out = arg('out');
mkdirSync(out, { recursive: true });
let browser = null;
let base = arg('attach');
if (!base) {
  browser = await launchChrome({ chromePath: arg('launch') || '/usr/bin/google-chrome', width: 1280, height: 720 });
  base = `http://127.0.0.1:${browser.port}`;
}
const page = await attach(base, { viewport: { w: 1280, h: 720 }, dpr: 1 });
const res = { checks: [] };
const check = (name, ok, detail) => res.checks.push({ name, ok: !!ok, detail });
try {
  await page.navigate(arg('url'));
  await page.forceVisible();
  check('title', (await page.waitForMode('title', 20000)).ok);
  await page.tap('Enter');
  check('play', (await page.waitForMode('play', 3000)).ok);
  const s0 = await page.snapshot();
  // pace back and forth on the floor through the crawler's patrol zone (no jumping) until hearts run out
  let dir = 'ArrowRight';
  await page.key(dir, 'down');
  const tEnd = Date.now() + 60000;
  while (Date.now() < tEnd) {
    const s = await page.snapshot();
    if (s.mode === 'lost') break;
    const want = s.player.x > 2300 ? 'ArrowLeft' : s.player.x < 1500 ? 'ArrowRight' : dir;
    if (want !== dir) { await page.key(dir, 'up'); dir = want; await page.key(dir, 'down'); }
    await sleep(30);
  }
  await page.key(dir, 'up');
  const lost = await page.waitForMode('lost', 2000);
  const sL = await page.snapshot();
  check('reaches lost by walking into the crawler', lost.ok, { hp: sL.player.hp, playT: sL.playT });
  await page.screenshot(`${out}/lost.png`);
  await sleep(800);
  await page.tap('Enter');
  check('Enter -> play again', (await page.waitForMode('play', 3000)).ok);
  await sleep(150);
  const s1 = await page.snapshot();
  check('reset player position', Math.abs(s1.player.x - s0.player.x) < 1, { start: s0.player.x, after: s1.player.x });
  check('reset hearts', s1.player.hp === s0.player.hp, { hp: s1.player.hp });
  check('reset relics', s1.relics.collected === 0);
  check('reset enemies alive', s1.enemies.every((e) => e.alive));
  check('timer restarted', s1.playT < 1, { playT: s1.playT });
  const errs = await page.finalErrors();
  check('no page errors', errs.length === 0, errs);
  check('no blocked requests', page.blocked.length === 0, page.blocked);
} catch (e) {
  check('exception', false, String(e.stack || e));
} finally {
  await page.close().catch(() => {});
  if (browser) await browser.close();
}
res.ok = res.checks.every((c) => c.ok);
writeFileSync(`${out}/fail_restart.json`, JSON.stringify(res, null, 1));
for (const c of res.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name} ${c.detail ? JSON.stringify(c.detail).slice(0, 160) : ''}`);
process.exit(res.ok ? 0 : 1);
