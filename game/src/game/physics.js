// Pure collision helpers. World units are source pixels, y grows downward.

export function playerBox(p, box) {
  return { x0: p.x - box.half_w, x1: p.x + box.half_w, y0: p.y - box.h, y1: p.y };
}

export function footBox(x, y, box) {
  return { x0: x - box.half_w, x1: x + box.half_w, y0: y - box.h, y1: y };
}

export function centerBox(x, y, box) {
  return { x0: x - box.half_w, x1: x + box.half_w, y0: y - box.half_h, y1: y + box.half_h };
}

export function overlaps(a, b) {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

// Horizontal support test: the central `frac` of the player's width must overlap the surface span.
function supports(s, x, halfW, frac) {
  const hw = halfW * frac;
  return x + hw > s.x0 && x - hw < s.x1;
}

// Swept landing: returns the highest surface whose top line was crossed downward between prevFoot and foot.
// Using the previous and current foot positions (not an overlap test) means fast falls cannot tunnel through
// thin one-way platforms.
export function findLanding(surfaces, x, prevFoot, foot, halfW, frac) {
  let best = null;
  for (const s of surfaces) {
    if (prevFoot <= s.y + 0.01 && foot >= s.y && supports(s, x, halfW, frac)) {
      if (!best || s.y < best.y) best = s;
    }
  }
  return best;
}

// Is the player standing on some surface right now (foot exactly on its line)?
export function supportAt(surfaces, x, foot, halfW, frac) {
  for (const s of surfaces) {
    if (Math.abs(foot - s.y) < 0.5 && supports(s, x, halfW, frac)) return s;
  }
  return null;
}

// Step-up (DESIGN section 5.3): a grounded player with no support under the feet may climb onto the nearest
// surface whose top lies at most `maxUp` px above the foot, provided it supports the centre of the body.
// Returns that surface or null. maxUp <= 0 disables the rule.
export function stepUpAt(surfaces, x, foot, maxUp, halfW, frac) {
  if (!(maxUp > 0)) return null;
  let best = null;
  for (const s of surfaces) {
    if (s.y < foot - 0.5 && s.y >= foot - maxUp && supports(s, x, halfW, frac)) {
      if (!best || s.y > best.y) best = s;
    }
  }
  return best;
}

// Solid block side collision (RZ-P3). A block is an axis-aligned rect {x0,x1,y0 (top),y1 (bottom)} in world px.
// The player's body is [feetY - h, feetY] tall and 2*halfW wide. Only a body whose feet are below the block top
// (feetY > y0) and whose top is above its bottom (feetY - h < y1) can touch the side faces; standing on the top
// (feetY === y0) never counts, so landing on a block works. Returns the corrected centre x and the side hit
// (-1 = pushed to the left face, +1 = right face, 0 = none). A body that starts overlapping the block (e.g. a spawn)
// is pushed out through the nearest face.
export function blockSideX(x, prevX, halfW, feetY, h, box) {
  if (!(feetY > box.y0 && feetY - h < box.y1)) return { x, hit: 0 };
  if (x + halfW <= box.x0 || x - halfW >= box.x1) return { x, hit: 0 };
  if (prevX + halfW <= box.x0) return { x: box.x0 - halfW, hit: -1 };
  if (prevX - halfW >= box.x1) return { x: box.x1 + halfW, hit: 1 };
  const left = box.x0 - halfW, right = box.x1 + halfW;
  return Math.abs(x - left) <= Math.abs(x - right) ? { x: left, hit: -1 } : { x: right, hit: 1 };
}

export function approach(v, target, delta) {
  if (v < target) return Math.min(v + delta, target);
  if (v > target) return Math.max(v - delta, target);
  return v;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
