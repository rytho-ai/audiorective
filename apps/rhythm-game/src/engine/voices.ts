// Synthesized voices as core SoundFactories: a factory returns unconnected, unstarted nodes and the
// Sampler starts, gates and frees them. Every envelope is scheduled from hit.when (context time).
import type { SoundFactory } from "@audiorective/core";

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = new AudioBuffer({ length: ctx.sampleRate * 2, sampleRate: ctx.sampleRate });
    const d = b.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0; // fixed seed: the same render every time
      d[i] = (s / 2 ** 31 - 1) * 0.9;
    }
    noiseCache.set(ctx, b);
  }
  return b;
}
const hz = (pitch: number) => 440 * 2 ** ((60 + pitch - 69) / 12); // pitch = semitones from rootNote 60

/** Amplitude decays from `peak` at `when` to ~silence at `when + len`. */
function decay(ctx: BaseAudioContext, when: number, len: number, peak = 1) {
  const g = new GainNode(ctx, { gain: peak });
  g.gain.setValueAtTime(peak, when);
  g.gain.exponentialRampToValueAtTime(0.0005, when + len);
  return g;
}

export const kick: SoundFactory = (ctx, hit) => {
  const osc = new OscillatorNode(ctx, { frequency: 160 });
  osc.frequency.setValueAtTime(160, hit.when);
  osc.frequency.exponentialRampToValueAtTime(48, hit.when + 0.1);
  const g = decay(ctx, hit.when, 0.32, 0.9);
  osc.connect(g);
  return { output: g, sources: [osc], duration: 0.34 };
};

export const snare: SoundFactory = (ctx, hit) => {
  const n = new AudioBufferSourceNode(ctx, { buffer: noise(ctx) });
  const hp = new BiquadFilterNode(ctx, { type: "highpass", frequency: 1200 });
  const ng = decay(ctx, hit.when, 0.17, 0.7);
  n.connect(hp).connect(ng);
  const t = new OscillatorNode(ctx, { type: "triangle", frequency: 190 });
  const tg = decay(ctx, hit.when, 0.1, 0.6);
  t.connect(tg);
  const out = new GainNode(ctx);
  ng.connect(out);
  tg.connect(out);
  return { output: out, sources: [n, t], duration: 0.2 };
};

export const hat: SoundFactory = (ctx, hit) => {
  const n = new AudioBufferSourceNode(ctx, { buffer: noise(ctx) });
  const hp = new BiquadFilterNode(ctx, { type: "highpass", frequency: 7500 });
  const g = decay(ctx, hit.when, 0.05, 0.35);
  n.connect(hp).connect(g);
  return { output: g, sources: [n], duration: 0.06 };
};

export const crash: SoundFactory = (ctx, hit) => {
  const n = new AudioBufferSourceNode(ctx, { buffer: noise(ctx) });
  const hp = new BiquadFilterNode(ctx, { type: "highpass", frequency: 5000 });
  const g = decay(ctx, hit.when, 1.3, 0.4);
  n.connect(hp).connect(g);
  return { output: g, sources: [n], duration: 1.35 };
};

export const clap: SoundFactory = (ctx, hit) => {
  const n = new AudioBufferSourceNode(ctx, { buffer: noise(ctx) });
  const bp = new BiquadFilterNode(ctx, { type: "bandpass", frequency: 1600, Q: 0.8 });
  const g = decay(ctx, hit.when, 0.22, 0.9);
  n.connect(bp).connect(g);
  return { output: g, sources: [n], duration: 0.24 };
};

/** Held voices (noteOn): the Sampler releases them on noteOff. */
export const bass: SoundFactory = (ctx, hit) => {
  const f = hz(hit.pitch);
  const saw = new OscillatorNode(ctx, { type: "sawtooth", frequency: f });
  const sub = new OscillatorNode(ctx, { type: "sine", frequency: f / 2 });
  const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 650, Q: 1 });
  const g = new GainNode(ctx, { gain: 0 });
  g.gain.setValueAtTime(0, hit.when);
  g.gain.linearRampToValueAtTime(0.5, hit.when + 0.003);
  saw.connect(lp).connect(g);
  const sg = new GainNode(ctx, { gain: 0.6 });
  sub.connect(sg).connect(g);
  return { output: g, sources: [saw, sub] };
};

export const lead: SoundFactory = (ctx, hit) => {
  const f = hz(hit.pitch);
  const a = new OscillatorNode(ctx, { type: "square", frequency: f });
  const b = new OscillatorNode(ctx, { type: "triangle", frequency: f, detune: 7 });
  const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 2600 });
  const g = new GainNode(ctx, { gain: 0 });
  g.gain.setValueAtTime(0, hit.when);
  g.gain.linearRampToValueAtTime(0.28, hit.when + 0.004);
  a.connect(lp);
  const bg = new GainNode(ctx, { gain: 0.8 });
  b.connect(bg).connect(lp);
  lp.connect(g);
  return { output: g, sources: [a, b] };
};

/** The calibration click: a short 1.6 kHz blip (accent 2.4 kHz via pitch +7). */
export const click: SoundFactory = (ctx, hit) => {
  const osc = new OscillatorNode(ctx, { type: "square", frequency: hit.pitch > 0 ? 2400 : 1600 });
  const g = decay(ctx, hit.when, 0.03, 0.5);
  osc.connect(g);
  return { output: g, sources: [osc], duration: 0.035 };
};
