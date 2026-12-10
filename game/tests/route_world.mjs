import { readFileSync } from 'node:fs';

// Reference route for the three-section world (relic-zero-world.level.json). Same contract as route.mjs: each
// frame it reads the observed snapshot and returns the keys to hold; it never writes game state. The surface
// surface table is read from the world level file at load time (no hand transcription).
//
// Goal kinds:
//   relic: done when that relic id is collected (the route walks onto its host surface first)
//   walk:  done when standing on `surf` near `x`
// Optional per goal: `take` (explicit take-off x for a jump), `takeFrom` ({surfaceId: x}, take-off x only when
// standing on that surface), `hold` (fixed jump hold in sim seconds; omitted = hold while rising below the target
// top, which gives a full jump for tall climbs and a short hop for stairs).
//
// Enemy handling (reads only the snapshot's enemy states):
//   crawler: when a live crawler on the same floor is in its wind-up or charge and is facing the explorer 150..300 px
//            away, the route jumps (a full arc clears the 128 px crawler body before the crawler arrives).
//   drone:   no dodge. A drone's dive does contact damage only while active; the route keeps moving, takes the hit
//            (invulnerability 1.2 s) and relies on the checkpoint respawn. Stunned/recovering drones are harmless.
// Stuck watchdog: if the goal index has not advanced for 25 s of play time, `stuck` becomes true and the route
// keeps trying; the runner treats `stuck` as a failure.

// Surface table: generated from the world level, so the route cannot drift from the geometry it walks.
const LEVEL = JSON.parse(readFileSync(new URL('../levels/relic-zero-world.level.json', import.meta.url), 'utf8'));
export const WORLD_SURF = Object.fromEntries(LEVEL.surfaces.map((s) => [s.id, { y: s.y, x0: s.x0, x1: s.x1 }]));

const PLAN = [
  { name: 'crystal_1', kind: 'relic', relic: 'relic_crystal_1', surf: 's1_p1', x: 1110 },
  { name: 'crystal_2', kind: 'relic', relic: 'relic_crystal_2', surf: 's1_p2', x: 1644 },
  { name: 'crystal_3', kind: 'relic', relic: 'relic_crystal_3', surf: 's1_p3', x: 2098 },
  { name: 'gate', kind: 'walk', surf: 's1_ground', x: 2440 },
  { name: 'G1', kind: 'walk', surf: 's2_G1', x: 2700 },
  { name: 'P2', kind: 'walk', surf: 's2_P2', x: 3400 },
  { name: 'crystal_4', kind: 'relic', relic: 'relic_crystal_2b', surf: 's2_P3', x: 3920 },
  { name: 'P4', kind: 'walk', surf: 's2_P4', x: 4400 },
  { name: 'crystal_5', kind: 'relic', relic: 'relic_crystal_3b', surf: 's2_P6', x: 4910 },
  // RZ-P3: the seam-2 drop is closed by the stone block; P6 falls onto its top (or G2), then the block top leads down to GL
  { name: 'BLK', kind: 'walk', surf: 's3_BLK', x: 5230, takeFrom: { s2_G2: 5010 }, hold: 0.1 },
  { name: 'GL', kind: 'walk', surf: 's3_GL', x: 5450 },
  { name: 'T0', kind: 'walk', surf: 's3_T0', x: 6060 },
  { name: 'T1', kind: 'walk', surf: 's3_T1', x: 6220 },
  { name: 'T2', kind: 'walk', surf: 's3_T2', x: 6380 },
  { name: 'crystal_6', kind: 'relic', relic: 'relic_crystal_1b', surf: 's3_PA', x: 6370 },
  { name: 'crystal_7', kind: 'relic', relic: 'relic_crystal_2c', surf: 's3_PB', x: 6670 },
  { name: 'SF', kind: 'walk', surf: 's3_SF', x: 6895 },
  { name: 'SG', kind: 'walk', surf: 's3_SG', x: 7030 },
  { name: 'DA_jump', kind: 'walk', surf: 's3_DA', x: 7330, take: 7000, hold: 0.12 },
  { name: 'door', kind: 'walk', surf: 's3_DA', x: 7445 },
];

const STUCK_S = 25;

// Walk/steer toward a target x with braking, as route.mjs does.
function steer(keys, dx, vx, air) {
  const decel = air ? 3400 : 6400;
  const stop = (vx * vx) / (2 * decel) + 6;
  if (Math.abs(dx) <= 10) {
    if (Math.abs(vx) > 60) {
      if (vx > 0) keys.left = true;
      else keys.right = true;
    }
    return;
  }
  if (dx * vx > 0 && Math.abs(dx) <= stop) {
    if (vx > 0) keys.left = true;
    else keys.right = true;
    return;
  }
  if (dx > 0) keys.right = true;
  else keys.left = true;
}

// Take-off x on `here` for a jump toward target T: near the target's nearest end, so the arc lands on it.
function takeOff(here, T) {
  const H = WORLD_SURF[here];
  if (T.x0 > H.x1 - 60) return Math.min(H.x1 - 30, Math.max(H.x0 + 30, T.x0 - 60));
  if (T.x1 < H.x0 + 60) return Math.max(H.x0 + 30, Math.min(H.x1 - 30, T.x1 + 60));
  return (H.x0 + H.x1) / 2;
}

// A crawler on the explorer's floor that is winding up or charging, facing the explorer, 150..300 px away.
// Returns the crawler or null. Only the snapshot is read.
export function crawlerThreat(s, p) {
  if (!p.onGround) return null;
  for (const e of s.enemies) {
    if (e.kind !== 'crawler' || !e.alive) continue;
    if (e.st !== 'windup' && e.st !== 'charge') continue;
    if (Math.abs(e.y - p.y) > 4) continue;
    const dx = p.x - e.x;
    const dist = Math.abs(dx);
    if (Math.sign(dx) === e.dir && dist >= 150 && dist <= 300) return e;
  }
  return null;
}

export function createWorldRouteDriver() {
  let goal = 0;
  let jumping = false;
  let holdUntil = -1;
  let coolUntil = -1;
  let evadeUntil = -1;
  let last = '';
  let progressAt = 0; // play time of the last goal advance
  let stuck = false;

  // which surface the player stands on (grounded and foot on the line, centre within the support span)
  function standing(p) {
    if (!p.onGround) return null;
    for (const [k, v] of Object.entries(WORLD_SURF)) {
      if (Math.abs(p.y - v.y) < 1 && p.x > v.x0 - 35 && p.x < v.x1 + 35) return k;
    }
    return null;
  }

  return {
    get stepName() {
      return last;
    },
    get goalName() {
      return PLAN[Math.min(goal, PLAN.length - 1)].name;
    },
    get stuck() {
      return stuck;
    },
    next(s) {
      const p = s.player;
      const now = s.playT;
      const advance = () => {
        goal++;
        jumping = false;
        progressAt = now;
        stuck = false;
      };
      while (goal < PLAN.length) {
        const g = PLAN[goal];
        const done = g.kind === 'relic' ? s.relics.ids.includes(g.relic) : standing(p) === g.surf && Math.abs(p.x - g.x) <= 25;
        if (!done) break;
        advance();
      }
      // overshoot: a walk goal whose next goal sits on the surface we are already standing on is complete
      if (goal + 1 < PLAN.length && PLAN[goal].kind === 'walk' && standing(p) === PLAN[goal + 1].surf) advance();
      if (s.mode === 'won') return null;
      if (goal >= PLAN.length || s.mode !== 'play') return {};
      if (now - progressAt > STUCK_S) stuck = true;
      const g = PLAN[goal];
      const T = WORLD_SURF[g.surf];
      const keys = { left: false, right: false, jump: false };
      const here = standing(p);
      const press = () => {
        if (!jumping && p.onGround && now >= coolUntil) {
          jumping = true;
          holdUntil = now + (g.hold ?? 0.12);
          coolUntil = now + 0.3;
        }
      };

      // crawler telegraph: jump over it before it arrives (the arc is held for 0.5 s)
      const threat = crawlerThreat(s, p);
      if (threat && now >= coolUntil) {
        evadeUntil = now + 0.5;
        coolUntil = now + 0.3;
        jumping = false;
      }
      const evading = now < evadeUntil;

      if (here === g.surf) {
        last = `${g.name}:walk`;
        steer(keys, g.x - p.x, p.vx, false);
      } else if (here) {
        const H = WORLD_SURF[here];
        const up = T.y < H.y - 1;
        const stepUp = up && H.y - T.y <= 40 && T.x0 - H.x1 <= 35; // a seam or stair edge we walk onto
        const takeAt = g.takeFrom?.[here];
        const needsJump = (up && !stepUp) || g.take !== undefined || takeAt !== undefined;
        if (needsJump) {
          const take = takeAt ?? g.take ?? takeOff(here, T);
          const dx = take - p.x;
          const dir = Math.sign(g.x - p.x) || 1;
          const passed = dx * dir < 0 && Math.abs(dx) < 90;
          if (Math.abs(dx) > 12 && !passed) {
            last = `${g.name}:to_takeoff`;
            if (dx > 0) keys.right = true;
            else keys.left = true;
          } else {
            last = `${g.name}:jump`;
            press();
            const tx = Math.max(T.x0 + 45, Math.min(T.x1 - 45, g.x));
            steer(keys, tx - p.x, p.vx, false);
          }
        } else {
          last = `${g.name}:walk_to`;
          // a lower target is reached by walking off this edge in the goal's direction
          const mid = (H.x0 + H.x1) / 2;
          const tx = T.y > H.y + 1 ? (g.x >= mid ? Math.max(g.x, H.x1 + 60) : Math.min(g.x, H.x0 - 60)) : Math.max(T.x0 + 10, Math.min(T.x1 - 10, g.x));
          steer(keys, tx - p.x, p.vx, false);
        }
      } else {
        last = `${g.name}:air`;
        const tx = Math.max(T.x0 + 45, Math.min(T.x1 - 45, g.x));
        steer(keys, tx - p.x, p.vx, true);
      }

      if (threat) last = `${g.name}:evade_crawler`;
      if (evading) {
        keys.jump = true;
        return keys;
      }

      // hold the jump: fixed hold when the goal sets one, else while rising toward the target top
      if (jumping) {
        const keep = g.hold !== undefined ? now < holdUntil : p.onGround ? now < holdUntil : p.vy < 0 && p.y > T.y - 40;
        if (keep) keys.jump = true;
        else jumping = false;
      }
      return keys;
    },
  };
}
