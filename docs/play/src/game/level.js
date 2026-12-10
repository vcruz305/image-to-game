// Level normalization. Accepts the legacy single-screen level (top-level `layers` and `door`) and the
// multi-section world level (`sections[]`, `doors[]`, `checkpoints[]`). Returns a new object; the raw
// JSON is never mutated. Normalizing an already-normalized level returns it unchanged.

export function normalizeLevel(raw) {
  if (raw.__normalized) return raw;
  const L = { ...raw };
  const W = raw.world.w;

  const rawSections = Array.isArray(raw.sections) && raw.sections.length
    ? raw.sections
    : [{ id: 's0', name: 'main', offset_x: 0, w: W, seam_blend_px: 0, layers: raw.layers || [] }];
  L.sections = rawSections.map((s) => ({
    ...s,
    offset_x: s.offset_x ?? 0,
    w: s.w ?? W,
    seam_blend_px: s.seam_blend_px ?? 0,
    layers: s.layers || [],
  }));
  // Flat list of every layer (asset loading, legacy lookups by id).
  L.layers = L.sections.flatMap((s) => s.layers);

  const rawDoors = Array.isArray(raw.doors) ? raw.doors : raw.door ? [{ ...raw.door, role: raw.door.role || 'exit', section: L.sections[0].id }] : [];
  L.doors = rawDoors.map((d) => ({ role: 'exit', ...d }));
  // Legacy alias: the exit door (single-door levels have exactly one).
  L.door = L.doors.find((d) => d.role === 'exit') || L.doors[0] || null;

  L.checkpoints = raw.checkpoints || [];
  // solid blocks: side faces block the player (the top is listed in surfaces[] as a solid_top)
  L.solids = raw.solids || [];
  L.relic_total = raw.relic_total ?? raw.relics.length;
  L.tuning = { step_up_px: 0, ...raw.tuning };
  L.respawn_hp = raw.checkpoints_policy?.respawn_hp ?? raw.player.hp;
  L.has_checkpoints = L.checkpoints.length > 0;
  Object.defineProperty(L, '__normalized', { value: true });
  return L;
}

// Index of the section whose span contains world x (clamped to the first/last section).
export function sectionIndexAt(level, x) {
  const secs = level.sections;
  for (let i = 0; i < secs.length; i++) {
    if (x >= secs[i].offset_x && x < secs[i].offset_x + secs[i].w) return i;
  }
  return x < secs[0].offset_x ? 0 : secs.length - 1;
}

export function sectionIndexById(level, id) {
  const i = level.sections.findIndex((s) => s.id === id);
  return i < 0 ? 0 : i;
}
