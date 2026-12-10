// Reference route controller. The unit tests use it, and the browser e2e controller sends its output as real
// key events. Each frame it reads the observed snapshot, the way a player reacts to the screen, and decides
// which keys to hold. It never writes game state. It knows the level layout, as a player who has seen the
// screen would.
const SURF = {
  floor: { y: 1150, x0: 0, x1: 2560 },
  p1: { y: 834, x0: 934, x1: 1304 },
  p2: { y: 696, x0: 1459, x1: 1824 },
  p3: { y: 836, x0: 1923, x1: 2291 },
};
const PLAN = [
  { name: 'crystal_1', surf: 'p1', x: 1110, done: (s) => s.relics.ids.includes('relic_crystal_1') },
  { name: 'crystal_2', surf: 'p2', x: 1644, done: (s) => s.relics.ids.includes('relic_crystal_2') },
  { name: 'crystal_3', surf: 'p3', x: 2098, done: (s) => s.relics.ids.includes('relic_crystal_3') },
  { name: 'door', surf: 'floor', x: 2445, done: (s) => s.mode === 'won' },
];

// Steer toward x with braking: press the opposite direction once the stopping distance is reached.
function steer(keys, dx, vx, air) {
  const decel = air ? 3400 : 6400;
  const stop = (vx * vx) / (2 * decel) + 6;
  if (Math.abs(dx) <= 10) {
    if (Math.abs(vx) > 60) { if (vx > 0) keys.left = true; else keys.right = true; }
    return;
  }
  if (dx * vx > 0 && Math.abs(dx) <= stop) {
    if (vx > 0) keys.left = true; else keys.right = true;
    return;
  }
  if (dx > 0) keys.right = true; else keys.left = true;
}

function surfaceOf(s) {
  if (!s.player.onGround) return null;
  for (const [k, v] of Object.entries(SURF)) if (Math.abs(s.player.y - v.y) < 1) return k;
  return null;
}

export function createRouteDriver() {
  let goal = 0;
  // Timers are in SIM seconds (snapshot playT), so the controller behaves the same whether it is called every
  // fixed step (unit tests) or at a lower, irregular rate over CDP (browser e2e).
  let holdUntil = -1; // hold jump until this playT
  let coolUntil = -1; // no new press before this playT (forces a release, so each jump is a new key press)
  let stompUntil = -1;
  let dodge = 0;
  let dodgeDir = 0;
  let airTarget = null;
  let last = '';
  let lastT = null; // playT at the previous call: the controller's own update interval, for lead compensation

  return {
    get stepName() { return last; },
    next(s) {
      while (goal < PLAN.length && PLAN[goal].done(s)) goal++;
      if (s.mode === 'won') return null;
      if (goal >= PLAN.length || s.mode !== 'play') return {};
      const g = PLAN[goal];
      const p0 = s.player;
      const keys = { left: false, right: false, jump: false };
      const drone = s.enemies.find((e) => e.kind === 'drone');
      const crawler = s.enemies.find((e) => e.kind === 'crawler');
      const here = surfaceOf(s);
      const now = s.playT;
      const lead = lastT === null ? 0 : Math.min(0.15, Math.max(0, now - lastT));
      lastT = now;
      const p = { ...p0, x: p0.x + p0.vx * lead };
      const press = () => {
        if (now >= coolUntil && p.onGround) { holdUntil = now + 0.3; coolUntil = now + 0.4; }
      };

      // threat response 1: stomp a stunned drone that is close (jump, then steer onto it)
      if (drone && drone.alive && drone.st === 'stunned' && Math.abs(drone.x - p.x) < 260 && Math.abs(drone.y - p.y) < 260) {
        stompUntil = now + 0.66;
      }
      if (now < stompUntil && drone && drone.alive) {
        last = `${g.name}:stomp`;
        if (p.onGround) press();
        if (drone.x - p.x > 8) keys.right = true;
        else if (drone.x - p.x < -8) keys.left = true;
        if (now < holdUntil) keys.jump = true;
        return keys;
      }
      stompUntil = -1;
      // threat response 2: dodge the drone's telegraphed dive toward the side with more room
      if (drone && drone.alive && (drone.st === 'alert' || drone.st === 'dive') && Math.abs(drone.x - p.x) < 330 && p.onGround) {
        if (dodge === 0) {
          const sf = SURF[here || 'floor'];
          const roomL = p.x - sf.x0;
          const roomR = sf.x1 - p.x;
          dodgeDir = drone.x > p.x ? -1 : 1;
          if ((dodgeDir < 0 ? roomL : roomR) < 200) dodgeDir = roomL > roomR ? -1 : 1;
        }
        dodge = 1;
      } else if (p.onGround) dodge = 0;
      if (dodge > 0) {
        last = `${g.name}:dodge`;
        if (dodgeDir < 0) keys.left = true; else keys.right = true;
        const sf = SURF[here || 'floor'];
        if (here && here !== 'floor' && ((dodgeDir < 0 && p.x - 45 < sf.x0) || (dodgeDir > 0 && p.x + 45 > sf.x1))) {
          keys.left = false;
          keys.right = false;
        }
      } else if (here === g.surf || (!here && airTarget === g.surf)) {
        // on (or flying to) the goal surface: walk/steer to the target x
        last = `${g.name}:walk`;
        const T = SURF[g.surf];
        let tx = g.x;
        if (!here) tx = Math.max(T.x0 + 45, Math.min(T.x1 - 45, g.x));
        const dx = tx - p.x;
        steer(keys, dx, p.vx, !here);
        if (here === 'floor' && crawler && crawler.alive && Math.abs(crawler.x - p.x) < 300 && Math.sign(crawler.x - p.x) === Math.sign(dx || 1)) press();
      } else if (here) {
        // go to a take-off point for the goal surface, then jump (if up) and steer in the air
        const T = SURF[g.surf];
        const up = T.y < SURF[here].y;
        let take;
        if (up) take = g.x > p.x ? T.x0 - 170 : T.x1 + 170;
        else take = g.x > p.x ? SURF[here].x1 - 40 : SURF[here].x0 + 40;
        if (here !== 'floor') take = Math.max(SURF[here].x0 + 40, Math.min(SURF[here].x1 - 40, take));
        const dx = take - p.x;
        const lo = Math.min(p.x, g.x) - 260;
        const hi = Math.max(p.x, g.x) + 260;
        const waitDrone = up && drone && drone.alive && ((drone.st === 'alert' || drone.st === 'dive') || (drone.x > lo && drone.x < hi && drone.y > T.y - 760));
        // past the take-off point by a little (sampling latency) still counts as reaching it
        const dirG = Math.sign(g.x - p.x) || 1;
        const passed = dx * dirG < 0 && Math.abs(dx) < 90;
        if (Math.abs(dx) > 25 && !passed) {
          last = `${g.name}:to_takeoff`;
          if (dx > 0) keys.right = true; else keys.left = true;
        } else if (waitDrone) {
          last = `${g.name}:wait`;
        } else {
          last = `${g.name}:jump`;
          if (up || here !== 'floor') press();
          airTarget = g.surf;
          if (g.x > p.x) keys.right = true; else keys.left = true;
        }
      } else {
        last = `${g.name}:air`;
        // finish the jump onto the surface we took off for, even if the goal changed mid-air
        const A = airTarget ? SURF[airTarget] : null;
        const tx = A ? Math.max(A.x0 + 45, Math.min(A.x1 - 45, g.x)) : g.x;
        steer(keys, tx - p.x, p.vx, true);
      }
      if (here && here !== airTarget) airTarget = null;
      if (now < holdUntil) keys.jump = true;
      return keys;
    },
  };
}
