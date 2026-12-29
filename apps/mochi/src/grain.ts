// The grain cloud of one voice, as a dsp() kernel: it scatters short pieces of a sound, each with its own start, pitch and side.
import { vibraphone } from "./vibraphone";
import { defineModule, dsp, jack, param } from "@audiorective/core";

declare const SLOTS: number, SRC: number, LEN: number;
declare function step(x: number): number;
declare function unit(x: number): number;
declare function snack(k: number, t: number, i: number): number;

declare function bar(i: number): number;
const PRELUDE = `
const BAR = new Int32Array([${vibraphone}]);
function bar(i) { const j = Math.floor(i); return j < 71999 ? (BAR[j] + (BAR[j+1]-BAR[j])*(i-j))/32767 : 0; }
const SLOTS = 16, SRC = 32000, LEN = 65536, F0 = 261.6255653005986, TAU = 6.283185307179586;
function step(x) { let y = x; y ^= y << 13; y ^= y >>> 17; y ^= y << 5; return y | 0; }
function unit(x) { return (x >>> 0) / 4294967296; }
function peak(f, c, w) { const d = (f - c) / w; return Math.exp(-d * d); }
function choir(t) {
  const a = 0.5 - 0.5 * Math.cos((TAU * t) / 2.048), b = 0.5 - 0.5 * Math.cos((TAU * t) / 1.024);
  const f1 = 800 - 450 * a, f2 = 1200 + 900 * a - 300 * b, ph = TAU * F0 * (t + 0.00022 * Math.sin(TAU * 4.8828125 * t));
  let y = 0;
  for (let k = 1; k < 26; k++) { const f = k * F0; y += ((peak(f, f1, 180) + 0.7 * peak(f, f2, 260) + 0.35 * peak(f, 2900, 500) + 0.03) / Math.sqrt(k)) * Math.sin(k * ph + k * k * 0.7); }
  return 0.45 * y;
}
function bells(t) {
  let y = 0;
  for (let n = 0; n < 4; n++) {
    let u = t - n * 0.512; if (u < 0) u += 2.048;
    const m = n === 1 ? 1.5 : n === 3 ? 2 : 1;
    const s = Math.min(1, u * 400);
    y += s * (Math.exp(-3 * u) * Math.sin(TAU * F0 * m * u) + 0.6 * Math.exp(-5 * u) * Math.sin(TAU * F0 * m * 2.756 * u) + 0.4 * Math.exp(-9 * u) * Math.sin(TAU * F0 * m * 5.404 * u) + 0.2 * Math.exp(-16 * u) * Math.sin(TAU * F0 * m * 8.933 * u));
  }
  return 0.5 * y;
}
function strings(t) {
  const open = 0.5 - 0.5 * Math.cos((TAU * t) / 2.048);
  let y = 0;
  for (let k = 1; k < 30; k++) { const g = Math.exp(-k * (0.28 - 0.2 * open)); const p = TAU * k * t; y += g * (Math.sin(p * F0) + 0.8 * Math.sin(p * (F0 + 0.9765625) + k) + 0.8 * Math.sin(p * (F0 - 1.46484375) + 2 * k)); }
  return 0.13 * y;
}
function bubbles(t) {
  let y = 0;
  for (let n = 0; n < 14; n++) {
    let u = t - (n * 0.146 + 0.05 * Math.sin(n * 7.3)); if (u < 0) u += 2.048;
    const d = n % 5, m = d === 0 ? 1 : d === 1 ? 1.5 : d === 2 ? 2 : d === 3 ? 2.5 : 3;
    y += Math.min(1, u * 300) * Math.exp(-14 * u) * Math.sin(TAU * F0 * m * (u + 1.6 * u * u));
  }
  return 0.8 * y;
}
function snack(k, t, i) {
  const y = k < 1 ? choir(t) : k < 2 ? bells(t) : k < 3 ? strings(t) : bubbles(t);
  const e = Math.min(1, Math.min(i, LEN - 1 - i) / 160);
  return y * e;
}
`;

/** Your own sound: mono, 48 kHz, at most this many samples (21.8 s). */
export const OWN_MAX = 1048576;
export const GrainCloud = defineModule({
  type: "grain-cloud",
  title: "Grains",
  params: {
    sound: param.choice({ label: "Snack", default: "mallets", choices: ["choir", "bells", "strings", "bubbles", "yours", "mallets"] }),
    /** Samples of `own` in use; set together with the table. */
    ownLength: param.number({ label: "Own length", default: 0, min: 0, max: 1048576 }),
    position: param.number({ label: "Position", default: 0.05 / 1.5, min: 0, max: 1 }),
    spray: param.number({ label: "Spray", default: 0.017 / 1.5, min: 0, max: 1 }),
    size: param.number({ label: "Grain size", default: 0.235, min: 0.02, max: 0.5, unit: "s", scale: "log" }),
    density: param.number({ label: "Density", default: 17, min: 2, max: 80, scale: "log" }),
    tune: param.number({ label: "Tune", default: 0, min: -12, max: 12, unit: "st" }),
    sparkle: param.number({ label: "Sparkle", default: 0, min: 0, max: 1 }),
    spread: param.number({ label: "Spread", default: 0.26, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ kind: "gate", voices: true }),
    amp: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: PRELUDE,
    tables: { sounds: { length: 262144, init: (i) => snack(Math.floor(i / LEN), (i % LEN) / SRC, i % LEN) }, own: { length: 1048576 } },
    state: () => ({
      seed: 0,
      strike: 0,
      elapsed: 0,
      next: 0,
      high: false,
      slot: 0,
      seq: 0,
      own: new Float64Array(16),
      base: new Float64Array(16),
      span: new Float64Array(16),
      pos: new Float64Array(16),
      rate: new Float64Array(16),
      age: new Float64Array(16),
      len: new Float64Array(16),
      gl: new Float64Array(16),
      gr: new Float64Array(16),
    }),
    sample({ inputs, outputs, params, state: s, tables, sampleRate: fs, voice, report }) {
      if (s.seed === 0) s.seed = voice * 7919 + 12345;
      if (inputs.gate > 0.1 && !s.high) {
        s.high = true;
        s.strike = 0;
        s.elapsed = 0;
        s.next = 0;
      } else if (inputs.gate < 0.05) s.high = false;
      const amp = inputs.amp;
      const mallet = params.sound > 4.5;
      if (amp > 0) {
        s.next -= params.density / fs;
        if (s.next <= 0) {
          s.seed = step(s.seed);
          s.next += 0.5 + unit(s.seed);
          const k = (s.slot + 1) & 15;
          // a full cloud skips a grain instead of cutting one off
          const own = params.sound > 3.5;
          const span = mallet ? 72000 : own ? Math.floor(params.ownLength) : LEN;
          if (s.age[k] >= s.len[k] && span > 1) {
            s.slot = k;
            s.seed = step(s.seed);
            const at = params.position + params.spray * (unit(s.seed) - 0.5);
            const p = at - Math.floor(at);
            s.seed = step(s.seed);
            const oct = unit(s.seed) < params.sparkle * 0.6 ? 1 : 0;
            s.seed = step(s.seed);
            const pan = 0.785398 * (1 + params.spread * (2 * unit(s.seed) - 1));
            s.seed = step(s.seed);
            s.own[k] = mallet ? 2 : own ? 1 : 0;
            s.base[k] = own ? 0 : params.sound * LEN;
            s.span[k] = span;
            s.pos[k] = p * span;
            s.age[k] = 0;
            s.len[k] = Math.floor(params.size * fs * (0.8 + 0.4 * unit(s.seed)));
            s.rate[k] = ((own ? 48000 : SRC) / fs) * Math.pow(2, inputs.pitch + params.tune / 12 + oct);
            s.gl[k] = Math.cos(pan);
            s.gr[k] = Math.sin(pan);
            s.seq = (s.seq + 1) % 1000;
            report({ ["g" + (voice * 16 + k)]: s.seq * 4 + oct * 2 + p });
          }
        }
      }
      let l = 0;
      let r = 0;
      for (let k = 0; k < SLOTS; k++) {
        if (s.age[k] < s.len[k]) {
          const u = (2 * s.age[k]) / s.len[k] - 1;
          let w = 1 - u * u;
          w *= w;
          const i = Math.floor(s.pos[k]);
          const i1 = s.base[k] + i;
          const i2 = s.base[k] + (i + 1 >= s.span[k] ? 0 : i + 1);
          const a = s.own[k] === 2 ? bar(i1) : s.own[k] > 0 ? tables.own.at(i1) : tables.sounds.at(i1);
          const b = s.own[k] === 2 ? bar(i2) : s.own[k] > 0 ? tables.own.at(i2) : tables.sounds.at(i2);
          const x = w * (a + (b - a) * (s.pos[k] - i));
          l += x * s.gl[k];
          r += x * s.gr[k];
          s.pos[k] += s.rate[k];
          if (s.pos[k] >= s.span[k]) s.pos[k] %= s.span[k];
          s.age[k] += 1;
        }
      }
      const g = (0.6 * amp * inputs.velocity) / Math.sqrt(Math.max(1, params.density * params.size * 0.5));
      if (mallet && amp > 0) {
        // Window Seat: keep the mallet strike, then let the lower bar and the cloud bloom.
        const t = s.elapsed;
        const depth = inputs.pitch >= 5 / 12 ? 0.165 : 0.112;
        const body = depth * bar(s.strike * 0.5) * (1 - Math.exp(-30 * t)) * Math.exp(-0.7 * t);
        const hit = (0.48 * bar(s.strike) + body) * inputs.velocity * amp;
        const decay = Math.exp(-1.57 * t);
        outputs.left = decay * (hit + 0.52 * l * g);
        outputs.right = decay * (hit + 0.52 * r * g);
        s.strike += (48000 / fs) * Math.pow(2, inputs.pitch + params.tune / 12);
        s.elapsed += 1 / fs;
      } else {
        outputs.left = l * g;
        outputs.right = r * g;
      }
    },
  }),
});

/** The loudness along each built-in sound, `n` steps from 0 to 1, for the picture. */
export function snackPeaks(n = 180): number[][] {
  const at = new Function(`${PRELUDE}; return snack;`)() as (k: number, t: number, i: number) => number;
  const LEN = 65536;
  const bars = new Function(`${PRELUDE}; return bar;`)() as (i: number) => number;
  return [0, 1, 2, 3, 4, 5].map((k) => {
    if (k === 4) return [];
    const p = Array.from({ length: n }, (_, i) => {
      let m = 0;
      for (let j = Math.floor((i * LEN) / n); j < ((i + 1) * LEN) / n; j += 3)
        m = Math.max(m, Math.abs(k === 5 ? bars((j * 72000) / LEN) : at(k, j / 32000, j)));
      return m;
    });
    const top = Math.max(...p);
    return p.map((x) => x / top);
  });
}
