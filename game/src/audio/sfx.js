// Relic Zero sound effects.
// Every sound in this file is original audio synthesized at runtime with Web Audio
// (OscillatorNode, AudioBuffer white noise, BiquadFilterNode, GainNode envelopes).
// There are no sample files, no fetch, no external URLs and no copyrighted melodies.
//
// API (createAudio never throws; without Web Audio it returns a silent no-op object):
//   unlock()        create/resume the AudioContext. Call from a user gesture. Idempotent.
//                   Returns a Promise<boolean> (true when the context is running).
//   play(type, ev)  type: start jump land collect unlock damage stomp win lose
//                   restart pause resume. Unknown types are ignored. ev is accepted
//                   for API compatibility and is not used.
//   setMuted(bool) / isMuted()
//   ambient(on)     soft synthesized wind + drone loop. Starts only after unlock,
//                   stops on ambient(false) and while muted (resumes on unmute).
//   stats()         diagnostics for tests: state, muted, ambient, counters.

const MAX_MASTER = 0.5;
const DEFAULT_VOLUME = 0.4;
const MAX_VOICES_PER_TYPE = 6;
const MUTE_RAMP_S = 0.015;
const AMBIENT_LEVEL = 0.12;
const AMBIENT_FADE_S = 1.5;
const NOISE_SECONDS = 1;
const VOICE_TAIL_S = 0.01;

// Cue table. dur is the total length in seconds (always < 1.2).
// Times inside build() are relative to the voice start.
const CUE_LIST = [
  {
    type: 'start', dur: 0.9,
    build(v) { // gentle chime
      v.tone({ wave: 'sine', f: 880, at: 0, dur: 0.75, peak: 0.16, attack: 0.01 });
      v.tone({ wave: 'triangle', f: 1760, at: 0, dur: 0.75, peak: 0.04, attack: 0.01 });
      v.tone({ wave: 'sine', f: 1318.5, at: 0.14, dur: 0.7, peak: 0.12, attack: 0.012 });
    },
  },
  {
    type: 'jump', dur: 0.2,
    build(v) { // short square-wave upward blip
      v.tone({ wave: 'square', f: 300, f2: 760, at: 0, dur: 0.14, peak: 0.09, attack: 0.004, lp: 2800 });
    },
  },
  {
    type: 'land', dur: 0.22,
    build(v) { // soft filtered-noise thump
      v.noise({ type: 'lowpass', f: 520, f2: 140, q: 0.8, at: 0, dur: 0.16, peak: 0.3, attack: 0.004 });
      v.tone({ wave: 'sine', f: 110, f2: 52, at: 0, dur: 0.14, peak: 0.2, attack: 0.004 });
    },
  },
  {
    type: 'collect', dur: 0.45,
    build(v) { // bright three-note arpeggio, sine + detuned triangle shimmer
      const notes = [1046.5, 1318.5, 1568];
      notes.forEach((f, i) => {
        const at = i * 0.06;
        v.tone({ wave: 'sine', f, at, dur: 0.3, peak: 0.12, attack: 0.004 });
        v.tone({ wave: 'triangle', f, at, dur: 0.3, peak: 0.05, attack: 0.004, detune: 7 });
      });
    },
  },
  {
    type: 'unlock', dur: 1.05,
    build(v) { // rising magical chord with a glide underneath
      const chord = [392, 494, 587, 784];
      chord.forEach((f, i) => {
        const at = i * 0.08;
        v.tone({ wave: 'sine', f, at, dur: 0.8, peak: 0.08, attack: 0.03 });
        v.tone({ wave: 'triangle', f: f * 2, at, dur: 0.6, peak: 0.02, attack: 0.03, detune: 4 });
      });
      v.tone({ wave: 'sine', f: 196, f2: 392, at: 0, dur: 0.9, peak: 0.05, attack: 0.1, lp: 1500 });
    },
  },
  {
    type: 'damage', dur: 0.38,
    build(v) { // descending sawtooth buzz
      v.tone({ wave: 'sawtooth', f: 330, f2: 90, at: 0, dur: 0.35, peak: 0.1, attack: 0.005, lp: 1100, lpQ: 3 });
      v.tone({ wave: 'sawtooth', f: 333, f2: 92, at: 0, dur: 0.35, peak: 0.05, attack: 0.005, lp: 1100, lpQ: 3 });
    },
  },
  {
    type: 'stomp', dur: 0.16,
    build(v) { // punchy low blip with a tiny tick
      v.tone({ wave: 'square', f: 220, f2: 55, at: 0, dur: 0.12, peak: 0.2, attack: 0.003, lp: 1200 });
      v.noise({ type: 'lowpass', f: 2000, at: 0, dur: 0.03, peak: 0.12, attack: 0.001 });
    },
  },
  {
    type: 'win', dur: 1.05,
    build(v) { // five-note ascending fanfare (original figure)
      const notes = [[784, 0, 0.12], [1046.5, 0.12, 0.12], [1318.5, 0.24, 0.12], [1568, 0.36, 0.12], [2093, 0.48, 0.55]];
      for (const [f, at, dur] of notes) {
        v.tone({ wave: 'square', f, at, dur, peak: 0.07, attack: 0.004 });
        v.tone({ wave: 'triangle', f: f / 2, at, dur, peak: 0.09, attack: 0.004 });
      }
    },
  },
  {
    type: 'lose', dur: 1.12,
    build(v) { // slow descending three notes
      const notes = [[330, 0, 0.3], [294, 0.32, 0.3], [262, 0.66, 0.45]];
      for (const [f, at, dur] of notes) {
        v.tone({ wave: 'triangle', f, at, dur, peak: 0.14, attack: 0.02 });
        v.tone({ wave: 'sine', f: f * 2, at, dur: dur * 0.8, peak: 0.03, attack: 0.02 });
      }
    },
  },
  {
    type: 'restart', dur: 0.25,
    build(v) { // quick ascending sweep
      v.tone({ wave: 'sine', f: 440, f2: 1000, at: 0, dur: 0.22, peak: 0.12, attack: 0.01 });
      v.tone({ wave: 'triangle', f: 660, f2: 1500, at: 0, dur: 0.22, peak: 0.04, attack: 0.01 });
    },
  },
  {
    type: 'pause', dur: 0.04,
    build(v) { // tiny click, lower
      v.noise({ type: 'bandpass', f: 1800, q: 2, at: 0, dur: 0.02, peak: 0.2, attack: 0.001 });
      v.tone({ wave: 'sine', f: 900, at: 0, dur: 0.02, peak: 0.04, attack: 0.001 });
    },
  },
  {
    type: 'resume', dur: 0.04,
    build(v) { // tiny click, higher
      v.noise({ type: 'bandpass', f: 2600, q: 2, at: 0, dur: 0.02, peak: 0.2, attack: 0.001 });
      v.tone({ wave: 'sine', f: 1300, at: 0, dur: 0.025, peak: 0.04, attack: 0.001 });
    },
  },
];
const CUES = new Map(CUE_LIST.map((c) => [c.type, c]));

function getAudioContextCtor() {
  const g = typeof window !== 'undefined' ? window : globalThis;
  return g.AudioContext || g.webkitAudioContext || null;
}

function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function num(x, fallback) {
  return typeof x === 'number' && Number.isFinite(x) ? x : fallback;
}

function makeNoop() {
  let muted = false;
  return {
    unlock: () => Promise.resolve(false),
    play: () => {},
    setMuted: (b) => { muted = !!b; },
    isMuted: () => muted,
    ambient: () => {},
    stats: () => ({
      state: 'unavailable', time: 0, muted, ambient: false, wantAmbient: false, masterGain: 0,
      admitted: 0, dropped: 0, liveVoices: 0, errors: 0,
    }),
  };
}

export function createAudio(opts = {}) {
  try {
    return build(opts || {});
  } catch (_) {
    return makeNoop();
  }
}

function build(opts) {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return makeNoop();
  const ctx = new Ctor();

  const volume = clamp(num(opts.volume, DEFAULT_VOLUME), 0, MAX_MASTER);
  const maxVoices = Math.max(1, Math.floor(num(opts.maxVoicesPerType, MAX_VOICES_PER_TYPE)));

  const comp = ctx.createDynamicsCompressor();
  const master = ctx.createGain();
  let muted = !!opts.muted;
  master.gain.value = muted ? 0 : volume;
  master.connect(comp);
  comp.connect(ctx.destination);

  let wantAmbient = false;
  let amb = null;
  let noiseBuf = null;
  const liveByType = new Map(); // type -> number of voices admitted and not yet released
  const counters = { admitted: 0, dropped: 0, liveVoices: 0, errors: 0 };

  function getNoiseBuffer() {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * NOISE_SECONDS), ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  // One sound = one voice: its own bus, nodes tracked for disconnect when all sources end.
  // onRelease runs exactly once, when the voice's nodes are disconnected.
  function makeVoice(t0, dur, onRelease) {
    const bus = ctx.createGain();
    bus.gain.value = 1;
    bus.connect(master);
    const nodes = [bus];
    let live = 0;
    let released = false;
    counters.liveVoices++;

    const release = () => {
      if (released) return;
      released = true;
      counters.liveVoices--;
      for (const n of nodes) { try { n.disconnect(); } catch (_) { /* already gone */ } }
      nodes.length = 0;
      onRelease();
    };
    const retain = (src) => {
      live++;
      src.onended = () => { live--; if (live <= 0) release(); };
    };
    // Safety net: release even if onended never fires (e.g. context stalled or suspended).
    setTimeout(release, (dur + 0.5) * 1000 + 200);

    const envelope = (g, at, d, peak, attack) => {
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(peak, at + Math.min(attack, d * 0.5));
      g.gain.linearRampToValueAtTime(0, at + d);
    };
    const makeFilter = (o, at) => {
      const f = ctx.createBiquadFilter();
      f.type = o.type;
      f.Q.value = num(o.q, 0.7);
      f.frequency.setValueAtTime(o.f, at);
      nodes.push(f);
      return f;
    };

    return {
      release,
      tone(o) {
        const at = t0 + (o.at || 0);
        const osc = ctx.createOscillator();
        osc.type = o.wave || 'sine';
        osc.frequency.setValueAtTime(o.f, at);
        if (o.f2 && o.f2 !== o.f) osc.frequency.exponentialRampToValueAtTime(o.f2, at + o.dur);
        if (o.detune) osc.detune.value = o.detune;
        const g = ctx.createGain();
        envelope(g, at, o.dur, o.peak, num(o.attack, 0.005));
        nodes.push(osc, g);
        let head = osc;
        if (o.lp) {
          const flt = makeFilter({ type: 'lowpass', f: o.lp, q: o.lpQ }, at);
          osc.connect(flt);
          head = flt;
        }
        head.connect(g);
        g.connect(bus);
        osc.start(at);
        osc.stop(at + o.dur + VOICE_TAIL_S);
        retain(osc);
      },
      noise(o) {
        const at = t0 + (o.at || 0);
        const src = ctx.createBufferSource();
        src.buffer = getNoiseBuffer();
        const flt = makeFilter({ type: o.type || 'lowpass', f: o.f, q: o.q }, at);
        if (o.f2) flt.frequency.exponentialRampToValueAtTime(o.f2, at + o.dur);
        const g = ctx.createGain();
        envelope(g, at, o.dur, o.peak, num(o.attack, 0.003));
        nodes.push(src, g);
        src.connect(flt);
        flt.connect(g);
        g.connect(bus);
        src.start(at, Math.random() * 0.5);
        src.stop(at + o.dur + VOICE_TAIL_S);
        retain(src);
      },
    };
  }

  // Rate limit: at most maxVoices sounds of the same type alive at once. Counted per
  // live voice and released from the voice itself, so it does not depend on the audio clock.
  function admit(type) {
    const n = liveByType.get(type) || 0;
    if (n >= maxVoices) {
      counters.dropped++;
      return false;
    }
    liveByType.set(type, n + 1);
    counters.admitted++;
    return true;
  }

  function play(type, _ev) {
    try {
      if (muted || ctx.state !== 'running') return;
      const cue = CUES.get(type);
      if (!cue) return;
      if (!admit(type)) return;
      const t0 = ctx.currentTime + 0.02;
      const voice = makeVoice(t0, cue.dur, () => liveByType.set(type, liveByType.get(type) - 1));
      try {
        cue.build(voice);
      } catch (e) {
        voice.release();
        throw e;
      }
    } catch (_) {
      counters.errors++;
    }
  }

  function stopAmbient() {
    if (!amb) return;
    const a = amb;
    amb = null;
    try {
      const t = ctx.currentTime;
      a.out.gain.cancelScheduledValues(t);
      a.out.gain.setValueAtTime(a.out.gain.value, t);
      a.out.gain.linearRampToValueAtTime(0, t + 0.3);
      for (const s of a.sources) s.stop(t + 0.35);
    } catch (_) {
      counters.errors++;
    }
    setTimeout(() => {
      for (const n of a.nodes) { try { n.disconnect(); } catch (_) { /* gone */ } }
    }, 500);
  }

  function startAmbient() {
    if (amb || ctx.state !== 'running') return;
    const t = ctx.currentTime;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(AMBIENT_LEVEL, t + AMBIENT_FADE_S);
    out.connect(master);

    // Wind: looped band-passed noise whose level breathes slowly.
    const wind = ctx.createBufferSource();
    wind.buffer = getNoiseBuffer();
    wind.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.5;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.5;
    const breathe = ctx.createOscillator();
    breathe.frequency.value = 0.07;
    const breatheDepth = ctx.createGain();
    breatheDepth.gain.value = 0.3;
    breathe.connect(breatheDepth);
    breatheDepth.connect(windGain.gain);
    wind.connect(bp);
    bp.connect(windGain);
    windGain.connect(out);

    // Drone: low sine + soft triangle fifth through a lowpass, with slow pitch drift.
    const d1 = ctx.createOscillator();
    d1.type = 'sine';
    d1.frequency.value = 55;
    const d2 = ctx.createOscillator();
    d2.type = 'triangle';
    d2.frequency.value = 82.5;
    const drift = ctx.createOscillator();
    drift.frequency.value = 0.05;
    const driftDepth = ctx.createGain();
    driftDepth.gain.value = 1.5;
    drift.connect(driftDepth);
    driftDepth.connect(d1.frequency);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    lp.Q.value = 0.5;
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.35;
    d1.connect(lp);
    d2.connect(lp);
    lp.connect(droneGain);
    droneGain.connect(out);

    const sources = [wind, breathe, d1, d2, drift];
    for (const s of sources) s.start(t);
    amb = {
      out,
      sources,
      nodes: [out, wind, bp, windGain, breathe, breatheDepth, d1, d2, drift, driftDepth, lp, droneGain],
    };
  }

  function refreshAmbient() {
    if (wantAmbient && !muted && ctx.state === 'running') startAmbient();
    else stopAmbient();
  }

  function unlock() {
    try {
      if (ctx.state === 'closed') return Promise.resolve(false);
      const p = ctx.state === 'running' ? Promise.resolve() : ctx.resume();
      return Promise.resolve(p).then(
        () => { refreshAmbient(); return ctx.state === 'running'; },
        () => { counters.errors++; return false; },
      );
    } catch (_) {
      counters.errors++;
      return Promise.resolve(false);
    }
  }

  function setMuted(b) {
    try {
      muted = !!b;
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(muted ? 0 : volume, t, MUTE_RAMP_S);
      refreshAmbient();
    } catch (_) {
      counters.errors++;
    }
  }

  function ambient(on) {
    try {
      wantAmbient = !!on;
      refreshAmbient();
    } catch (_) {
      counters.errors++;
    }
  }

  function stats() {
    return {
      state: ctx.state,
      time: ctx.currentTime,
      muted,
      ambient: !!amb,
      wantAmbient,
      masterGain: master.gain.value,
      admitted: counters.admitted,
      dropped: counters.dropped,
      liveVoices: counters.liveVoices,
      errors: counters.errors,
    };
  }

  return {
    unlock,
    play,
    setMuted,
    isMuted: () => muted,
    ambient,
    stats,
  };
}
