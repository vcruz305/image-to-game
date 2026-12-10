// Canvas 2D renderer for Relic Zero.
// Art: each extracted Ming Layer PNG is drawn individually at its parallax factor; sprites are drawn at their
// source-registered pivots. Runtime effects (water streaks, glows, particles, telegraphs) are code-drawn and
// kept separate from the extracted art.
import { playerPose, playerRigPose, crawlerPose, crawlerWindupPose, dronePose, relicPose, ringPose, createPlayerAnimator } from './anim.js';
import { mulberry32 } from '../core/rng.js';

const lerp = (a, b, t) => a + (b - a) * t;

export function createRenderer(canvas, assets, level, fxDefs, opts = {}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const VW = level.viewport.w;
  const VH = level.viewport.h;
  const REF = level.camera.reference;
  const W = level.world.w;
  const SECS = level.sections;
  const H = level.world.h;
  const rand = mulberry32(1337);
  const hidden = new Set();
  let scale = 1;
  let dpr = 1;
  let shakeT = 0;
  let shakeAmp = 0;
  let reducedMotion = false;
  const particles = [];
  const droneTrail = [];
  const glowColor = {};
  const water = {};
  let debug = !!opts.debug;
  let lastStats = { draws: 0 };

  // ---------------------------------------------------------------- setup helpers
  function avgColor(img) {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, 32, 32);
    const d = x.getImageData(0, 0, 32, 32).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 200) {
        const w = d[i] + d[i + 1] + d[i + 2]; // weight bright pixels (the glowing part)
        r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
      }
    }
    return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [255, 255, 255];
  }
  for (const id of Object.keys(level.sprites)) glowColor[id] = avgColor(assets[id]);

  // water streak effect: mask (luma -> alpha) + scrolling seeded streak texture
  for (const [id, def] of Object.entries(fxDefs.items || {})) {
    const m = assets['fx:' + id];
    if (!m) continue;
    const [w, h] = def.size_px;
    const mc = document.createElement('canvas');
    mc.width = w;
    mc.height = h;
    const mx = mc.getContext('2d');
    mx.drawImage(m, 0, 0);
    const im = mx.getImageData(0, 0, w, h);
    for (let i = 0; i < im.data.length; i += 4) {
      im.data[i + 3] = im.data[i];
      im.data[i] = im.data[i + 1] = im.data[i + 2] = 255;
    }
    mx.putImageData(im, 0, 0);
    const tex = document.createElement('canvas');
    tex.width = w;
    tex.height = h;
    const tx = tex.getContext('2d');
    for (let k = 0; k < Math.max(6, w / 5); k++) {
      const x = Math.floor(rand() * w);
      const y = Math.floor(rand() * h);
      const len = 30 + rand() * 90;
      const a = 0.35 + rand() * 0.5;
      const sw = 2 + Math.floor(rand() * 3);
      const gr = tx.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, `rgba(255,255,255,${a})`);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      tx.fillStyle = gr;
      tx.fillRect(x, y, sw, len);
      if (y + len > h) tx.fillRect(x, y - h, sw, len);
    }
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    water[id] = { def, mask: mc, tex, work, speed: 260 + rand() * 60, p: (level.env_fx.find((e) => e.id === id) || {}).layer_parallax ?? 0.86 };
  }

  // ---------------------------------------------------------------- canvas sizing
  function resize() {
    const cw = canvas.clientWidth || VW;
    const ch = canvas.clientHeight || VH;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cw * dpr));
    canvas.height = Math.max(1, Math.round(ch * dpr));
    scale = canvas.height / VH; // uniform scale; the container keeps 16:9 so width matches
    // High-resolution pixel-art-styled source: smooth when downscaling (avoids aliasing shimmer), nearest when
    // magnifying (keeps pixels crisp). The flag must be re-applied after every canvas resize.
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.imageSmoothingQuality = 'high';
  }

  // ---------------------------------------------------------------- camera helpers
  // Parallax origin of a layer that belongs to a section starting at world x = O (O = 0 for single-section
  // levels). With p = 1 this is the camera itself. Matches DESIGN section 5.2:
  //   sx = O + x_local - (p * camX + (1 - p) * (O + REF))
  function layerCam(cam, p, O = 0) {
    return [REF[0] + p * (cam.x - O - REF[0]), REF[1] + p * (cam.y - REF[1])];
  }
  const snap = (v) => Math.round(v * scale) / scale;
  const CULL_M = 256; // world px; section culling margin (seam pieces extend up to 96 px past a section)

  // Paints the part of a section layer that lies in screen X range [A, B) (world units, view left = 0).
  // The section image is W wide at world offset O; its column xl lands at screen X = xl - lx.
  function drawSecLayer(c, img, sec, p, cam, A, B) {
    const O = sec.offset_x;
    const [lx, ly] = layerCam(cam, p, O);
    const a = Math.max(A, 0), b = Math.min(B, VW);
    if (b <= a) return;
    const sx0 = Math.max(0, a + lx), sx1 = Math.min(sec.w, b + lx);
    const sy0 = Math.max(0, ly), sy1 = Math.min(H, ly + VH);
    if (sx1 <= sx0 || sy1 <= sy0) return;
    const dx = Math.round((sx0 - lx) * scale), dy = Math.round((sy0 - ly) * scale);
    const dw = Math.round((sx1 - lx) * scale) - dx, dh = Math.round((sy1 - ly) * scale) - dy;
    c.drawImage(img, sx0, sy0, sx1 - sx0, sy1 - sy0, dx, dy, dw, dh);
    lastStats.draws++;
  }

  // Seam pieces (RZ-P2/RZ-S): a stone riser or a full-height seam occluder, placed in section-local coordinates
  // (x may be negative: an occluder centred on the seam starts 120 px left of it). Drawn 1:1 in world px at the
  // piece's own parallax, with the same mapping as drawSecLayer (column xl lands at screen xl - lx).
  function drawPiece(img, sec, L, cam) {
    const [lx, ly] = layerCam(cam, L.parallax, sec.offset_x);
    const X = Math.round((L.x - lx) * scale), Y = Math.round((L.y - ly) * scale);
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    if (X + w <= 0 || X >= canvas.width || Y + h <= 0 || Y >= canvas.height) return;
    ctx.drawImage(img, X, Y, w, h);
    lastStats.draws++;
  }

  // One section layer (or seam piece). Pieces carry their own x/y; plain layers fill their section.
  function paintLayer(img, sec, L, cam, A, B) {
    if (L.piece) drawPiece(img, sec, L, cam);
    else drawSecLayer(ctx, img, sec, L.parallax, cam, A, B);
  }

  // RZ-S: a seam occluder (front, parallax 1) fades to OCC_ALPHA while the explorer overlaps it in x, so the
  // actor stays readable behind it. Smoothed per layer; visual only (no collision).
  const OCC_ALPHA = 0.35, OCC_HALF_PLAYER = 48, occAlpha = new Map();
  function occluderAlpha(L, sec, img, px, dt) {
    const x0 = sec.offset_x + L.x, x1 = x0 + img.width;
    const over = px + OCC_HALF_PLAYER > x0 && px - OCC_HALF_PLAYER < x1;
    const target = over ? OCC_ALPHA : 1;
    const a = occAlpha.has(L.id) ? occAlpha.get(L.id) : 1;
    const next = a + (target - a) * Math.min(1, dt * 14);
    occAlpha.set(L.id, next);
    return next;
  }

  function toScreen(wx, wy, cam, p = 1, O = 0) {
    const [lx, ly] = layerCam(cam, p, O);
    return [(wx - O - lx) * scale, (wy - ly) * scale];
  }

  function drawSprite(id, wx, wy, pose, flip, cam, p = 1) {
    const img = assets[id];
    const piv = level.sprites[id].pivot;
    const [X, Y] = toScreen(wx, wy + (pose.dy || 0), cam, p);
    ctx.save();
    ctx.globalAlpha = pose.alpha ?? 1;
    ctx.translate(Math.round(X), Math.round(Y));
    if (pose.rot) ctx.rotate(flip ? -pose.rot : pose.rot);
    ctx.scale((pose.sx ?? 1) * (flip ? -1 : 1), pose.sy ?? 1);
    ctx.drawImage(img, Math.round(-piv[0] * scale), Math.round(-piv[1] * scale), Math.round(img.width * scale), Math.round(img.height * scale));
    ctx.restore();
    lastStats.draws++;
  }

  // Player selective rig: same base transform as drawSprite, then each part rotated about its joint.
  const RIG = level.player.rig;
  const sm = { sx: 1, sy: 1, rot: 0 }; // smoothed player pose (render-only)
  // RZ-C3 stride: when the level rig carries the static pelvis AND both hinged leg parts with their images
  // loaded, the legs swing about their own hip pivots and the rigid 'legs' part is NOT drawn (no ghost leg).
  // Otherwise the fallback draws the rigid 'legs' part alone (no pelvis, no split legs).
  const SPLIT_PARTS = ['leg_back', 'pelvis', 'leg_front'];
  const HAS_SPLIT = !!(RIG && SPLIT_PARTS.every((id) => RIG.parts[id] && assets['rig:' + id]));
  const DRAW_ORDER = RIG
    ? (HAS_SPLIT ? RIG.back_to_front : ['legs', ...RIG.back_to_front.filter((id) => !SPLIT_PARTS.includes(id))])
    : [];
  const RIG_JOINT = { arm_front: 'shoulder', scarf: 'scarf_knot', head: 'neck' };

  // RZ-8: frame-by-frame explorer from the atlas (default world). opts.atlas = parsed atlas.json; the image is
  // assets['player:atlas']. Each frame is registered at the measured feet point, which sits on the explorer's (x, y).
  const ATLAS_META = opts.atlas || null;
  const ATLAS_ON = !!(ATLAS_META && level.player.player_render === 'atlas' && assets['player:atlas']);
  const playerAnim = ATLAS_ON ? createPlayerAnimator(ATLAS_META.animations) : null;
  function drawAtlasFrame(wx, wy, a, alpha, cam) {
    const f = ATLAS_META.frames[a.frame.replace(/\.png$/, '')].frame; // animations name files (x.png), frames are keyed by x
    const [fx, fy] = ATLAS_META.feet_px;
    const [X, Y] = toScreen(wx, wy, cam, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(Math.round(X), Math.round(Y));
    if (a.flip) ctx.scale(-1, 1); // facing left: mirror about the feet point, so the feet stay on x
    ctx.drawImage(assets['player:atlas'], f.x, f.y, f.w, f.h, Math.round(-fx * scale), Math.round(-fy * scale), Math.round(f.w * scale), Math.round(f.h * scale));
    ctx.restore();
    lastStats.draws++;
  }
  function drawRig(wx, wy, pose, rp, flip, cam) {
    const [X, Y] = toScreen(wx, wy + (pose.dy || 0), cam, 1);
    const [ax, ay] = RIG.anchor_rest_source_px;
    ctx.save();
    ctx.globalAlpha = pose.alpha ?? 1;
    ctx.translate(Math.round(X), Math.round(Y));
    if (pose.rot) ctx.rotate(flip ? -pose.rot : pose.rot);
    ctx.scale((pose.sx ?? 1) * (flip ? -1 : 1) * scale, (pose.sy ?? 1) * scale);
    for (const id of DRAW_ORDER) {
      const part = RIG.parts[id];
      const img = assets['rig:' + id];
      if (!img) continue;
      let ox = part.placement[0] - ax, oy = part.placement[1] - ay; // image top-left in rig frame
      const jn = RIG_JOINT[id];
      const rot = rp[id] || 0;
      const isSplitLeg = HAS_SPLIT && (id === 'leg_front' || id === 'leg_back');
      if (isSplitLeg && rot) {
        // stride: rotate about this leg's own hip pivot (pivot_local_px is in the image's local frame,
        // so its rig-frame position is image-origin + pivot); the forward-swinging leg lifts a px or two
        const [px0, py0] = part.pivot_local_px;
        ctx.save();
        ctx.translate(ox + px0, oy + py0);
        ctx.rotate(rot);
        if (id === 'leg_front' && rp.leg_lift) ctx.translate(0, -rp.leg_lift);
        ctx.drawImage(img, -px0, -py0);
        ctx.restore();
      } else if (jn && rot) {
        const jx = RIG.joints[jn][0] - ax, jy = RIG.joints[jn][1] - ay;
        ctx.save();
        ctx.translate(jx, jy);
        ctx.rotate(rot);
        ctx.drawImage(img, ox - jx, oy - jy);
        ctx.restore();
      } else {
        if (id === 'backpack') oy += rp.backpack_dy || 0;
        ctx.drawImage(img, ox, oy);
      }
      lastStats.draws++;
    }
    ctx.restore();
  }

  function glow(wx, wy, r, rgb, a, cam, p = 1, O = 0) {
    const [X, Y] = toScreen(wx, wy, cam, p, O);
    const R = r * scale;
    const g = ctx.createRadialGradient(X, Y, 0, X, Y, R);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.fillRect(X - R, Y - R, 2 * R, 2 * R);
    ctx.restore();
  }

  // ---------------------------------------------------------------- particles (visual only)
  function burst(x, y, n, rgb, opt = {}) {
    for (let i = 0; i < n; i++) {
      const a = opt.up ? -Math.PI / 2 + (rand() - 0.5) * (opt.spread ?? 2.2) : rand() * Math.PI * 2;
      const sp = (opt.speed ?? 300) * (0.35 + rand() * 0.8);
      particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: opt.g ?? 500, life: 0, max: (opt.life ?? 0.7) * (0.6 + rand() * 0.6),
        size: (opt.size ?? 7) * (0.6 + rand() * 0.8), rgb, add: opt.add ?? true, p: opt.p ?? 1,
      });
    }
  }

  function onEvent(ev, sim) {
    const st = sim.state;
    switch (ev.type) {
      case 'land':
        if (ev.impact > 900) {
          burst(ev.x - 30, ev.y - 4, 6, [214, 196, 160], { up: true, spread: 1.2, speed: 160, g: 400, life: 0.45, size: 8, add: false });
          burst(ev.x + 30, ev.y - 4, 6, [214, 196, 160], { up: true, spread: 1.2, speed: 160, g: 400, life: 0.45, size: 8, add: false });
        }
        break;
      case 'jump':
        burst(ev.x, ev.y - 4, 5, [220, 205, 170], { up: true, spread: 1.6, speed: 120, g: 300, life: 0.35, size: 7, add: false });
        break;
      case 'collect':
        burst(ev.x, ev.y, 34, glowColor[(level.relics.find((x) => x.id === ev.id) || {}).sprite] || [140, 255, 230], { speed: 520, g: 200, life: 0.9, size: 9 });
        burst(ev.x, ev.y, 14, [255, 255, 255], { speed: 260, g: 0, life: 0.5, size: 6 });
        shake(6, 0.15);
        break;
      case 'unlock': {
        const d = level.doors.find((x) => x.id === ev.id);
        if (d) {
          const [x0, y0, x1, y1] = d.glow_rect;
          burst((x0 + x1) / 2, (y0 + y1) / 2, 40, [190, 110, 255], { speed: 420, g: 0, life: 1.1, size: 10, p: d.layer_parallax ?? 1 });
        }
        break;
      }
      case 'checkpoint': {
        burst(ev.x, ev.y - 60, 26, [120, 255, 220], { up: true, spread: 3.0, speed: 260, g: 120, life: 0.9, size: 7 });
        break;
      }
      case 'respawn': {
        burst(ev.x, ev.y - 60, 30, [255, 255, 255], { speed: 300, g: 0, life: 0.7, size: 7 });
        break;
      }
      case 'stomp':
        burst(ev.x, ev.y, 22, [255, 200, 120], { speed: 420, g: 600, life: 0.6, size: 8 });
        shake(10, 0.2);
        break;
      case 'damage':
        burst(st.player.x, st.player.y - 150, 18, [255, 80, 80], { speed: 380, g: 500, life: 0.5, size: 8 });
        shake(16, 0.3);
        break;
      case 'stunned':
        burst(ev.x, ev.y, 12, [255, 240, 140], { speed: 260, g: 200, life: 0.5, size: 6 });
        break;
      case 'win':
        burst(st.player.x, st.player.y - 160, 50, [255, 220, 120], { speed: 600, g: 300, life: 1.3, size: 10 });
        break;
      default:
        break;
    }
  }

  function shake(a, d) {
    if (reducedMotion) return;
    shakeAmp = Math.max(shakeAmp, a);
    shakeT = Math.max(shakeT, d);
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i];
      q.life += dt;
      if (q.life >= q.max) {
        particles.splice(i, 1);
        continue;
      }
      q.vy += q.g * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
    }
    if (particles.length > 600) particles.splice(0, particles.length - 600);
  }

  function drawParticles(cam) {
    for (const q of particles) {
      const k = 1 - q.life / q.max;
      const [X, Y] = toScreen(q.x, q.y, cam, q.p, q.O || 0);
      const s = Math.max(1, Math.round(q.size * scale * (0.5 + 0.5 * k)));
      ctx.globalCompositeOperation = q.add ? 'lighter' : 'source-over';
      ctx.globalAlpha = Math.min(1, k * 1.4);
      ctx.fillStyle = `rgb(${q.rgb[0]},${q.rgb[1]},${q.rgb[2]})`;
      ctx.fillRect(Math.round(X - s / 2), Math.round(Y - s / 2), s, s);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------- environment effects
  function drawWater(cam, t) {
    for (const w of Object.values(water)) {
      if (hidden.has('fx')) continue;
      const { def, mask, tex, work } = w;
      const wx = work.getContext('2d');
      const h = work.height;
      wx.globalCompositeOperation = 'source-over';
      wx.clearRect(0, 0, work.width, h);
      const off = (t * w.speed) % h;
      wx.drawImage(tex, 0, off - h);
      wx.drawImage(tex, 0, off);
      wx.globalCompositeOperation = 'destination-in';
      wx.drawImage(mask, 0, 0);
      const p = w.p;
      const [X, Y] = toScreen(def.origin_source_px[0], def.origin_source_px[1], cam, p);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.28;
      ctx.drawImage(work, Math.round(X), Math.round(Y), Math.round(work.width * scale), Math.round(h * scale));
      ctx.restore();
      lastStats.draws++;
    }
  }

  // ---------------------------------------------------------------- main draw
  function draw(sim, alpha, realDt) {
    lastStats = { draws: 0 };
    const st = sim.state;
    const t = st.t;
    updateParticles(realDt);
    const cam = { x: lerp(st.pcam.x, st.cam.x, alpha), y: lerp(st.pcam.y, st.cam.y, alpha) };
    if (shakeT > 0) {
      shakeT -= realDt;
      const a = shakeAmp * Math.max(0, shakeT) * 4;
      cam.x += (rand() - 0.5) * a;
      cam.y += (rand() - 0.5) * a;
      if (shakeT <= 0) shakeAmp = 0;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b0f14';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const fxOn = !hidden.has('fx');
    // Sections in world order. A section is culled when its span misses the view. Its background layers come
    // first, then its effects (sun glow and water in section 1, door and gate glows), then its terrain layers.
    // Front layers (drawn in front of the actors) are painted after the actors below.
    SECS.forEach((sec) => {
      const A = sec.offset_x - cam.x;
      const B = A + sec.w;
      if (B + CULL_M <= 0 || A >= VW + CULL_M) return; // margin: seam pieces hang 96 px outside their section
      const shown = (L) => !hidden.has(L.id);
      const paint = (L) => paintLayer(assets[L.id], sec, L, cam, A, B);
      sec.layers.forEach((L) => { if (!L.front && L.parallax < 1 && shown(L)) paint(L); });
      if (fxOn && sec === SECS[0]) {
        const sg = level.env_fx.find((e) => e.id === 'sun_glow');
        if (sg) glow(sg.center[0], sg.center[1], sg.radius, sg.color, 0.16 + 0.05 * Math.sin(t * 0.9), cam, sg.layer_parallax);
      }
      if (sec === SECS[0]) drawWater(cam, t);
      if (fxOn) for (const d of level.doors) if (d.section === sec.id) drawDoorFx(d, cam, t, sec, st);
      sec.layers.forEach((L) => { if (!L.front && L.parallax >= 1 && shown(L)) paint(L); });
    });

    // props and actors
    if (!hidden.has('sprites')) {
      for (const pr of level.props) {
        const pose = ringPose(t);
        glow(pr.center[0], pr.center[1] + pose.dy, 120, glowColor[pr.sprite], 0.12 + 0.1 * pose.glow, cam, pr.layer_parallax);
        drawSprite(pr.sprite, pr.center[0], pr.center[1], pose, false, cam, pr.layer_parallax);
      }
      st.relics.forEach((r, i) => {
        if (r.collected && r.collectT > 0.35) return;
        const pose = relicPose(r, t, i);
        if (!r.collected) glow(r.x, r.y + pose.dy, 90, glowColor[r.def.sprite], 0.22 + 0.18 * pose.glow, cam);
        drawSprite(r.def.sprite, r.x, r.y, pose, false, cam);
        if (!r.collected && rand() < 0.04) burst(r.x + (rand() - 0.5) * 50, r.y + (rand() - 0.5) * 50, 1, glowColor[r.def.sprite], { speed: 30, g: -40, life: 0.8, size: 5 });
      });
      for (const e of st.enemies) {
        const ex = lerp(e.px, e.x, alpha), ey = lerp(e.py, e.y, alpha);
        if (e.kind === 'drone') {
          if (e.alive && e.st === 'alert') {
            glow(ex, ey, 110, [255, 60, 50], 0.35 + 0.25 * Math.sin(t * 30), cam);
            drawBang(ex, ey - 100, cam);
            edgeWarn(ex, ey, cam, t);
          }
          if (e.alive && e.st === 'dive') edgeWarn(ex, ey, cam, t);
          if (e.alive && e.st === 'dive') {
            droneTrail.push([ex, ey]);
            if (droneTrail.length > 6) droneTrail.shift();
            droneTrail.forEach(([tx, ty], k) => drawSprite(e.def.sprite, tx, ty, { sx: 1, sy: 1, rot: 0, dy: 0, alpha: 0.08 + k * 0.03 }, e.dir > 0, cam));
          } else droneTrail.length = 0;
          if (e.alive && e.st === 'stunned') {
            glow(ex, ey, 80, [255, 240, 140], 0.15, cam);
          }
          if (e.alive || e.deadT < 1.0) drawSprite(e.def.sprite, ex, ey, dronePose(e, t), e.dir > 0, cam);
        } else {
          // review D5: wind-up telegraph — purple core glow pulse (kept under reduced motion) plus squash pose
          const wu = e.alive && e.st === 'windup';
          const coreY = ey + (e.def.render_offset_y || 0) - 46; // core glow sits near the crawler's body centre
          const pose = wu ? crawlerWindupPose(e, { reducedMotion }) : crawlerPose(e, t);
          if (e.alive || e.deadT < 1.1) drawSprite(e.def.sprite, ex, ey + (e.def.render_offset_y || 0), pose, e.dir > 0, cam);
          if (wu) {
            const total = e.def.windup_s ?? 0.45;
            const k = 1 - Math.max(0, e.windupT || 0) / total; // brightens across the telegraph
            const a = 0.3 + 0.3 * k + 0.12 * Math.sin(t * 26);
            glow(ex, coreY, 90, [190, 110, 255], Math.max(0.2, Math.min(0.75, a)), cam);
          }
          if (e.alive && e.charging && rand() < 0.3) burst(ex - e.dir * 80, ey - 6, 1, [200, 185, 150], { up: true, spread: 1.0, speed: 90, g: 300, life: 0.35, size: 6, add: false });
        }
      }
      const p = st.player;
      const px = lerp(p.px, p.x, alpha), py = lerp(p.py, p.y, alpha);
      if (ATLAS_ON) {
        const frameDt = st.mode === 'paused' ? 0 : Math.min(realDt || 1 / 60, 0.1);
        const a = playerAnim.update(p, frameDt, st.mode, p.runT * level.tuning.run_max);
        const blink = p.invuln > 0 && st.mode === 'play' ? (Math.floor(p.invuln * 14) % 2 ? 0.35 : 1) : 1;
        if (!hidden.has('explorer_frames')) drawAtlasFrame(px, py + (level.player.render_offset_y || 0), a, blink, cam);
        else drawSprite('player_explorer', px, py + (level.player.render_offset_y || 0), { sx: 1, sy: 1, rot: 0, dy: 0, alpha: blink }, p.facing < 0, cam);
      } else {
        const ppose = playerPose(p, st.mode);
        const k = 1 - Math.exp(-Math.min(realDt || 1 / 60, 0.1) * 28);
        for (const key of ['sx', 'sy', 'rot']) {
          sm[key] = st.mode === 'play' || st.mode === 'won' ? sm[key] + (ppose[key] - sm[key]) * k : ppose[key];
          ppose[key] = sm[key];
        }
        // RZ-C2: amplitude scales with horizontal speed (|vx|/run_max), clamped to 1; the phase itself
        // is distance-driven (p.runT), so legs never skate while standing.
        const speedK = Math.min(1, Math.abs(p.vx) / (level.tuning.run_max || 640));
        const rp = playerRigPose(p, { reducedMotion, speedK, hasSplit: HAS_SPLIT });
        if (RIG && !hidden.has('explorer_frames')) drawRig(px, py + (level.player.render_offset_y || 0), ppose, rp, p.facing < 0, cam);
        else drawSprite('player_explorer', px, py + (level.player.render_offset_y || 0), ppose, p.facing < 0, cam);
      }
    }
    drawParticles(cam);
    SECS.forEach((sec) => {
      const A = sec.offset_x - cam.x;
      if (sec.offset_x + sec.w - cam.x + CULL_M <= 0 || A >= VW + CULL_M) return;
      sec.layers.forEach((L) => {
        if (!L.front || hidden.has(L.id)) return;
        if (!L.occluder) {
          paintLayer(assets[L.id], sec, L, cam, A, A + sec.w);
          return;
        }
        const a = occluderAlpha(L, sec, assets[L.id], lerp(st.player.px, st.player.x, alpha), realDt || 1 / 60);
        ctx.save();
        ctx.globalAlpha = a;
        paintLayer(assets[L.id], sec, L, cam, A, A + sec.w);
        ctx.restore();
      });
    });
    if (debug) drawDebug(sim, cam);
    return lastStats;
  }

  // Door and gate art effects. The art itself lives in the section layers; this draws the glow and, for a gate,
  // the energy barrier that lifts away once the gate opens (its collider is removed on the same step).
  function drawDoorFx(d, cam, t, sec, st) {
    const ds = st.doors[d.id];
    const open = ds.open;
    const [x0, y0, x1, y1] = d.glow_rect;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const p = d.layer_parallax ?? 1;
    const a = open ? 0.35 + 0.15 * Math.sin(t * 5) : 0.08 + 0.04 * Math.sin(t * 2);
    glow(cx, cy, open ? 190 : 120, [180, 100, 255], a, cam, p, sec.offset_x);
    if (open && rand() < 0.5) {
      particles.push({ x: x0 + rand() * (x1 - x0), y: y1 - rand() * 40, vx: (rand() - 0.5) * 20, vy: -80 - rand() * 80, g: 0, life: 0, max: 1.4, size: 6, rgb: [200, 140, 255], add: true, p, O: sec.offset_x });
    }
    if (d.role === 'gate' && d.barrier) {
      const b = d.barrier;
      const lift = open ? Math.min(1, ds.t / 0.8) : 0;
      if (lift >= 1) return;
      const y0b = b.y0 - lift * (b.y1 - b.y0);
      const [X0, Y0] = toScreen(b.x0, y0b, cam, p, sec.offset_x);
      const [X1, Y1] = toScreen(b.x1, b.y1, cam, p, sec.offset_x);
      const alpha = 1 - lift;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = 'lighter';
      const grd = ctx.createLinearGradient(X0, 0, X1 + 2 * scale, 0);
      grd.addColorStop(0, 'rgba(190,110,255,0)');
      grd.addColorStop(0.5, 'rgba(230,170,255,0.9)');
      grd.addColorStop(1, 'rgba(190,110,255,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(Math.round(X0 - 6 * scale), Math.round(Y0), Math.round((X1 - X0 + 12 * scale)), Math.round(Y1 - Y0));
      ctx.restore();
    }
  }

  // review D1: when the drone is above the top of the view (explorer on the floor, camera clamped), show a
  // runtime warning marker at the top edge so the telegraph is always visible. Code-drawn UI, not artwork.
  function edgeWarn(x, y, cam, t) {
    const [X, Y] = toScreen(x, y, cam);
    if (Y > 110 * scale) return; // the in-world "!" (drawn 100 px above the drone) is visible
    const s = Math.max(2, Math.round(6 * scale));
    const r = 3.6 * s;
    const cx = Math.round(Math.min(Math.max(X, 2 * r), canvas.width - 2 * r));
    const cy = Math.round(canvas.height * 0.15); // below the HUD objective banner (DOM, ~9% of height)
    ctx.save();
    ctx.globalAlpha = 0.8 + 0.2 * Math.sin(t * 30);
    ctx.fillStyle = 'rgba(255,60,50,0.35)';
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff4a3d';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 2.1); ctx.lineTo(cx - r * 0.7, cy - r * 1.1); ctx.lineTo(cx + r * 0.7, cy - r * 1.1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff6e8';
    ctx.fillRect(Math.round(cx - s / 2), Math.round(cy - 2.2 * s), s, Math.round(2.8 * s));
    ctx.fillRect(Math.round(cx - s / 2), Math.round(cy + 1.2 * s), s, s);
    ctx.restore();
  }

  function drawBang(x, y, cam) {
    const [X, Y] = toScreen(x, y, cam);
    const s = Math.max(2, Math.round(6 * scale));
    ctx.fillStyle = '#ff4a3d';
    ctx.fillRect(Math.round(X - s / 2), Math.round(Y - 5 * s), s, 3 * s);
    ctx.fillRect(Math.round(X - s / 2), Math.round(Y - s), s, s);
  }

  function drawDebug(sim, cam) {
    const st = sim.state;
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#00ff88';
    for (const s of level.surfaces) {
      const [a, b] = toScreen(s.x0, s.y, cam);
      const [c] = toScreen(s.x1, s.y, cam);
      ctx.beginPath();
      ctx.moveTo(a, b);
      ctx.lineTo(c, b);
      ctx.stroke();
    }
    const box = (x0, y0, x1, y1, col) => {
      const [a, b] = toScreen(x0, y0, cam);
      const [c, d] = toScreen(x1, y1, cam);
      ctx.strokeStyle = col;
      ctx.strokeRect(a, b, c - a, d - b);
    };
    const p = st.player, pb = level.player.box;
    box(p.x - pb.half_w, p.y - pb.h, p.x + pb.half_w, p.y, '#00e5ff');
    for (const e of st.enemies) {
      const b = e.def.box;
      if (e.kind === 'crawler') box(e.x - b.half_w, e.y - b.h, e.x + b.half_w, e.y, '#ff3355');
      else box(e.x - b.half_w, e.y - b.half_h, e.x + b.half_w, e.y + b.half_h, '#ff3355');
    }
    for (const r of st.relics) if (!r.collected) box(r.x - 34, r.y - 34, r.x + 34, r.y + 34, '#ffee00');
    for (const d of level.doors) {
      const [dx0, dy0, dx1, dy1] = d.rect;
      box(dx0, dy0, dx1, dy1, '#c070ff');
      if (d.barrier) {
        const b = d.barrier;
        const open = st.doors[d.id].open;
        box(b.x0 - 3, b.y0, b.x1 + 3, b.y1, open ? '#4a4a4a' : '#ff00ff');
      }
    }
    for (const c of level.checkpoints) {
      ctx.strokeStyle = st.respawn.id === c.id ? '#ffffff' : '#66ffcc';
      const [X, Y] = toScreen(c.x, c.y, cam);
      ctx.beginPath();
      ctx.moveTo(X, Y);
      ctx.lineTo(X, Y - 220 * scale);
      ctx.stroke();
    }
    for (const sec of SECS) {
      const [X0] = toScreen(sec.offset_x, 0, cam);
      const [X1] = toScreen(sec.offset_x + sec.w, 0, cam);
      ctx.strokeStyle = '#ffaa00';
      ctx.strokeRect(X0, 0, X1 - X0, canvas.height);
    }
    ctx.restore();
  }

  return {
    draw,
    resize,
    onEvent,
    hidden,
    setDebug(v) { debug = v; },
    setReducedMotion(v) { reducedMotion = v; },
    get scale() { return scale; },
    get dpr() { return dpr; },
  };
}
