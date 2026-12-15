// Page-synthesized PCM for the demo song. No files, deterministic (seeded noise).

export type Pcm = Float32Array;

/** mulberry32: tiny seeded PRNG so every build produces identical samples. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;
export const midiHz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

/** One-pole low-pass in place. */
function lowpass(x: Pcm, cutoff: number, sr: number): void {
  const a = 1 - Math.exp((-TAU * cutoff) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y += a * (x[i]! - y);
    x[i] = y;
  }
}

/** One-pole high-pass in place. */
function highpass(x: Pcm, cutoff: number, sr: number): void {
  const a = 1 - Math.exp((-TAU * cutoff) / sr);
  let lp = 0;
  for (let i = 0; i < x.length; i++) {
    lp += a * (x[i]! - lp);
    x[i] = x[i]! - lp;
  }
}

class Biquad {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  constructor(private sr: number) {}
  bandpass(freq: number, q: number): void {
    const w = (TAU * freq) / this.sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function normalize(x: Pcm, peak = 0.9): Pcm {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]!));
  if (m > 0) {
    const g = peak / m;
    for (let i = 0; i < x.length; i++) x[i] = x[i]! * g;
  }
  return x;
}

// ---------------------------------------------------------------- drum hits

export function kick(sr: number): Pcm {
  const n = Math.floor(sr * 0.45);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 48 + 110 * Math.exp(-t * 28);
    phase += (TAU * f) / sr;
    const env = Math.exp(-t * 7);
    const click = i < 90 ? (1 - i / 90) * 0.5 : 0;
    out[i] = Math.sin(phase) * env + click;
  }
  return normalize(out, 0.95);
}

export function snare(sr: number): Pcm {
  const r = rng(11);
  const n = Math.floor(sr * 0.26);
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = r() * 2 - 1;
  highpass(noise, 1800, sr);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    phase += (TAU * (185 - 40 * t)) / sr;
    out[i] = noise[i]! * Math.exp(-t * 20) * 0.8 + Math.sin(phase) * Math.exp(-t * 28) * 0.7;
  }
  return normalize(out, 0.9);
}

export function clap(sr: number): Pcm {
  const r = rng(23);
  const n = Math.floor(sr * 0.3);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  highpass(out, 900, sr);
  lowpass(out, 7000, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // three quick bursts then a tail
    const burst = (Math.floor(t / 0.011) < 3 ? Math.exp(-(t % 0.011) * 450) : 0) + Math.exp(-t * 16) * 0.6;
    out[i] = out[i]! * burst;
  }
  return normalize(out, 0.85);
}

export function tom(sr: number): Pcm {
  const n = Math.floor(sr * 0.4);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    phase += (TAU * (95 + 70 * Math.exp(-t * 18))) / sr;
    out[i] = Math.sin(phase) * Math.exp(-t * 9);
  }
  return normalize(out, 0.85);
}

export function hat(sr: number, open: boolean): Pcm {
  const r = rng(open ? 37 : 31);
  const len = open ? 0.38 : 0.07;
  const n = Math.floor(sr * len);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  highpass(out, 7000, sr);
  for (let i = 0; i < n; i++) out[i] = out[i]! * Math.exp((-i / sr) * (open ? 9 : 55));
  return normalize(out, 0.7);
}

export function shaker(sr: number): Pcm {
  const r = rng(41);
  const n = Math.floor(sr * 0.12);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  highpass(out, 4500, sr);
  lowpass(out, 11000, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = out[i]! * Math.min(1, t / 0.012) * Math.exp(-t * 28);
  }
  return normalize(out, 0.6);
}

export function rim(sr: number): Pcm {
  const r = rng(53);
  const n = Math.floor(sr * 0.08);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = (Math.sin(TAU * 1700 * t) * 0.6 + (r() * 2 - 1) * 0.3) * Math.exp(-t * 90);
  }
  return normalize(out, 0.8);
}

export function cowbell(sr: number): Pcm {
  const n = Math.floor(sr * 0.35);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const sq = (f: number) => (Math.sin(TAU * f * t) >= 0 ? 1 : -1);
    out[i] = (sq(562) + sq(845)) * 0.5 * Math.exp(-t * 11);
  }
  lowpass(out, 3500, sr);
  return normalize(out, 0.6);
}

// ------------------------------------------------------ pitched one-shots

/** Sampled at C2 (MIDI 36): saw + sub sine through a falling low-pass. */
export function bassNote(sr: number): Pcm {
  const n = Math.floor(sr * 1.0);
  const out = new Float32Array(n);
  const f = midiHz(36);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph = (ph + f / sr) % 1;
    const saw = ph * 2 - 1;
    const sub = Math.sin(TAU * f * t);
    out[i] = (saw * 0.55 + sub * 0.8) * Math.min(1, t / 0.004) * Math.exp(-t * 2.4);
  }
  // sweep filter: cheaper to blend two fixed low-passes by time
  const dark = Float32Array.from(out);
  lowpass(out, 1400, sr);
  lowpass(dark, 380, sr);
  for (let i = 0; i < n; i++) {
    const m = Math.exp((-i / sr) * 9);
    out[i] = out[i]! * m + dark[i]! * (1 - m);
  }
  return normalize(out, 0.9);
}

/** Electric-piano style tone, sampled at C4 (60). */
export function keysNote(sr: number): Pcm {
  const n = Math.floor(sr * 2.2);
  const out = new Float32Array(n);
  const f = midiHz(60);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const bell = Math.sin(TAU * f * 3.01 * t + 2 * Math.exp(-t * 8) * Math.sin(TAU * f * t)) * Math.exp(-t * 5) * 0.35;
    const body = Math.sin(TAU * f * t + 1.1 * Math.exp(-t * 3) * Math.sin(TAU * f * t)) * Math.exp(-t * 1.6);
    const sub = Math.sin(TAU * f * 0.5 * t) * Math.exp(-t * 2.2) * 0.25;
    out[i] = (body + bell + sub) * Math.min(1, t / 0.003);
  }
  return normalize(out, 0.85);
}

/** Slow-attack detuned saw strings, sampled at C4 (60). */
export function stringsNote(sr: number): Pcm {
  const n = Math.floor(sr * 3.2);
  const out = new Float32Array(n);
  const f = midiHz(60);
  const ph = [0, 0.31, 0.62];
  const det = [0.994, 1, 1.006];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s = 0;
    for (let v = 0; v < 3; v++) {
      ph[v] = (ph[v]! + (f * det[v]!) / sr) % 1;
      s += ph[v]! * 2 - 1;
    }
    const vib = 1 + 0.003 * Math.sin(TAU * 5.2 * t);
    out[i] = s * vib * Math.min(1, t / 0.35) * Math.min(1, (n - i) / (sr * 0.4));
  }
  lowpass(out, 2600, sr);
  return normalize(out, 0.8);
}

/** Bright plucky lead, sampled at C5 (72). */
export function leadNote(sr: number): Pcm {
  const n = Math.floor(sr * 1.4);
  const out = new Float32Array(n);
  const f = midiHz(72);
  let ph = 0;
  let ph2 = 0.4;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const vib = 1 + 0.004 * Math.sin(TAU * 5.6 * t) * Math.min(1, t / 0.3);
    ph = (ph + (f * vib) / sr) % 1;
    ph2 = (ph2 + (f * 1.004 * vib) / sr) % 1;
    const sq = ph < 0.5 ? 1 : -1;
    const saw = ph2 * 2 - 1;
    out[i] = (sq * 0.5 + saw * 0.5) * Math.min(1, t / 0.006) * (0.35 + 0.65 * Math.exp(-t * 4));
  }
  lowpass(out, 5200, sr);
  return normalize(out, 0.75);
}

// ------------------------------------------------------------ audio loops

const CHORDS: number[][] = [
  [48, 55, 60, 63, 67], // Cm
  [44, 51, 56, 60, 63], // Ab
  [51, 58, 63, 67, 70], // Eb
  [46, 53, 58, 62, 65], // Bb
];

/** Warm pad over the 4-chord loop; `barSeconds` gives each bar's length. */
export function padLoop(sr: number, barSeconds: number[], seed = 5): Pcm {
  const total = barSeconds.reduce((a, b) => a + b, 0);
  const n = Math.floor(total * sr);
  const out = new Float32Array(n);
  const r = rng(seed);
  let barStart = 0;
  barSeconds.forEach((len, bar) => {
    const chord = CHORDS[bar % 4]!;
    const start = Math.floor(barStart * sr);
    const end = Math.min(n, Math.floor((barStart + len) * sr));
    const fade = Math.floor(sr * 0.7);
    const from = Math.max(0, start - fade);
    const to = Math.min(n, end + fade);
    for (const note of chord) {
      const f = midiHz(note);
      for (const dt of [0.996, 1.004]) {
        let ph = r();
        const inc = (f * dt) / sr;
        for (let i = from; i < to; i++) {
          ph += inc;
          if (ph >= 1) ph -= 1;
          let env = 1;
          if (i < start) env = (i - from) / fade;
          else if (i > end) env = (to - i) / fade;
          const e = env * env * (3 - 2 * env);
          out[i] = out[i]! + (ph * 2 - 1) * e * 0.06;
        }
      }
    }
    barStart += len;
  });
  lowpass(out, 1500, sr);
  return normalize(out, 0.6);
}

/** Sub bass line: one sine note per bar with a short pitch drop. */
export function subLoop(sr: number, barSeconds: number[]): Pcm {
  const roots = [32.7, 51.9, 38.9, 58.3];
  const total = barSeconds.reduce((a, b) => a + b, 0);
  const out = new Float32Array(Math.floor(total * sr));
  let t0 = 0;
  barSeconds.forEach((len, bar) => {
    const f = roots[bar % 4]!;
    const start = Math.floor(t0 * sr);
    const n = Math.floor(len * sr * 0.92);
    let phase = 0;
    for (let i = 0; i < n && start + i < out.length; i++) {
      const t = i / sr;
      phase += (TAU * f * (1 + 1.2 * Math.exp(-t * 30))) / sr;
      out[start + i] = Math.sin(phase) * Math.min(1, t / 0.01) * Math.min(1, (n - i) / (sr * 0.12)) * (0.7 + 0.3 * Math.exp(-t * 1.5));
    }
    t0 += len;
  });
  return normalize(out, 0.9);
}

const VOWELS: Record<string, [number, number]> = {
  a: [700, 1220],
  o: [500, 1000],
  e: [530, 1840],
  i: [300, 2290],
  u: [320, 800],
};

export interface VocalNote {
  midi: number;
  /** seconds from phrase start */
  start: number;
  dur: number;
  vowel: keyof typeof VOWELS | string;
  /** optional second vowel to glide to */
  to?: string;
}

/** Formant-ish vocal: a pulse-saw through three band-pass resonators. */
export function vocalPhrase(sr: number, notes: VocalNote[], lengthSeconds: number, seed = 3): Pcm {
  const n = Math.floor(lengthSeconds * sr);
  const out = new Float32Array(n);
  const r = rng(seed);
  const f1 = new Biquad(sr);
  const f2 = new Biquad(sr);
  const f3 = new Biquad(sr);
  let ph = 0;
  for (const note of notes) {
    const from = Math.floor(note.start * sr);
    const to = Math.min(n, Math.floor((note.start + note.dur) * sr));
    const [a1, a2] = VOWELS[note.vowel] ?? VOWELS.a!;
    const [b1, b2] = note.to ? (VOWELS[note.to] ?? [a1, a2]) : [a1, a2];
    const f0 = midiHz(note.midi);
    for (let i = from; i < to; i++) {
      const p = (i - from) / Math.max(1, to - from);
      const t = (i - from) / sr;
      if (((i - from) & 63) === 0) {
        f1.bandpass(a1 + (b1 - a1) * p, 6);
        f2.bandpass(a2 + (b2 - a2) * p, 8);
        f3.bandpass(2700, 9);
      }
      const vib = 1 + 0.006 * Math.sin(TAU * 5.4 * t) * Math.min(1, t / 0.25);
      ph += (f0 * vib) / sr;
      if (ph >= 1) ph -= 1;
      const src = ph * 2 - 1 + (r() * 2 - 1) * 0.04;
      const env = Math.min(1, t / 0.03) * Math.min(1, (to - i) / (sr * 0.06)) * (0.85 + 0.15 * Math.sin(p * Math.PI));
      out[i] = out[i]! + (f1.process(src) * 1.0 + f2.process(src) * 0.6 + f3.process(src) * 0.25) * env;
    }
  }
  return normalize(out, 0.8);
}

/** Riser: band-passed noise sweeping upward with a rising tone. */
export function riser(sr: number, seconds: number, seed = 9): Pcm {
  const n = Math.floor(seconds * sr);
  const out = new Float32Array(n);
  const r = rng(seed);
  const bp = new Biquad(sr);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    if ((i & 31) === 0) bp.bandpass(250 * Math.pow(32, p), 2.5);
    ph += (TAU * (200 + 1800 * p * p)) / sr;
    const env = Math.pow(p, 1.6) * Math.min(1, (n - i) / (sr * 0.02));
    out[i] = (bp.process(r() * 2 - 1) * 1.6 + Math.sin(ph) * 0.12) * env;
  }
  return normalize(out, 0.85);
}

// ------------------------------------------------- browser presets (phase 1)

/** Round sub bass with a touch of saturation, sampled at C2 (36). */
export function subNote(sr: number): Pcm {
  const n = Math.floor(sr * 1.4);
  const out = new Float32Array(n);
  const f = midiHz(36);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = Math.tanh(1.8 * Math.sin(TAU * f * t)) * Math.min(1, t / 0.006) * Math.exp(-t * 1.8);
  }
  return normalize(out, 0.9);
}

/** FM bell, sampled at C5 (72). */
export function bellNote(sr: number): Pcm {
  const n = Math.floor(sr * 2.6);
  const out = new Float32Array(n);
  const f = midiHz(72);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const mod = Math.sin(TAU * f * 3.5 * t) * 2.2 * Math.exp(-t * 3);
    out[i] = Math.sin(TAU * f * t + mod) * Math.exp(-t * 1.6) * Math.min(1, t / 0.002);
  }
  return normalize(out, 0.8);
}

/** Soft detuned pad, slow attack, sampled at C4 (60). */
export function padNote(sr: number): Pcm {
  const n = Math.floor(sr * 4);
  const out = new Float32Array(n);
  const f = midiHz(60);
  const ph = [0, 0.2, 0.55, 0.8];
  const det = [0.99, 0.997, 1.003, 1.01];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let s = 0;
    for (let v = 0; v < 4; v++) {
      ph[v] = (ph[v]! + (f * det[v]!) / sr) % 1;
      s += ph[v]! * 2 - 1;
    }
    out[i] = s * Math.min(1, t / 0.9) * Math.min(1, (n - i) / (sr * 0.8));
  }
  lowpass(out, 1500, sr);
  return normalize(out, 0.75);
}

/** Karplus-Strong pluck, sampled at C4 (60). */
export function pluckNote(sr: number): Pcm {
  const n = Math.floor(sr * 1.8);
  const out = new Float32Array(n);
  const period = Math.round(sr / midiHz(60));
  const r = rng(77);
  const line = new Float32Array(period);
  for (let i = 0; i < period; i++) line[i] = r() * 2 - 1;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const k = i % period;
    const v = (line[k]! + prev) * 0.4985;
    line[k] = v;
    prev = v;
    out[i] = v;
  }
  return normalize(out, 0.85);
}

export interface PresetZone {
  id: string;
  name: string;
  pcm: Pcm;
  rootNote: number;
  lowNote: number;
  highNote: number;
  volume: number;
  release: number;
  /** Zones of one group cut each other (open and closed hat). */
  chokeGroup?: string;
}

export interface InstrumentPreset {
  id: string;
  name: string;
  /** Short English tag shown under the name. */
  tag: string;
  kit: boolean;
  /** Builds the zones at a sample rate (synthesis is cached per rate). */
  zones(sr: number): PresetZone[];
}

const memo = <T>(fn: (sr: number) => T) => {
  const cache = new Map<number, T>();
  return (sr: number) => {
    if (!cache.has(sr)) cache.set(sr, fn(sr));
    return cache.get(sr)!;
  };
};

const pitched = (
  id: string,
  name: string,
  tag: string,
  make: (sr: number) => Pcm,
  root: number,
  low: number,
  high: number,
  release: number,
): InstrumentPreset => ({
  id,
  name,
  tag,
  kit: false,
  zones: memo((sr) => [{ id: "main", name, pcm: make(sr), rootNote: root, lowNote: low, highNote: high, volume: 1, release }]),
});

const kitHits = (sr: number, hits: Array<[number, string, Pcm, number?]>): PresetZone[] =>
  hits.map(([key, name, pcm, volume]) => ({
    id: `k${key}`,
    name,
    pcm,
    rootNote: key,
    lowNote: key,
    highNote: key,
    volume: volume ?? 1,
    release: 0.05,
    ...(key === 42 || key === 46 ? { chokeGroup: "hat" } : {}), // the open hat is cut by the closed one
  }));

/** The page's built-in instruments: what the sound browser lists under 樂器. */
export const INSTRUMENT_PRESETS: InstrumentPreset[] = [
  {
    id: "kit-full",
    name: "Full drum kit",
    tag: "Drum kit · 9 pads",
    kit: true,
    zones: memo((sr) =>
      kitHits(sr, [
        [36, "Kick", kick(sr)],
        [37, "Rim", rim(sr)],
        [38, "Snare", snare(sr)],
        [39, "Clap", clap(sr), 0.8],
        [41, "Tom", tom(sr), 0.9],
        [42, "Closed hat", hat(sr, false)],
        [46, "Open hat", hat(sr, true)],
        [56, "Cowbell", cowbell(sr)],
        [70, "Shaker", shaker(sr)],
      ]),
    ),
  },
  {
    id: "kit-lite",
    name: "Lite drum kit",
    tag: "Drum kit · kick / snare / hat",
    kit: true,
    zones: memo((sr) =>
      kitHits(sr, [
        [36, "Kick", kick(sr)],
        [38, "Snare", snare(sr)],
        [42, "Closed hat", hat(sr, false)],
      ]),
    ),
  },
  pitched("bass-saw", "Saw bass", "Bass", bassNote, 36, 24, 60, 0.08),
  pitched("bass-sub", "Round sub bass", "Sub bass", subNote, 36, 24, 60, 0.1),
  pitched("keys-ep", "Electric piano", "Keys", keysNote, 60, 48, 96, 0.4),
  pitched("pluck", "Pluck", "Pluck", pluckNote, 60, 36, 96, 0.3),
  pitched("strings", "Strings", "Strings", stringsNote, 60, 48, 96, 0.5),
  pitched("pad", "Soft pad", "Pad", padNote, 60, 36, 96, 0.9),
  pitched("lead", "Square-saw lead", "Lead", leadNote, 72, 60, 96, 0.25),
  pitched("bell", "FM bell", "Bell", bellNote, 72, 60, 108, 0.5),
];
