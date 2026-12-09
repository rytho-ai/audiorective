// Pure, deterministic DSP helpers (no Web Audio): plucked strings, the riff, cabinet impulse responses, amp curves.
// Everything here is a function of its arguments, so a live context and an offline render get the same samples.

/** Small seeded PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const NOTE_HZ = {
  E2: 82.41,
  G2: 98.0,
  A2: 110.0,
  B2: 123.47,
  D3: 146.83,
  G3: 196.0,
  B3: 246.94,
  E4: 329.63,
} as const;
export type NoteName = keyof typeof NOTE_HZ;

export interface PluckOptions {
  /** Seconds for the string to fall 60 dB. */
  t60: number;
  /** Seconds of rendered audio. */
  seconds: number;
  seed: number;
  /** Peak level of the result. */
  peak: number;
}

/** Karplus-Strong plucked string with a tuned all-pass, a pick-position comb and a short release fade. */
export function pluck(freq: number, sampleRate: number, opts: PluckOptions): Float32Array {
  const n = Math.max(1, Math.round(opts.seconds * sampleRate));
  const out = new Float32Array(n);
  const period = sampleRate / freq;
  // total loop delay = L (delay line) + 0.5 (two-point average) + d (all-pass)
  const L = Math.floor(period - 1.0);
  const d = period - 0.5 - L; // 0.5 .. 1.5
  const C = (1 - d) / (1 + d);
  const rho = Math.pow(0.001, period / (opts.t60 * sampleRate)); // per-round-trip feedback
  const rnd = prng(opts.seed);
  const buf = new Float32Array(L);
  // excitation: soft noise burst with a pick-position notch
  const noise = new Float32Array(L);
  let lp = 0;
  for (let i = 0; i < L; i++) {
    lp += 0.55 * (rnd() * 2 - 1 - lp);
    noise[i] = lp;
  }
  const pick = Math.max(1, Math.round(L * 0.18));
  let mean = 0;
  for (let i = 0; i < L; i++) {
    buf[i] = noise[i]! - noise[(i + L - pick) % L]! * 0.8;
    mean += buf[i]!;
  }
  mean /= L;
  for (let i = 0; i < L; i++) buf[i] = buf[i]! - mean;
  let r = 0;
  let prev = 0;
  let apx = 0;
  let apy = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[r]!;
    out[i] = x;
    const y = 0.5 * (x + prev);
    prev = x;
    const a = C * (y - apy) + apx;
    apx = y;
    apy = a;
    buf[r] = a * rho;
    r = r + 1 === L ? 0 : r + 1;
  }
  // release fade over the last 0.15 s, then scale to peak
  const fade = Math.min(n, Math.round(0.15 * sampleRate));
  for (let i = 0; i < fade; i++) out[n - 1 - i] = out[n - 1 - i]! * 0.5 * (1 - Math.cos((Math.PI * i) / fade));
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(out[i]!));
  const g = max > 0 ? opts.peak / max : 1;
  for (let i = 0; i < n; i++) out[i] = out[i]! * g;
  return out;
}

/** The notes played by the pluck button, in order. */
export const PLUCK_NOTES: readonly NoteName[] = ["E2", "A2", "D3", "G3", "B3", "E4"];

export function pluckNote(note: NoteName, sampleRate: number): Float32Array {
  return pluck(NOTE_HZ[note], sampleRate, { t60: 3.2, seconds: 3.5, seed: 1000 + PLUCK_NOTES.indexOf(note), peak: 0.5 });
}

export const RIFF_BPM = 110;
export const RIFF_STEPS = 16; // eighth notes, two bars

/** [note, muted] per eighth: a palm-muted E chug with a few open accents. */
const RIFF: readonly (readonly [NoteName, boolean])[] = [
  ["E2", true],
  ["E2", true],
  ["E2", false],
  ["G2", true],
  ["E2", true],
  ["E2", true],
  ["A2", false],
  ["E2", true],
  ["E2", true],
  ["E2", true],
  ["B2", false],
  ["A2", true],
  ["G2", false],
  ["E2", true],
  ["D3", false],
  ["E2", true],
];

/** One loop of the riff as a seamless buffer: notes that ring past the end wrap onto the start. */
export function riffLoop(sampleRate: number): Float32Array {
  const step = 60 / RIFF_BPM / 2;
  const length = Math.round(RIFF_STEPS * step * sampleRate);
  const out = new Float32Array(length);
  RIFF.forEach(([note, muted], i) => {
    const start = Math.round(i * step * sampleRate);
    const voice = pluck(NOTE_HZ[note], sampleRate, {
      t60: muted ? 0.35 : 1.6,
      seconds: muted ? 0.6 : 2.4,
      seed: 5000 + i,
      peak: muted ? 0.42 : 0.5,
    });
    for (let k = 0; k < voice.length; k++) {
      const at = (start + k) % length;
      out[at] = out[at]! + voice[k]!;
    }
  });
  return out;
}

// ---- cabinet impulse responses -------------------------------------------------------------------------------

type Biquad = (x: number) => number;

function biquad(type: "lp" | "hp" | "peak" | "lowshelf", fs: number, f0: number, q: number, gainDb = 0): Biquad {
  const w0 = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b0 = 1,
    b1 = 0,
    b2 = 0,
    a0 = 1,
    a1 = 0,
    a2 = 0;
  if (type === "lp") {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === "hp") {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === "peak") {
    b0 = 1 + alpha * A;
    b1 = -2 * cos;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cos;
    a2 = 1 - alpha / A;
  } else {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cos + s);
    b1 = 2 * A * (A - 1 - (A + 1) * cos);
    b2 = A * (A + 1 - (A - 1) * cos - s);
    a0 = A + 1 + (A - 1) * cos + s;
    a1 = -2 * (A - 1 + (A + 1) * cos);
    a2 = A + 1 + (A - 1) * cos - s;
  }
  b0 /= a0;
  b1 /= a0;
  b2 /= a0;
  a1 /= a0;
  a2 /= a0;
  let z1 = 0,
    z2 = 0;
  return (x) => {
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return y;
  };
}

export type CabKind = "center" | "edge";

/**
 * Two computed cabinet impulse responses. `center` is a mic on the cone: tight low end, a presence peak, 5.5 kHz roll-off.
 * `edge` is a mic at the grille edge: boomier, darker, 2.2 kHz roll-off. Both start at sample 0 (no propagation delay, so
 * convolution adds no processing latency) and have the same energy (-8 dB re unit) so blending them keeps the level.
 */
export function cabIr(kind: CabKind, sampleRate: number): Float32Array {
  const n = Math.round(0.045 * sampleRate);
  const h = new Float32Array(n);
  const stages: Biquad[] =
    kind === "center"
      ? [
          biquad("hp", sampleRate, 85, 0.707),
          biquad("peak", sampleRate, 115, 2.2, 4),
          biquad("peak", sampleRate, 3300, 1.3, 5),
          biquad("peak", sampleRate, 1900, 2.0, -2.5),
          biquad("lp", sampleRate, 5500, 0.707),
          biquad("lp", sampleRate, 5500, 0.707),
        ]
      : [
          biquad("hp", sampleRate, 70, 0.707),
          biquad("lowshelf", sampleRate, 220, 0.8, 5),
          biquad("peak", sampleRate, 2800, 1.0, -4),
          biquad("lp", sampleRate, 2200, 0.707),
          biquad("lp", sampleRate, 2200, 0.707),
        ];
  const rnd = prng(kind === "center" ? 77 : 99);
  let tailLp = 0;
  for (let i = 0; i < n; i++) {
    let x = i === 0 ? 1 : 0;
    // a short decaying noise tail stands in for the box and early reflections
    tailLp += 0.3 * (rnd() * 2 - 1 - tailLp);
    x += tailLp * 0.05 * Math.exp(-i / (0.008 * sampleRate)) * (i > 8 ? 1 : 0);
    for (const s of stages) x = s(x);
    h[i] = x;
  }
  // fade the last 5 ms so the IR ends at zero
  const fade = Math.round(0.005 * sampleRate);
  for (let i = 0; i < fade; i++) h[n - 1 - i] = h[n - 1 - i]! * (i / fade);
  let e = 0;
  for (let i = 0; i < n; i++) e += h[i]! * h[i]!;
  const g = 0.4 / Math.sqrt(e); // unit energy, trimmed 8 dB so the rig does not clip the output at default settings
  for (let i = 0; i < n; i++) h[i] = h[i]! * g;
  return h;
}

// ---- amp curves ----------------------------------------------------------------------------------------------

/** Stage domain: a curve input of 1 stands for this many "volts" of stage input. */
export const STAGE_DOMAIN = 12;

/**
 * A soft stage: `tanh(12 * x + bias)` with the bias removed at zero. The input is `stage input / 12`, so the curve is
 * already flat at both ends, and a signal that overshoots the table does not meet a kink.
 */
export function stageCurve(bias: number, size = 16385): Float32Array<ArrayBuffer> {
  const c = new Float32Array(size);
  const off = Math.tanh(bias);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    c[i] = Math.tanh(STAGE_DOMAIN * x + bias) - off;
  }
  return c;
}

export const dbToLin = (db: number) => Math.pow(10, db / 20);
export const linToDb = (lin: number) => (lin > 0 ? 20 * Math.log10(lin) : -Infinity);
