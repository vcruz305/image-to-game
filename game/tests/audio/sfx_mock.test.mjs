// Node unit check for src/audio/sfx.js against a mock AudioContext.
// Verifies what can be measured without an audio clock: scheduled end times < 1.2 s,
// master gain <= 0.5, rate limit, node disconnection after voices end, no-op fallbacks.
// Run: node game/tests/audio/sfx_mock.test.mjs
import assert from 'node:assert/strict';

class Param {
  constructor(v = 0) { this.value = v; this.events = []; }
  setValueAtTime(v, t) { this.events.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v, t) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, tc) { this.events.push(['target', v, t, tc]); return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
}

let ALL_NODES = [];
class Node {
  constructor(kind) { this.kind = kind; this.disconnected = 0; this.outs = []; ALL_NODES.push(this); }
  connect(dst) { this.outs.push(dst); return dst; }
  disconnect() { this.disconnected++; this.outs = []; }
}
class GainNode extends Node { constructor() { super('gain'); this.gain = new Param(1); } }
class BiquadFilterNode extends Node { constructor() { super('biquad'); this.type = ''; this.frequency = new Param(350); this.Q = new Param(1); } }
class DynamicsCompressorNode extends Node { constructor() { super('compressor'); } }
class OscillatorNode extends Node {
  constructor() { super('osc'); this.type = 'sine'; this.frequency = new Param(440); this.detune = new Param(0); this.started = null; this.stopAt = null; this.onended = null; }
  start(t) { this.started = t; }
  stop(t) { this.stopAt = t; }
}
class AudioBufferSourceNode extends Node {
  constructor() { super('src'); this.buffer = null; this.loop = false; this.started = null; this.stopAt = null; this.onended = null; }
  start(t) { this.started = t; }
  stop(t) { this.stopAt = t; }
}
class AudioBuffer {
  constructor(ch, len) { this.d = new Float32Array(len); }
  getChannelData() { return this.d; }
}

class MockAudioContext {
  constructor() { this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 48000; this.destination = new Node('dest'); }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createGain() { return new GainNode(); }
  createBiquadFilter() { return new BiquadFilterNode(); }
  createDynamicsCompressor() { return new DynamicsCompressorNode(); }
  createOscillator() { return new OscillatorNode(); }
  createBufferSource() { return new AudioBufferSourceNode(); }
  createBuffer(ch, len, sr) { return new AudioBuffer(ch, len); }
}

// The module reads window.AudioContext at call time, so install the mock before importing per case.
globalThis.window = { AudioContext: MockAudioContext };
const { createAudio } = await import('../../src/audio/sfx.js');

const TYPES = ['start', 'jump', 'land', 'collect', 'unlock', 'damage', 'stomp', 'win', 'lose', 'restart', 'pause', 'resume'];
const results = {};

// Helper: nodes created while f() runs, split by kind.
function capture(f) {
  const before = ALL_NODES.length;
  f();
  return ALL_NODES.slice(before);
}

// --- 1. Per-cue scheduled end times, master gain, and cleanup ---
{
  const a = createAudio({ volume: 9 }); // clamped to 0.5
  const master = ALL_NODES.find((n) => n.kind === 'gain' && n.gain.value === 0.5);
  assert.ok(master, 'master gain clamped to 0.5');
  results.masterClamped = master.gain.value;
  await a.unlock();
  const cueEnds = {};
  for (const t of TYPES) {
    const nodes = capture(() => a.play(t));
    const sources = nodes.filter((n) => n.kind === 'osc' || n.kind === 'src');
    assert.ok(sources.length > 0, `${t} creates sources`);
    const t0 = 0.02;
    const maxStop = Math.max(...sources.map((s) => s.stopAt));
    cueEnds[t] = +(maxStop).toFixed(3);
    assert.ok(maxStop - 0 < 1.2, `${t} ends before 1.2 s (got ${maxStop})`);
    assert.ok(sources.every((s) => s.started >= t0 - 1e-9), `${t} starts at/after t0`);
    // Fire onended for every source, as the browser would when they stop.
    for (const s of sources) s.onended && s.onended();
    assert.ok(nodes.every((n) => n.disconnected >= 1), `${t} nodes disconnected after end`);
    // Let the rate limiter's per-type counter drop back to zero before next cue.
  }
  results.cueMaxStopSeconds = cueEnds;
  results.maxCueEnd = Math.max(...Object.values(cueEnds));
  results.statsAfterSingles = a.stats();
  assert.equal(a.stats().liveVoices, 0, 'no live voices after all sounds ended');
}

// --- 2. 200 rapid sounds (stalled clock, as in headless Chrome): rate limit + cleanup ---
{
  ALL_NODES = [];
  const a = createAudio();
  await a.unlock();
  let threw = false;
  const created = [];
  try {
    for (let i = 0; i < 200; i++) created.push(...capture(() => a.play(TYPES[i % TYPES.length])));
  } catch (e) { threw = true; }
  const s = a.stats();
  results.rapid = { threw, admitted: s.admitted, dropped: s.dropped, liveVoices: s.liveVoices, errors: s.errors };
  assert.equal(threw, false);
  assert.equal(s.admitted + s.dropped, 200);
  assert.ok(s.admitted <= TYPES.length * 6, 'at most 6 per type admitted');
  assert.equal(s.errors, 0);
  // Fire every created source's onended; everything must release and disconnect.
  for (const n of created) if (n.onended) n.onended();
  assert.equal(a.stats().liveVoices, 0, 'all voices released');
  // Fresh burst of one type after release works again.
  const again = a.stats().admitted;
  a.play('collect');
  assert.equal(a.stats().admitted, again + 1, 'type admissible again after release');
  // Single-type burst is capped at 6 with stalled clock.
  for (let i = 0; i < 200; i++) a.play('stomp');
  results.singleTypeAdmittedOfBurst = a.stats().admitted - again - 1;
  assert.ok(results.singleTypeAdmittedOfBurst <= 6);
}

// --- 3. Mute ramps master, play ignored, ambient follows mute ---
{
  ALL_NODES = [];
  const a = createAudio();
  await a.unlock();
  const master = ALL_NODES.find((n) => n.kind === 'gain');
  a.setMuted(true);
  const last = master.gain.events[master.gain.events.length - 1];
  assert.equal(last[0], 'target');
  assert.equal(last[1], 0, 'mute ramps master to 0');
  const before = a.stats().admitted;
  a.play('win');
  assert.equal(a.stats().admitted, before, 'play ignored while muted');
  a.ambient(true);
  assert.equal(a.stats().ambient, false, 'ambient does not start while muted');
  a.setMuted(false);
  assert.equal(a.stats().ambient, true, 'ambient resumes on unmute');
  a.ambient(false);
  assert.equal(a.stats().ambient, false);
  results.muteChecks = 'pass';
}

// --- 4. Ambient: starts only after unlock, stops cleanly, nodes disconnect ---
{
  ALL_NODES = [];
  const a = createAudio();
  a.ambient(true);
  assert.equal(a.stats().ambient, false, 'ambient not started before unlock');
  await a.unlock();
  assert.equal(a.stats().ambient, true, 'ambient starts on unlock when requested');
  const sources = ALL_NODES.filter((n) => n.kind === 'osc' || n.kind === 'src');
  assert.ok(sources.every((s) => s.started !== null), 'ambient sources started');
  a.ambient(false);
  assert.equal(a.stats().ambient, false);
  const stopped = sources.filter((s) => s.stopAt !== null);
  assert.equal(stopped.length, sources.length, 'all ambient sources scheduled to stop');
  results.ambientStopTimes = stopped.map((s) => +s.stopAt.toFixed(3));
}

// --- 5. Fallbacks: never throw, return no-op with same API ---
{
  const saved = globalThis.window;
  globalThis.window = {}; // no AudioContext, no webkitAudioContext
  const a = createAudio();
  assert.equal(a.stats().state, 'unavailable');
  assert.equal(await a.unlock(), false);
  a.play('jump'); a.play('bogus'); a.setMuted(true); a.ambient(true); a.ambient(false);
  assert.equal(a.isMuted(), true);
  results.noCtxNoop = 'pass';

  globalThis.window = { AudioContext: function Boom() { throw new Error('boom'); } };
  const b = createAudio();
  assert.equal(b.stats().state, 'unavailable');
  assert.equal(await b.unlock(), false);
  results.throwingCtorNoop = 'pass';

  globalThis.window = { webkitAudioContext: MockAudioContext };
  const c = createAudio();
  assert.equal(c.stats().state, 'suspended', 'webkit prefix constructor used');
  results.webkitPrefixUsed = 'pass';
  globalThis.window = saved;
}

console.log(JSON.stringify({ ok: true, results }, null, 2));
