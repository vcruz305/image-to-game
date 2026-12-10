// RZ-P3: solid stone block in section 3 (world x 5120..5327, top 967, bottom = GL 1193). The top is a normal surface;
// the side faces must stop the explorer. Also checks the build ships no raw layers (RZ-P1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { blockSideX } from '../../src/game/physics.js';
import { input, startSim } from './_helpers.mjs';

const loadWorld = () => JSON.parse(readFileSync(new URL('../../levels/relic-zero-world.level.json', import.meta.url), 'utf8'));

const BLK = { x0: 5120, x1: 5327, y0: 967, y1: 1193 };
const HW = 50, H = 290;

test('blockSideX: pushes a body out of the left face when it came from the left', () => {
  const r = blockSideX(5100, 5080, HW, 1112, H, BLK);
  assert.equal(r.hit, -1);
  assert.equal(r.x, BLK.x0 - HW);
});

test('blockSideX: pushes a body out of the right face when it came from the right', () => {
  const r = blockSideX(5300, 5320, HW, 1193, H, BLK);
  assert.equal(r.hit, 1);
  assert.equal(r.x, BLK.x1 + HW);
});

test('blockSideX: a body standing exactly on the block top is not blocked', () => {
  const r = blockSideX(5200, 5190, HW, BLK.y0, H, BLK);
  assert.deepEqual(r, { x: 5200, hit: 0 });
});

test('blockSideX: a body whose feet are above the top or whose head is below the bottom is not blocked', () => {
  assert.equal(blockSideX(5100, 5080, HW, BLK.y0 - 10, H, BLK).hit, 0); // feet above the top: jump arc over the corner
  assert.equal(blockSideX(5100, 5080, HW, BLK.y1 + 300, H, BLK).hit, 0); // head (feet - 290) below block bottom
});

test('blockSideX: a body not horizontally overlapping the block is not touched', () => {
  assert.equal(blockSideX(5000, 4990, HW, 1112, H, BLK).hit, 0);
  assert.equal(blockSideX(5400, 5410, HW, 1193, H, BLK).hit, 0);
});

test('blockSideX: a body that starts inside is pushed out through the nearest face', () => {
  assert.equal(blockSideX(5140, 5140, HW, 1100, H, BLK).x, BLK.x0 - HW); // nearer the left face
  assert.equal(blockSideX(5300, 5300, HW, 1100, H, BLK).x, BLK.x1 + HW); // nearer the right face
});

// Sim-level checks use the real world level.
test('sim: walking right on G2 stops at the block face and never enters it', () => {
  const { sim } = startSim(loadWorld());
  sim.teleport(5000, 1112);
  let maxX = -Infinity;
  for (let i = 0; i < 60 * 3; i++) {
    sim.step(input({ right: true }));
    const p = sim.snapshot().player;
    maxX = Math.max(maxX, p.x);
    assert.ok(p.x + HW <= BLK.x0 + 1e-6 || p.y <= BLK.y0 || p.y - H >= BLK.y1, `inside block at x ${p.x} y ${p.y}`);
  }
  const p = sim.snapshot().player;
  assert.equal(p.y, 1112, 'stays on G2');
  assert.ok(p.onGround);
  assert.ok(maxX <= BLK.x0 - HW + 1e-6, `max x ${maxX} passed the face at ${BLK.x0 - HW}`);
});

test('sim: walking left on GL stops at the block right face', () => {
  const { sim } = startSim(loadWorld());
  sim.teleport(5600, 1193);
  let minX = Infinity;
  for (let i = 0; i < 60 * 3; i++) {
    sim.step(input({ left: true }));
    minX = Math.min(minX, sim.snapshot().player.x);
  }
  assert.ok(minX >= BLK.x1 + HW - 1e-6, `min x ${minX} entered the block (face ${BLK.x1 + HW})`);
  assert.equal(sim.snapshot().player.y, 1193);
});

test('sim: a short run-up jump from G2 lands on the block top, and the body never overlaps the block', () => {
  // The arc has to be a hop: a full hold carries a running body over the block (rise 378 px, 640 px/s). A 6-frame
  // (0.1 s) hold rises ~150 px, enough for the 147 px step, and lands on the top (search: x0 4900..5060 all land).
  const { sim } = startSim(loadWorld());
  sim.teleport(4940, 1112);
  const drained = [];
  let prevJump = false;
  for (let i = 0; i < 60 * 3; i++) {
    const jump = i >= 8 && i < 14; // run right for 8 frames, press jump, hold 6 frames
    sim.step({ held: { left: false, right: true, jump }, pressed: { jump: jump && !prevJump, pause: false, restart: false, confirm: false, mute: false } });
    prevJump = jump;
    drained.push(...sim.drainEvents());
    const p = sim.snapshot().player;
    const overlapsVert = p.y > BLK.y0 && p.y - H < BLK.y1;
    if (overlapsVert) assert.ok(p.x + HW <= BLK.x0 + 1e-6 || p.x - HW >= BLK.x1 - 1e-6, `inside block at ${p.x},${p.y}`);
  }
  assert.ok(drained.some((e) => e.type === 'land' && e.surface === 's3_BLK'), 'expected a landing on the block top');
});

test('level: checkpoints and the block do not overlap; the block top matches its solid', () => {
  const L = loadWorld();
  for (const c of L.checkpoints) {
    for (const b of L.solids) {
      const inside = c.x > b.x0 - HW && c.x < b.x1 + HW && c.y > b.y0 && c.y <= b.y1;
      assert.ok(!inside, `checkpoint ${c.id} at ${c.x} sits inside solid ${b.id}`);
    }
  }
  const top = L.surfaces.find((s) => s.id === 's3_BLK');
  assert.ok(top && top.y === 967 && top.x0 === 5120 && top.x1 === 5327);
  assert.equal(L.relic_total, 7);
});

test('build: dist-test ships no raw layers and every shipped asset is in assets/manifest.json', () => {
  const p = new URL('../../dist-test/BUILD.json', import.meta.url);
  if (!existsSync(p)) return; // not built in this checkout
  const b = JSON.parse(readFileSync(p, 'utf8'));
  const files = Object.keys(b.files);
  assert.deepEqual(files.filter((f) => /^assets\/scene[23]\/layers\//.test(f)), []);
  assert.ok(files.includes('assets/scene3/02_terrain.png'));
  assert.ok(files.includes('assets/seams/seam2_riser.png'));
  const m = JSON.parse(readFileSync(new URL('../../../assets/manifest.json', import.meta.url), 'utf8'));
  const shipped = files.filter((f) => f.startsWith('assets/')).map((f) => f.slice('assets/'.length));
  assert.deepEqual(shipped.filter((f) => !(f in m.files)), []);
});
