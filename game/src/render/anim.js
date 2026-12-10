// Procedural animation recipes, as pure functions of entity state and time.
// These are runtime TRANSFORMS of the extracted Ming Layer sprites (scale/rotate/offset about the pivot,
// plus alpha). They do not create new poses or new artwork. The same recipes are described in
// the animation files (not shipped).

const TAU = Math.PI * 2;
const ease = (t) => 1 - (1 - t) * (1 - t);

// Player clips, in priority order (hurt > airborne > land > run > idle). The simulation picks the clip.
export const PLAYER_CLIPS = {
  idle: (t) => {
    const b = Math.sin((TAU * t) / 1.8);
    return { sx: 1 - 0.008 * b, sy: 1 + 0.014 * b, rot: 0, dy: 0 };
  },
  run: (t, s) => {
    // stride bob at 3.4 strides/s (tied to distance via runT), forward lean, small squash at contact
    const ph = s.runT * 4.2;
    const bob = Math.abs(Math.sin(Math.PI * ph));
    return { sx: 1 + 0.03 * (1 - bob), sy: 1 - 0.035 * (1 - bob), rot: 0.07, dy: -10 * bob };
  },
  jump_rise: (t) => {
    const k = Math.min(1, t / 0.12);
    return { sx: 1 - 0.07 * (1 - k * 0.5), sy: 1 + 0.09 * (1 - k * 0.5), rot: -0.05, dy: 0 };
  },
  fall: (t) => {
    const k = Math.min(1, t / 0.2);
    return { sx: 1 + 0.02 * k, sy: 1 - 0.02 * k, rot: 0.06 * k, dy: 0 };
  },
  land: (t) => {
    const k = Math.min(1, t / 0.14);
    const sq = 1 - ease(k);
    return { sx: 1 + 0.12 * sq, sy: 1 - 0.14 * sq, rot: 0, dy: 0 };
  },
  hurt: (t) => ({ sx: 1, sy: 1, rot: -0.18 * Math.max(0, 1 - t / 0.45), dy: 0 }),
  win: (t) => {
    const h = Math.abs(Math.sin(Math.PI * t * 1.6));
    return { sx: 1 - 0.03 * h, sy: 1 + 0.05 * h, rot: 0, dy: -26 * h };
  },
};

export function playerPose(p, mode) {
  const f = PLAYER_CLIPS[p.anim.clip] || PLAYER_CLIPS.idle;
  const pose = f(p.anim.t, p);
  // invulnerability blink (visual only)
  pose.alpha = p.invuln > 0 && mode === 'play' ? (Math.floor(p.invuln * 14) % 2 ? 0.35 : 1) : 1;
  return pose;
}

export function crawlerPose(e, t) {
  if (!e.alive) {
    const k = Math.min(1, e.deadT / 0.25);
    return { sx: 1 + 0.25 * k, sy: 1 - 0.6 * k, rot: 0, dy: 0, alpha: Math.max(0, 1 - Math.max(0, e.deadT - 0.6) / 0.5) };
  }
  if (e.pauseT > 0) return { sx: 1, sy: 1 + 0.02 * Math.sin(TAU * t * 2), rot: 0, dy: 0, alpha: 1 };
  const f = e.charging ? 9 : 5;
  const b = Math.abs(Math.sin(Math.PI * t * f));
  return { sx: 1 + 0.02 * b, sy: 1 - 0.03 * b, rot: e.charging ? -0.05 * e.dir : 0, dy: -3 * b, alpha: 1 };
}

// Review D5 wind-up telegraph pose. opts.reducedMotion keeps the glow pulse (drawn by the renderer) but drops
// the squash/back-step motion, so a still frame still reads as "about to charge".
export function crawlerWindupPose(e, opts = {}) {
  if (opts.reducedMotion) return { sx: 1, sy: 1, rot: 0, dy: 0, alpha: 1 };
  const total = e.def.windup_s ?? 0.45;
  const k = Math.min(1, Math.max(0, 1 - Math.max(0, e.windupT || 0) / total)); // 0 -> 1 across the telegraph
  return { sx: 1 + 0.08 * k, sy: 1 - 0.10 * k, rot: 0, dy: 0, alpha: 1 }; // squash crouch (~scaleY 0.9, scaleX 1.08)
}

export function dronePose(e, t) {
  if (!e.alive) return { sx: 1, sy: 1, rot: e.deadT * 6, dy: 0, alpha: Math.max(0, 1 - e.deadT / 1.0) };
  switch (e.st) {
    case 'alert':
      return { sx: 1.04, sy: 1.04, rot: 0.06 * Math.sin(TAU * t * 14), dy: 0, alpha: 1 };
    case 'dive':
      return { sx: 0.96, sy: 1.06, rot: 0.2 * Math.sign(e.dvx || 0), dy: 0, alpha: 1 };
    case 'stunned':
      return { sx: 1, sy: 1, rot: 0.22 * Math.sin(TAU * t * 3), dy: 3 * Math.sin(TAU * t * 6), alpha: 1 };
    default:
      return { sx: 1, sy: 1, rot: 0.05 * Math.sin(TAU * t * 0.6), dy: 0, alpha: 1 };
  }
}

export function relicPose(r, t, i) {
  if (r.collected) {
    const k = Math.min(1, r.collectT / 0.35);
    return { sx: 1 + 0.8 * k, sy: 1 + 0.8 * k, rot: 0, dy: -40 * ease(k), alpha: 1 - k };
  }
  const ph = t * 1.3 + i * 1.7;
  return { sx: 1, sy: 1, rot: 0, dy: 7 * Math.sin(TAU * ph * 0.5), alpha: 1, glow: 0.5 + 0.5 * Math.sin(TAU * ph) };
}

export function ringPose(t) {
  return { sx: 1, sy: 1, rot: 0, dy: 5 * Math.sin((TAU * t) / 4.2), alpha: 1, glow: 0.5 + 0.5 * Math.sin((TAU * t) / 2.6) };
}

// Stride constants (RZ-C3): amplitude 18 deg at full run speed (pixel art reads better smaller), phase
// advanced by distance (runT), airborne tuck pose, reduced-motion amplitude halved. Exported for unit tests.
// Angle sign follows the renderer: rotation is applied in canvas space, so a positive angle moves the
// foot toward -x (rear) on the right-facing sprite. Legs are anti-phase, so the run cycle is symmetric.
export const STRIDE = {
  AMP: (18 * Math.PI) / 180, // full-speed amplitude per leg (rad)
  BOB_RATE: 4.2, // runT multiplier for the bob/arm-swing phase (kept in phase with the stride)
  AIR_FRONT: (-12 * Math.PI) / 180, // airborne tuck: near leg forward (canvas: negative = foot toward +x on the right-facing sprite)
  AIR_BACK: (8 * Math.PI) / 180, // airborne tuck: far leg back
  KNEE_LIFT_PX: 2, // forward-swinging leg lifts 1-2 px (approximated knee lift)
};

// Leg swing angles (radians, canvas rotation in the sprite's right-facing frame; positive = foot swings BACK).
// front = the leg on the camera side, back = the far leg. opts: { reducedMotion, hasSplit }.
// phase comes from p.runT (distance-driven), so feet do not skate when vx = 0.
export function legSwing(p, opts = {}) {
  const reduced = !!opts.reducedMotion;
  // amplitude scales with horizontal speed (renderer passes speedK = |vx|/run_max, clamped to 1)
  const speedK = opts.speedK ?? 1;
  const amp = STRIDE.AMP * (reduced ? 0.5 : 1) * speedK;
  const clip = p.anim.clip;
  if (clip === 'run') {
    const ph = p.runT * STRIDE.BOB_RATE * Math.PI;
    const s = Math.sin(ph);
    return { front: amp * s, back: -amp * s, lift: Math.max(0, -s) * STRIDE.KNEE_LIFT_PX * speedK };
  }
  if (clip === 'jump_rise' || clip === 'fall') return { front: STRIDE.AIR_FRONT, back: STRIDE.AIR_BACK, lift: 0 };
  return { front: 0, back: 0, lift: 0 }; // idle/land/hurt/win: legs straight (or the tuck above only)
}

// Selective rig (Ming Layer C01 parts): small rotations about joints, layered on top of the whole-body clip.
// Angles are in radians in the sprite's own (right-facing) frame. When the split leg parts exist
// (level rig carries leg_front/leg_back), the legs swing with a stride instead of staying rigid.
export function playerRigPose(p, opts = {}) {
  const c = p.anim.clip, t = p.anim.t;
  const r = { arm_front: 0, scarf: 0, head: 0, backpack_dy: 0, leg_front: 0, leg_back: 0, hasSplit: !!opts.hasSplit };
  if (c === 'run') {
    const ph = p.runT * STRIDE.BOB_RATE * Math.PI;
    r.arm_front = 0.32 * Math.sin(ph);
    r.scarf = -0.05 + 0.05 * Math.sin(ph * 2 + 0.8);
    r.head = 0.025 * Math.sin(ph * 2);
    r.backpack_dy = 2.5 * Math.abs(Math.sin(ph));
    const sw = legSwing(p, opts);
    r.leg_front = sw.front;
    r.leg_back = sw.back;
    r.leg_lift = sw.lift;
  } else if (c === 'jump_rise') {
    r.arm_front = -0.55 * Math.min(1, t / 0.12);
    r.scarf = 0.1;
    r.head = -0.03;
    const sw = legSwing(p, opts);
    r.leg_front = sw.front;
    r.leg_back = sw.back;
  } else if (c === 'fall') {
    r.arm_front = -0.35;
    r.scarf = -0.16 - 0.04 * Math.sin(TAU * t * 3);
    r.head = 0.02;
    const sw = legSwing(p, opts);
    r.leg_front = sw.front;
    r.leg_back = sw.back;
  } else if (c === 'land') {
    r.arm_front = 0.15 * (1 - Math.min(1, t / 0.14));
    r.backpack_dy = 3 * (1 - Math.min(1, t / 0.14));
  } else if (c === 'hurt') {
    r.arm_front = -0.4;
    r.head = -0.06;
    r.scarf = 0.12;
  } else if (c === 'win') {
    r.arm_front = -1.6 * Math.min(1, t / 0.3);
    r.scarf = -0.06 * Math.sin(TAU * t * 1.6);
  } else {
    const b = Math.sin((TAU * t) / 1.8);
    r.arm_front = 0.04 * b;
    r.scarf = 0.04 * Math.sin((TAU * t) / 2.4);
    r.head = 0.012 * b;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// RZ-8: frame-by-frame atlas explorer (assets/player/atlas.png + atlas.json). The default world renders this path;
// the 6-part rig above stays behind player_render: "rig" (classic level).
//
// Clip selection reads the raw body state (not sim's p.anim.clip) so that land can be interrupted by run and jump:
//   hurt > win(won mode) > airborne (jump while rising, fall otherwise) > run (|vx| above RUN_MIN_SPEED) > land > idle
// A land starts on every airborne -> ground transition and lasts LAND_S seconds.
export const ATLAS = {
  // Run loop length in world px: 8 frames cover two steps. Calibrated from the art: the feet are about 220 px apart
  // at the widest split of a step (1:1 source-to-world scale, atlas.json scale_from_source is baked in), so one
  // loop is ~440 px. At run_max (640 px/s) this plays 8 * 640 / 440 = 11.6 fps (inside the 8-18 fps band).
  RUN_CYCLE_PX: 440,
  RUN_FRAMES: 8,
  RUN_MIN_SPEED: 40, // same threshold as the sim's run clip
  LAND_S: 0.18, // 3 land frames, 60 ms each
  FPS: { idle: 6, jump: 10, fall: 8, hurt: 10, win: 8 },
};

// Pure clip selection from the body state. mode: sim state.mode. landing: the land timer is running.
export function atlasClip(p, mode, landing) {
  if (mode === 'won') return 'win';
  if (p.hurtT > 0 || mode === 'lost') return 'hurt';
  if (!p.onGround) return p.vy < 0 ? 'jump' : 'fall';
  if (Math.abs(p.vx) > ATLAS.RUN_MIN_SPEED) return 'run';
  if (landing) return 'land';
  return 'idle';
}

// Frame name for a clip at clip-time t (seconds) and run distance (world px, run only).
// anims = atlas.json "animations" ({ name: { frames: [...], fps, loop } }).
export function atlasFrame(anims, clip, t, distance = 0) {
  const a = anims[clip] || anims.idle;
  const n = a.frames.length;
  let i;
  if (clip === 'run') {
    const cyc = ATLAS.RUN_CYCLE_PX;
    const u = (((distance % cyc) + cyc) % cyc) / cyc; // distance-driven: feet never skate when the phase is tied to travel
    i = Math.floor(u * n) % n;
  } else if (clip === 'land') {
    i = Math.min(n - 1, Math.floor(t / (ATLAS.LAND_S / n)));
  } else {
    const fps = ATLAS.FPS[clip] ?? a.fps;
    const k = Math.floor(t * fps);
    i = a.loop ? k % n : Math.min(n - 1, k); // non-looping clips hold their last frame
  }
  return a.frames[i];
}

// Stateful animator, one per player. update(p, dt, mode, distance) -> { clip, frame, flip, t }.
// dt is the render-time delta (0 while paused). distance = p.runT * run_max (world px travelled).
export function createPlayerAnimator(anims) {
  let clip = 'idle';
  let t = 0;
  let landLeft = 0;
  let prevGround = null;
  let frame = null;
  return {
    get clip() { return clip; },
    update(p, dt, mode, distance = 0) {
      if (prevGround === null) prevGround = p.onGround;
      if (!prevGround && p.onGround) landLeft = ATLAS.LAND_S; // touchdown
      prevGround = p.onGround;
      const landing = landLeft > 0;
      const next = atlasClip(p, mode, landing);
      if (next !== clip) {
        clip = next;
        t = 0;
        if (next !== 'land') landLeft = 0; // jump, run, hurt or win cut the land short
      } else {
        t += dt;
      }
      if (clip === 'land' || landLeft > 0) landLeft = Math.max(0, landLeft - dt);
      frame = atlasFrame(anims, clip, t, distance);
      return { clip, frame, flip: p.facing < 0, t };
    },
  };
}
