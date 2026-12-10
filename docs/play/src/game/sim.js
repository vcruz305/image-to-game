// Relic Zero simulation: deterministic, fixed-step, no DOM/audio/canvas access.
import { playerBox, footBox, centerBox, overlaps, findLanding, supportAt, stepUpAt, approach, clamp, blockSideX } from './physics.js';
import { normalizeLevel, sectionIndexAt, sectionIndexById } from './level.js';

export const DT = 1 / 60;

export function createSim(rawLevel) {
  const level = normalizeLevel(rawLevel);
  const T = level.tuning;
  const surfaces = level.surfaces;
  const PB = level.player.box;
  const cam = level.camera;
  const VW = level.viewport.w;
  const VH = level.viewport.h;
  const hasCheckpoints = level.has_checkpoints;
  const exitDoors = level.doors.filter((d) => d.role === 'exit');
  const gateDoors = level.doors.filter((d) => d.role === 'gate' && d.barrier);
  let events = [];
  const state = { mode: 'title', t: 0 };

  const emit = (type, extra = {}) => events.push({ type, t: +state.t.toFixed(4), ...extra });

  function freshPlayer() {
    const [x, y] = level.player.spawn;
    return {
      x, y, px: x, py: y, vx: 0, vy: 0, onGround: true, facing: level.player.facing, hp: level.player.hp,
      coyote: 0, buffer: 0, invuln: 0, hurtT: 0, landT: 0, noCut: false, airT: 0, runT: 0,
      anim: { clip: 'idle', t: 0 },
    };
  }

  function freshEnemy(e) {
    const sec = sectionIndexById(level, e.section);
    if (e.kind === 'crawler') {
      const [x, y] = e.spawn;
      return { id: e.id, kind: e.kind, def: e, sec, x, y, px: x, py: y, dir: e.dir, vx: 0, pauseT: 0, alive: true, deadT: 0, t: 0, st: 'patrol', windupT: 0 };
    }
    const [x, y] = e.center;
    return { id: e.id, kind: e.kind, def: e, sec, x, y, px: x, py: y, dir: 1, vx: 0, phase: 0, alive: true, deadT: 0, vy: 0, t: 0 };
  }

  function freshEnemies() {
    return level.enemies.map(freshEnemy);
  }

  function freshDoors() {
    return Object.fromEntries(level.doors.map((d) => [d.id, { open: false, t: 0 }]));
  }

  // Checkpoints already at or behind the spawn are active from the start (no pickup event).
  function freshCheckpoints() {
    const spawnX = level.player.spawn[0];
    return level.checkpoints.map((c) => ({ ...c, sec: sectionIndexById(level, c.section), active: c.x <= spawnX }));
  }

  function spawnRespawnPoint() {
    const [x, y] = level.player.spawn;
    const act = state.checkpoints ? state.checkpoints.filter((c) => c.active).pop() : null;
    return act ? { x: act.x, y: act.y, id: act.id, sec: act.sec } : { x, y, id: null, sec: 0 };
  }

  function snapCamera() {
    const cx = clamp(state.player.x - VW * cam.follow.lead_frac + cam.follow.look_ahead_px, cam.x_range[0], cam.x_range[1]);
    const cy = clamp(state.player.y - cam.follow.foot_to_top_px, cam.y_range[0], cam.y_range[1]);
    state.cam = { x: cx, y: clamp(cy, cam.y_range[0], cam.y_range[1]) };
    state.pcam = { ...state.cam };
  }

  function reset(mode) {
    state.mode = mode;
    state.t = 0;
    state.playT = 0;
    state.endT = 0;
    state.player = freshPlayer();
    state.enemies = freshEnemies();
    state.relics = level.relics.map((r) => ({ id: r.id, def: r, x: r.center[0], y: r.center[1], collected: false, collectT: 0 }));
    state.collected = 0;
    state.total = level.relics.length;
    state.doors = freshDoors();
    state.doorOpen = false; // true once an exit door is open (legacy snapshot field)
    state.hintT = 99;
    state.won = false;
    state.lost = false;
    state.checkpoints = freshCheckpoints();
    state.respawn = spawnRespawnPoint();
    state.respawns = 0;
    if (mode === 'title') {
      state.cam = { x: cam.title_pan.center, y: cam.y_range[1] };
      state.pcam = { ...state.cam };
    } else {
      snapCamera();
    }
  }

  reset('title');

  // ---------------------------------------------------------------- enemies
  function updateEnemies(dt) {
    for (const e of state.enemies) {
      e.px = e.x;
      e.py = e.y;
      e.t += dt;
      if (!e.alive) {
        e.deadT += dt;
        if (e.kind === 'drone') {
          e.vy = Math.min(e.vy + T.gravity * 0.5 * dt, 1400);
          e.y += e.vy * dt;
        }
        continue;
      }
      const d = e.def;
      const p = state.player;
      if (e.kind === 'crawler') {
        if (e.pauseT > 0) {
          e.pauseT -= dt;
          e.vx = 0;
          continue;
        }
        const near = p.onGround && Math.abs(p.y - e.y) < 2 && Math.abs(p.x - e.x) < d.detect_px && state.mode === 'play';
        // review D5: a readable telegraph before charging. Entering 'windup' stops the crawler and steps it back a
        // few px; when windupT expires it becomes 'charge'. windup_s defaults to 0.45 s (>= 27 fixed steps at 60 Hz),
        // so a charge is always preceded by >= 0.4 s of telegraph.
        if (e.st === 'windup') {
          e.vx = 0;
          e.windupT = Math.max(0, e.windupT - dt);
          const total = d.windup_s ?? 0.45;
          const back = (d.windup_back_px ?? 3) * (dt / total); // the few-px back-step is spread over the telegraph
          e.x = clamp(e.x - e.dir * back, d.patrol[0], d.patrol[1]);
          if (e.windupT <= 0) e.st = 'charge';
        } else if (e.st === 'charge') {
          e.charging = true;
          e.vx = e.dir * d.charge_speed;
          e.x += e.vx * dt;
        } else {
          if (near) {
            e.st = 'windup';
            e.windupT = d.windup_s ?? 0.45;
            e.charging = false;
            e.vx = 0;
            emit('windup', { id: e.id, x: Math.round(e.x), y: Math.round(e.y) });
          } else {
            e.charging = false;
            e.vx = e.dir * d.speed;
            e.x += e.vx * dt;
          }
        }
        if (e.x <= d.patrol[0]) { e.x = d.patrol[0]; e.dir = 1; e.st = 'patrol'; e.windupT = 0; e.pauseT = d.turn_pause_s; }
        if (e.x >= d.patrol[1]) { e.x = d.patrol[1]; e.dir = -1; e.st = 'patrol'; e.windupT = 0; e.pauseT = d.turn_pause_s; }
        if (near && e.st === 'patrol' && e.dir === (p.x < e.x ? -1 : 1)) e.pauseT = d.turn_pause_s; // turn-pause (pre-D5 behaviour)
      } else {
        e.phase += dt;
        e.stateT = (e.stateT || 0) + dt;
        e.cool = Math.max(0, (e.cool || 0) - dt);
        const st = e.st || 'patrol';
        if (st === 'patrol') {
          const baseY = Math.max(d.cruise_y, d.center[1] - d.rise_speed * e.phase);
          const nx = e.x + e.dir * d.patrol_speed * dt;
          if (nx <= d.patrol_x[0]) e.dir = 1;
          if (nx >= d.patrol_x[1]) e.dir = -1;
          e.vx = e.dir * d.patrol_speed;
          e.x = clamp(nx, d.patrol_x[0], d.patrol_x[1]);
          e.y = baseY + d.bob_px * Math.sin((2 * Math.PI * e.phase) / d.bob_period_s);
          const risen = baseY <= d.cruise_y;
          if (risen && e.cool <= 0 && state.mode === 'play' && Math.abs(p.x - e.x) < d.detect_px) {
            e.st = 'alert';
            e.stateT = 0;
            e.vx = 0;
            emit('alert', { id: e.id, x: Math.round(e.x), y: Math.round(e.y) });
          }
        } else if (st === 'alert') {
          if (e.stateT >= d.alert_s) {
            const tx = clamp(p.x, d.patrol_x[0] - 80, d.patrol_x[1] + 80);
            const ty = Math.min(p.y - d.dive_target_above_foot, d.dive_max_y);
            const L = Math.hypot(tx - e.x, ty - e.y) || 1;
            e.dvx = ((tx - e.x) / L) * d.dive_speed;
            e.dvy = ((ty - e.y) / L) * d.dive_speed;
            e.diveTo = ty;
            e.st = 'dive';
            e.stateT = 0;
          }
        } else if (st === 'dive') {
          e.x += e.dvx * dt;
          e.y += e.dvy * dt;
          e.vx = e.dvx;
          e.dir = e.dvx >= 0 ? 1 : -1;
          if ((e.dvy >= 0 && e.y >= e.diveTo) || (e.dvy < 0 && e.y <= e.diveTo) || e.stateT > 1.4) {
            e.st = 'stunned';
            e.stateT = 0;
            e.vx = 0;
            emit('stunned', { id: e.id, x: Math.round(e.x), y: Math.round(e.y) });
          }
        } else if (st === 'stunned') {
          e.vx = 0;
          if (e.stateT >= d.stun_s) {
            e.st = 'recover';
            e.stateT = 0;
          }
        } else if (st === 'recover') {
          e.vx = 0;
          e.y -= d.recover_speed * dt;
          e.x = clamp(e.x, d.patrol_x[0], d.patrol_x[1]);
          if (e.y <= d.cruise_y) {
            e.y = d.cruise_y;
            e.st = 'patrol';
            e.stateT = 0;
            e.cool = d.cooldown_s;
          }
        }
      }
    }
  }

  function enemyBox(e) {
    return e.kind === 'crawler' ? footBox(e.x, e.y, e.def.box) : centerBox(e.x, e.y, e.def.box);
  }

  // ---------------------------------------------------------------- player
  function hurt(p, fromX) {
    p.hp -= 1;
    p.invuln = T.invuln_s;
    p.hurtT = 0.45;
    p.vx = (p.x < fromX ? -1 : 1) * T.hurt_knock_vx;
    p.vy = -T.hurt_knock_vy;
    p.onGround = false;
    p.noCut = true;
    emit('damage', { x: Math.round(p.x), y: Math.round(p.y), hp: p.hp });
    if (p.hp <= 0) {
      if (hasCheckpoints) {
        respawn('death');
        return;
      }
      state.mode = 'lost';
      state.lost = true;
      state.endT = 0;
      emit('lose', { time: +state.playT.toFixed(2) });
    }
  }

  // Checkpoint respawn (DESIGN section 4): back at the last active checkpoint, hearts refilled when the run
  // ended at 0 hp, relics kept, and enemies from the checkpoint's section onward reset to their spawn.
  function respawn(reason) {
    const p = state.player;
    const cp = state.respawn;
    if (p.hp <= 0) p.hp = level.respawn_hp;
    Object.assign(p, {
      x: cp.x, y: cp.y, px: cp.x, py: cp.y, vx: 0, vy: 0, onGround: true, coyote: 0, buffer: 0, invuln: T.invuln_s,
      hurtT: 0, landT: 0, noCut: false, airT: 0,
    });
    state.enemies = state.enemies.map((e) => (e.sec >= cp.sec ? freshEnemy(e.def) : e));
    state.respawns += 1;
    snapCamera();
    emit('respawn', { reason, id: cp.id, x: cp.x, y: cp.y, hp: p.hp });
  }

  // Falling into a pit costs one heart; with checkpoints the player respawns there (see respawn()).
  function pitFall() {
    const p = state.player;
    p.hp -= 1;
    emit('damage', { x: Math.round(p.x), y: Math.round(p.y), hp: p.hp, pit: true });
    respawn('pit');
  }

  function pushOutOfSolids(p) {
    for (const b of level.solids) {
      const r = blockSideX(p.x, p.px, PB.half_w, p.y, PB.h, b);
      if (r.hit) {
        p.x = r.x;
        p.vx = 0;
      }
    }
  }

  function updatePlayer(input, dt, controllable) {
    const p = state.player;
    p.px = p.x;
    p.py = p.y;
    const held = controllable ? input.held : { left: false, right: false, jump: false };
    const locked = p.hurtT > 0.45 - T.hurt_lock_s;
    const dir = locked ? 0 : (held.right ? 1 : 0) - (held.left ? 1 : 0);

    // horizontal
    const target = dir * T.run_max;
    const accel = p.onGround ? (dir ? T.accel_ground : T.decel_ground) : dir ? T.accel_air : T.decel_air;
    p.vx = approach(p.vx, target, accel * dt);
    if (dir) p.facing = dir;

    // jump buffer + coyote time
    if (controllable && input.pressed.jump) p.buffer = T.buffer_s;
    else p.buffer = Math.max(0, p.buffer - dt);
    p.coyote = p.onGround ? T.coyote_s : Math.max(0, p.coyote - dt);
    if (!locked && p.buffer > 0 && p.coyote > 0) {
      p.vy = -T.jump_v;
      p.onGround = false;
      p.coyote = 0;
      p.buffer = 0;
      p.noCut = false;
      emit('jump', { x: Math.round(p.x), y: Math.round(p.y) });
    }
    // variable jump height: releasing jump while rising caps the upward speed
    if (!held.jump && !p.noCut && p.vy < -T.jump_cut_v) p.vy = -T.jump_cut_v;

    // gravity
    if (!p.onGround) p.vy = Math.min(p.vy + T.gravity * dt, T.max_fall);

    // integrate x, clamp to world bounds
    p.x = clamp(p.x + p.vx * dt, level.world.bounds_x[0], level.world.bounds_x[1]);
    if (p.x === level.world.bounds_x[0] || p.x === level.world.bounds_x[1]) p.vx = 0;

    // locked gates are solid barriers (DESIGN section 5.4): the player box cannot cross the barrier line
    for (const d of gateDoors) {
      if (state.doors[d.id].open) continue;
      const b = d.barrier;
      if (!(p.y > b.y0 && p.y - PB.h < b.y1)) continue;
      let blocked = false;
      if (p.px + PB.half_w <= b.x0 && p.x + PB.half_w > b.x0) {
        p.x = b.x0 - PB.half_w;
        blocked = true;
      } else if (p.px - PB.half_w >= b.x1 && p.x - PB.half_w < b.x1) {
        p.x = b.x1 + PB.half_w;
        blocked = true;
      }
      if (blocked) {
        p.vx = 0;
        if (state.hintT > 2.5) {
          state.hintT = 0;
          emit('hint', { text: 'locked', door: d.id, need: d.requires - state.collected });
        }
      }
    }

    // solid blocks (RZ-P3): the player cannot pass through a block's side faces; its top is a normal surface
    pushOutOfSolids(p);

    // integrate y with swept landing
    const prevFoot = p.y;
    if (!p.onGround) {
      p.y += p.vy * dt;
      if (p.vy >= 0) {
        const s = findLanding(surfaces, p.x, prevFoot, p.y, PB.half_w, T.support_frac);
        if (s) {
          const impact = p.vy;
          p.y = s.y;
          p.vy = 0;
          p.onGround = true;
          p.noCut = false;
          p.landT = 0.14;
          emit('land', { x: Math.round(p.x), y: s.y, impact: Math.round(impact), surface: s.id });
        }
      }
      p.airT += dt;
    } else {
      const s = supportAt(surfaces, p.x, p.y, PB.half_w, T.support_frac);
      if (!s) {
        // no support under the feet: step up onto a surface at most step_up_px above (a seam), else walk off
        const up = stepUpAt(surfaces, p.x, p.y, T.step_up_px, PB.half_w, T.support_frac);
        if (up) {
          p.y = up.y;
          p.vy = 0;
        } else {
          p.onGround = false; // walked off an edge; coyote time still allows a late jump
          p.vy = 0;
        }
      }
      p.airT = 0;
    }
    // second pass after the vertical step: a body that dropped past a block's top corner is pushed out of its side
    // in the same step (x is unchanged by the vertical step, so the first pass saw the old feet height)
    pushOutOfSolids(p);

    if (p.y > level.world.kill_y) {
      // safety net only: the floor spans the whole level
      if (hasCheckpoints) {
        pitFall();
      } else {
        hurt(p, p.x);
        Object.assign(p, { x: level.player.spawn[0], y: level.player.spawn[1], vx: 0, vy: 0, onGround: true });
      }
    }

    p.invuln = Math.max(0, p.invuln - dt);
    p.hurtT = Math.max(0, p.hurtT - dt);
    p.landT = Math.max(0, p.landT - dt);
    p.runT += dt * (Math.abs(p.vx) / T.run_max);
    return prevFoot;
  }

  function interact(prevFoot) {
    const p = state.player;
    const pb = playerBox(p, PB);

    for (const e of state.enemies) {
      if (!e.alive) continue;
      const eb = enemyBox(e);
      if (!overlaps(pb, eb)) continue;
      const stomp = e.def.stompable && p.vy > 0 && prevFoot <= eb.y0 + (e.def.stomp_margin_px || 24);
      if (stomp) {
        e.alive = false;
        e.deadT = 0;
        e.vy = -200;
        p.vy = -T.stomp_bounce_v;
        p.onGround = false;
        p.noCut = true;
        emit('stomp', { id: e.id, x: Math.round(e.x), y: Math.round(eb.y0) });
      } else if (p.invuln <= 0 && state.mode === 'play' && !(e.kind === 'drone' && (e.st === 'stunned' || e.st === 'recover'))) {
        // a stunned or recovering (disabled) drone deals no contact damage (review D2)
        hurt(p, e.x);
      }
    }

    for (const r of state.relics) {
      if (r.collected) continue;
      if (overlaps(pb, centerBox(r.x, r.y, r.def.box))) {
        r.collected = true;
        r.collectT = 0;
        state.collected += 1;
        emit('collect', { id: r.id, x: r.x, y: r.y, count: state.collected, total: state.total });
        for (const d of level.doors) {
          const ds = state.doors[d.id];
          if (!ds.open && state.collected >= d.requires) {
            ds.open = true;
            ds.t = 0;
            if (d.role === 'exit') state.doorOpen = true;
            emit('unlock', { id: d.id, role: d.role });
          }
        }
      }
    }

    // checkpoints: activated by passing them on the ground (DESIGN section 4)
    if (p.onGround) {
      for (const c of state.checkpoints) {
        if (!c.active && p.x >= c.x) {
          c.active = true;
          state.respawn = { x: c.x, y: c.y, id: c.id, sec: c.sec };
          emit('checkpoint', { id: c.id, x: c.x, y: c.y });
        }
      }
    }

    for (const d of exitDoors) {
      const [dx0, dy0, dx1, dy1] = d.rect;
      const atDoor = overlaps(pb, { x0: dx0, y0: dy0, x1: dx1, y1: dy1 });
      if (atDoor && state.mode === 'play') {
        if (state.doors[d.id].open && p.onGround) {
          state.mode = 'won';
          state.won = true;
          state.endT = 0;
          p.vx = 0;
          emit('win', { time: +state.playT.toFixed(2), hp: p.hp, relics: state.collected, total: state.total });
          break;
        } else if (!state.doors[d.id].open && state.hintT > 2.5) {
          state.hintT = 0;
          emit('hint', { text: 'locked', door: d.id, need: d.requires - state.collected });
        }
      }
    }
  }

  // ---------------------------------------------------------------- camera
  function updateCamera(dt) {
    state.pcam = { ...state.cam };
    const c = state.cam;
    if (state.mode === 'title') {
      const tp = cam.title_pan;
      c.x = tp.center + tp.amp * Math.sin(state.t * tp.speed);
      c.y = cam.y_range[1];
      return;
    }
    const p = state.player;
    const f = cam.follow;
    const tx = clamp(p.x - VW * f.lead_frac + p.facing * f.look_ahead_px, cam.x_range[0], cam.x_range[1]);
    const ty = clamp(p.y - f.foot_to_top_px, cam.y_range[0], cam.y_range[1]);
    c.x += (tx - c.x) * (1 - Math.exp(-dt * f.smooth_x));
    c.y += (ty - c.y) * (1 - Math.exp(-dt * f.smooth_y));
  }

  function animClip(p) {
    if (state.mode === 'won') return 'win';
    if (p.hurtT > 0 || state.mode === 'lost') return 'hurt';
    if (!p.onGround) return p.vy < 0 ? 'jump_rise' : 'fall';
    if (p.landT > 0) return 'land';
    if (Math.abs(p.vx) > 40) return 'run';
    return 'idle';
  }

  // ---------------------------------------------------------------- step
  function step(input) {
    const dt = DT;
    const pr = input.pressed;
    if (state.mode !== 'paused') state.t += dt;
    state.hintT += dt;
    for (const ds of Object.values(state.doors)) if (ds.open) ds.t += dt;

    switch (state.mode) {
      case 'title':
        if (pr.confirm) {
          reset('play');
          emit('start');
          return;
        }
        state.player.px = state.player.x;
        state.player.py = state.player.y;
        break;
      case 'paused':
        state.pcam = { ...state.cam };
        if (pr.restart) {
          reset('play');
          emit('restart');
        } else if (pr.pause || pr.confirm) {
          state.mode = 'play';
          emit('resume');
        }
        return;
      case 'won':
      case 'lost': {
        state.endT += dt;
        if (state.endT > 0.6 && (pr.restart || pr.confirm)) {
          reset('play');
          emit('restart');
          return;
        }
        updateEnemies(dt);
        const prev = updatePlayer(input, dt, false);
        if (state.mode === 'lost') interact(prev);
        break;
      }
      case 'play': {
        if (pr.restart) {
          reset('play');
          emit('restart');
          return;
        }
        if (pr.pause) {
          state.mode = 'paused';
          state.pcam = { ...state.cam };
          emit('pause');
          return;
        }
        state.playT += dt;
        updateEnemies(dt);
        const prev = updatePlayer(input, dt, true);
        interact(prev);
        break;
      }
      default:
        break;
    }
    for (const r of state.relics) if (r.collected) r.collectT += dt;
    const p = state.player;
    const clip = animClip(p);
    if (clip !== p.anim.clip) p.anim = { clip, t: 0 };
    else p.anim.t += dt;
    updateCamera(dt);
  }

  // Test/screenshot hook (TEST_BUILD only, see main.js): place the explorer grounded at (x, y) and snap the camera.
  // It is never called by gameplay code.
  function teleport(x, y) {
    const p = state.player;
    Object.assign(p, { x, y, px: x, py: y, vx: 0, vy: 0, onGround: true, coyote: 0, buffer: 0, noCut: false, airT: 0 });
    snapCamera();
  }

  function drainEvents() {
    const out = events;
    events = [];
    return out;
  }

  function snapshot() {
    const p = state.player;
    const r2 = (v) => Math.round(v * 100) / 100;
    return {
      mode: state.mode,
      t: r2(state.t),
      playT: r2(state.playT),
      player: { x: r2(p.x), y: r2(p.y), vx: r2(p.vx), vy: r2(p.vy), onGround: p.onGround, hp: p.hp, facing: p.facing, invuln: r2(p.invuln), anim: p.anim.clip },
      relics: { collected: state.collected, total: state.total, ids: state.relics.filter((r) => r.collected).map((r) => r.id) },
      enemies: state.enemies.map((e) => ({ id: e.id, kind: e.kind, x: r2(e.x), y: r2(e.y), alive: e.alive, dir: e.dir, st: e.st || (e.charging ? 'charge' : 'patrol') })),
      doorOpen: state.doorOpen,
      doors: level.doors.map((d) => ({ id: d.id, role: d.role, open: state.doors[d.id].open })),
      section: level.sections[sectionIndexAt(level, p.x)].id,
      checkpoint: state.respawn.id,
      respawns: state.respawns,
      won: state.won,
      lost: state.lost,
      cam: { x: r2(state.cam.x), y: r2(state.cam.y) },
    };
  }

  return { state, step, reset, drainEvents, snapshot, level, teleport };
}
