// A9b: level data validation against assets/scene1 (sprites, pivots, placements, bounds).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadLevel } from './_helpers.mjs';

// level paths are relative to the assets/ root; the scene1 canonical manifest names files relative to scene1/
const CANON = new URL('../../../assets/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('scene1/canonical-manifest.json', CANON), 'utf8'));
const level = loadLevel();
const byId = Object.fromEntries(manifest.assets.map((a) => [a.id, a]));
const exists = (rel) => existsSync(new URL(rel, CANON));

describe('level validation', () => {
  test('every sprite file referenced by the level exists in assets/', () => {
    const missing = [];
    for (const [name, s] of Object.entries(level.sprites)) if (!exists(s.file)) missing.push(`sprites.${name}: ${s.file}`);
    for (const l of level.layers) if (!exists(l.file)) missing.push(`layers.${l.id}: ${l.file}`);
    if (!exists(level.fx_manifest)) missing.push(`fx_manifest: ${level.fx_manifest}`);
    assert.deepEqual(missing, []);
  });

  test('every sprite key used by actors, relics and props is defined in level.sprites', () => {
    const used = [
      level.player.sprite,
      ...level.enemies.map((e) => e.sprite),
      ...level.relics.map((r) => r.sprite),
      ...level.props.map((p) => p.sprite),
    ];
    assert.deepEqual(used.filter((k) => !(k in level.sprites)), []);
  });

  test('level sprite files match the manifest file paths', () => {
    for (const [name, s] of Object.entries(level.sprites)) {
      assert.ok(byId[name], `manifest has no asset ${name}`);
      assert.equal(s.file, 'scene1/' + byId[name].file, name);
    }
  });

  test('level sprite pivots equal the manifest pivot_local_px', () => {
    for (const [name, s] of Object.entries(level.sprites)) {
      assert.deepEqual(s.pivot, byId[name].pivot_local_px, `pivot of ${name}`);
    }
  });

  test('player spawn equals placement + pivot (within 1 px, render_offset_y allowed)', () => {
    const a = byId[level.player.sprite];
    const anchor = [a.placement_source_px[0] + a.pivot_local_px[0], a.placement_source_px[1] + a.pivot_local_px[1]];
    const dx = Math.abs(level.player.spawn[0] - anchor[0]);
    const dy = Math.abs(level.player.spawn[1] - anchor[1]);
    assert.ok(dx <= 1, `x: spawn ${level.player.spawn[0]} vs anchor ${anchor[0]}`);
    assert.ok(dy <= Math.max(1, Math.abs(level.player.render_offset_y)), `y: spawn ${level.player.spawn[1]} vs anchor ${anchor[1]}`);
  });

  test('crawler spawn equals placement + pivot (within render_offset_y)', () => {
    const e = level.enemies.find((x) => x.kind === 'crawler');
    const a = byId[e.sprite];
    const anchor = [a.placement_source_px[0] + a.pivot_local_px[0], a.placement_source_px[1] + a.pivot_local_px[1]];
    assert.ok(Math.abs(e.spawn[0] - anchor[0]) <= 1, `x: ${e.spawn[0]} vs ${anchor[0]}`);
    assert.ok(Math.abs(e.spawn[1] - anchor[1]) <= Math.abs(e.render_offset_y), `y: ${e.spawn[1]} vs ${anchor[1]}`);
  });

  test('drone center equals placement + pivot exactly', () => {
    const e = level.enemies.find((x) => x.kind === 'drone');
    const a = byId[e.sprite];
    assert.deepEqual(e.center, [a.placement_source_px[0] + a.pivot_local_px[0], a.placement_source_px[1] + a.pivot_local_px[1]]);
  });

  test('relic centers equal placement + pivot exactly', () => {
    assert.equal(level.relics.length, 3);
    for (const r of level.relics) {
      const a = byId[r.sprite];
      const anchor = [a.placement_source_px[0] + a.pivot_local_px[0], a.placement_source_px[1] + a.pivot_local_px[1]];
      assert.deepEqual(r.center, anchor, r.id);
    }
  });

  test('surfaces, platforms, relics, door and enemy patrols are inside the world rectangle', () => {
    const { w, h } = level.world;
    for (const s of level.surfaces) {
      assert.ok(s.x0 >= 0 && s.x1 <= w, `${s.id} x range ${s.x0}..${s.x1} outside 0..${w}`);
      assert.ok(s.y >= 0 && s.y <= h, `${s.id} y ${s.y} outside 0..${h}`);
    }
    for (const r of level.relics) {
      assert.ok(r.center[0] > 0 && r.center[0] < w && r.center[1] > 0 && r.center[1] < h, r.id);
    }
    const [dx0, dy0, dx1, dy1] = level.door.rect;
    assert.ok(dx0 >= 0 && dx1 <= w && dy0 >= 0 && dy1 <= h, 'door rect');
    const crawler = level.enemies.find((e) => e.kind === 'crawler');
    assert.ok(crawler.patrol[0] >= 0 && crawler.patrol[1] <= w, 'crawler patrol');
  });

  test('platforms lie inside the player clamp bounds (world.bounds_x)', () => {
    const [lo, hi] = level.world.bounds_x;
    for (const s of level.surfaces.filter((x) => x.kind === 'one_way')) {
      assert.ok(s.x0 >= lo && s.x1 <= hi, `${s.id}`);
    }
  });

  test('note: ground_floor spans 0..2560, wider than the player clamp (52..2508); not a failure', () => {
    // Informational. The player is clamped to bounds_x, so the overhang is unreachable. Recorded for the report.
    const floor = level.surfaces.find((s) => s.id === 'ground_floor');
    assert.equal(floor.x0, 0);
    assert.equal(floor.x1, level.world.w);
  });
});
