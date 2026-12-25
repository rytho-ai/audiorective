// Sound sources and an LFO as dsp() modules, so that they can be part of a plugin.
import { defineModule, dsp, jack, param } from "@audiorective/core";

declare const OS: number, TAPS: number;
declare function polyBlep(t: number, dt: number): number;
declare function makeFir(h: Float64Array, fs: number): void;
declare function push(b: Float64Array, w: number, x: number): void;
declare function fir(h: Float64Array, b: Float64Array, w: number): number;

/** A band-limited oscillator, one per voice. Cable `keys.pitch` and `keys.bend` to `pitch`; several of them with different `fine` make a wide sound. */
export const VcoModule = defineModule({
  type: "vco-module",
  title: "Oscillator",
  description: "Band-limited sine, triangle, saw or pulse.",
  params: {
    /** The wave. */
    wave: param.choice({ label: "Wave", default: "saw", choices: ["sine", "triangle", "saw", "pulse"] }),
    /** Semitones up or down. */
    coarse: param.number({ label: "Coarse", default: 0, min: -36, max: 36, step: 1, unit: "st" }),
    /** Cents up or down. */
    fine: param.number({ label: "Fine", default: 0, min: -100, max: 100, unit: "cent" }),
    /** The pulse's width; the `width` jack adds to it. */
    pulseWidth: param.number({ label: "Pulse width", default: 0.5, min: 0.05, max: 0.95 }),
    level: param.number({ label: "Level", default: 1, min: 0, max: 1 }),
  },
  jacks: {
    /** 1 per octave, 0 is C4. */
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    width: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
const OS = 4, TAPS = 191;
function bessel(x) { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function makeFir(h, fs) {
  const fc = 22000 / (fs * OS), beta = 8; let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const m = n - (TAPS - 1) / 2, r = (2 * n) / (TAPS - 1) - 1;
    h[n] = (m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m)) * (bessel(beta * Math.sqrt(1 - r * r)) / bessel(beta));
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
}
function polyBlep(t, dt) { if (t < dt) { const a = t / dt; return a + a - a * a - 1; } if (t > 1 - dt) { const a = (t - 1) / dt; return a * a + a + a + 1; } return 0; }
function push(b, w, x) { b[w | 0] = x; b[(w + TAPS) | 0] = x; }
function fir(h, b, w) { const base = (w - 1 + TAPS) | 0; let y = 0; for (let k = 0; k < TAPS; k++) y += h[k] * b[base - k]; return y; }
`,
    state: () => ({ ready: false, h: new Float64Array(191), b: new Float64Array(382), w: 0, phase: 0, tri: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      if (!s.ready) {
        makeFir(s.h, fs);
        s.ready = true;
      }
      let f = 261.6255653005986 * Math.pow(2, inputs.pitch + params.coarse / 12 + params.fine / 1200);
      if (f > fs * 0.45) f = fs * 0.45;
      const dt = f / fs;
      let ph = s.phase;
      if (params.wave < 0.5) {
        outputs.out = params.level * Math.sin(6.283185307179586 * ph);
        ph += dt;
        s.phase = ph >= 1 ? ph - 1 : ph;
        return;
      }
      let pw = params.wave > 2.5 ? params.pulseWidth + inputs.width : 0.5;
      pw = pw < 0.05 ? 0.05 : pw > 0.95 ? 0.95 : pw;
      const d = dt / OS;
      for (let j = 0; j < OS; j++) {
        if (params.wave > 1.5 && params.wave < 2.5) push(s.b, s.w, 2 * ph - 1 - polyBlep(ph, d));
        else {
          let t = ph - pw;
          if (t < 0) t += 1;
          const sq = (ph < pw ? 1 : -1) + polyBlep(ph, d) - polyBlep(t, d);
          s.tri = s.tri * 0.999875 + 4 * d * sq;
          push(s.b, s.w, params.wave < 1.5 ? s.tri : sq);
        }
        s.w = s.w + 1 === TAPS ? 0 : s.w + 1;
        ph += d;
        if (ph >= 1) ph -= 1;
      }
      s.phase = ph;
      outputs.out = params.level * fir(s.h, s.b, s.w);
    },
  }),
});

/** A slow wave to move things with, the same for all voices: cable `out` to a jack that moves something. `depth` 1 is an octave on a pitch jack; a gentle vibrato is 0.02. */
export const LfoModule = defineModule({
  type: "lfo-module",
  title: "LFO",
  description: "A slow sine, triangle, saw, square or random steps, from -depth to depth.",
  params: {
    wave: param.choice({ label: "Wave", default: "sine", choices: ["sine", "triangle", "saw", "square", "random"] }),
    rate: param.number({ label: "Rate", default: 5, min: 0.01, max: 40, unit: "Hz", scale: "log" }),
    depth: param.number({ label: "Depth", default: 1, min: 0, max: 1 }),
  },
  jacks: {
    /** Adds to `depth`: cable `keys.mod` here for the mod wheel. */
    depth: jack.controlIn(),
    out: jack.controlOut(),
  },
  dsp: dsp({
    state: () => ({ phase: 0, seed: 7, step: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const p = s.phase;
      const w = params.wave;
      const x =
        w < 0.5
          ? Math.sin(6.283185307179586 * p)
          : w < 1.5
            ? p < 0.25
              ? 4 * p
              : p < 0.75
                ? 2 - 4 * p
                : 4 * p - 4
            : w < 2.5
              ? 2 * p - 1
              : w < 3.5
                ? p < 0.5
                  ? 1
                  : -1
                : s.step;
      outputs.out = x * (params.depth + inputs.depth);
      s.phase = p + params.rate / sampleRate;
      if (s.phase >= 1) {
        s.phase -= 1;
        s.seed = (s.seed * 16807) % 2147483647;
        s.step = (s.seed / 2147483647) * 2 - 1;
      }
    },
  }),
});

/** Noise, different on every voice. `color` goes from white (0) to a dark rumble (1). */
export const NoiseModule = defineModule({
  type: "noise-module",
  title: "Noise",
  description: "White to dark noise.",
  params: {
    color: param.number({ label: "Color", default: 0, min: 0, max: 1 }),
    level: param.number({ label: "Level", default: 1, min: 0, max: 1 }),
  },
  jacks: { out: jack.audioOut({ voices: true }) },
  dsp: dsp({
    state: () => ({ seed: 0, low: 0 }),
    sample({ outputs, params, state: s, voice }) {
      if (s.seed === 0) s.seed = 12345 + voice * 7919;
      s.seed = (s.seed * 16807) % 2147483647;
      const x = (s.seed / 2147483647) * 2 - 1;
      s.low += (x - s.low) * 0.03;
      outputs.out = params.level * (x + (s.low * 8 - x) * params.color);
    },
  }),
});
