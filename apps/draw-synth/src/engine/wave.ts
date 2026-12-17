// Pure wave maths for the drawn cycle: brushes, smoothing, band-limited upsampling, harmonics, FM view.
// No audio here. All arrays are one cycle: N = 256 points (the shell's resolution).
export const N = 256;
export const TABLE = 2048;
export const MAX_HARM = 64; // the table keeps harmonics 1..64 (C4 x 64 = 16.7 kHz) so notes do not alias

const COS = new Float32Array(N);
const SIN = new Float32Array(N);
for (let i = 0; i < N; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N);
  SIN[i] = Math.sin((2 * Math.PI * i) / N);
}

const TC = new Float32Array(TABLE);
const TS = new Float32Array(TABLE);
for (let i = 0; i < TABLE; i++) {
  TC[i] = Math.cos((2 * Math.PI * i) / TABLE);
  TS[i] = Math.sin((2 * Math.PI * i) / TABLE);
}

export const sineWave = (): Float32Array => Float32Array.from({ length: N }, (_, i) => SIN[i]);
export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** Fourier coefficients of a cycle: wave(x) = sum a_k cos(kx) + b_k sin(kx), k = 1..N/2. */
export function dft(w: ArrayLike<number>, kmax = N / 2): { a: Float32Array; b: Float32Array } {
  const a = new Float32Array(kmax + 1);
  const b = new Float32Array(kmax + 1);
  for (let k = 1; k <= kmax; k++) {
    let sa = 0,
      sb = 0;
    for (let i = 0; i < N; i++) {
      const ph = (k * i) % N;
      sa += w[i] * COS[ph];
      sb += w[i] * SIN[ph];
    }
    a[k] = (2 * sa) / N;
    b[k] = (2 * sb) / N;
  }
  return { a, b };
}

/** Rebuild `len` points from coefficients (harmonics up to kmax). */
export function synth(a: Float32Array, b: Float32Array, len = N, kmax = a.length - 1): Float32Array {
  const out = new Float32Array(len);
  for (let k = 1; k <= kmax; k++) {
    if (a[k] === 0 && b[k] === 0) continue;
    for (let i = 0; i < len; i++) {
      const p = ((k * i) % len) * (TABLE / len);
      out[i] += a[k] * TC[p] + b[k] * TS[p];
    }
  }
  return out;
}

/** Smoothing 0..1: a circular low-pass in the harmonic domain (1 = nearly a sine, 0 = untouched). */
export function smoothAll(w: Float32Array, amount: number): Float32Array {
  if (amount <= 0.001) return w;
  const kc = 2 + 62 * (1 - amount) ** 2;
  const { a, b } = dft(w);
  for (let k = 1; k < a.length; k++) {
    const g = 1 / (1 + (k / kc) ** 4);
    a[k] *= g;
    b[k] *= g;
  }
  return synth(a, b, N);
}

/** Cycle -> table: band-limited upsample to TABLE points, harmonics 1..MAX_HARM (the mean is dropped: no DC). */
export function toTable(w: Float32Array): Float32Array {
  const { a, b } = dft(w, MAX_HARM);
  return synth(a, b, TABLE, MAX_HARM);
}

/** Amplitudes (peak) and phases of harmonics 1..32 of a cycle. */
export function harmonics(w: Float32Array): { amp: Float32Array; phase: Float32Array } {
  const { a, b } = dft(w, 32);
  const amp = new Float32Array(32);
  const phase = new Float32Array(32);
  for (let k = 1; k <= 32; k++) {
    amp[k - 1] = Math.hypot(a[k], b[k]);
    phase[k - 1] = Math.atan2(a[k], b[k]); // wave = amp * sin(kx + phase)
  }
  return { amp, phase };
}

/** Set the amplitude of harmonic h (1..32), keeping its phase and every other component of the cycle. */
export function setHarmonic(w: Float32Array, h: number, amp: number, phaseHint: number): Float32Array {
  const { a, b } = dft(w, 32);
  const cur = Math.hypot(a[h], b[h]);
  const out = new Float32Array(w);
  const ph = cur > 1e-6 ? Math.atan2(a[h], b[h]) : phaseHint;
  const da = amp * Math.sin(ph) - a[h]; // a_k = amp sin(ph), b_k = amp cos(ph)
  const db = amp * Math.cos(ph) - b[h];
  for (let i = 0; i < N; i++) {
    const p = (h * i) % N;
    out[i] += da * COS[p] + db * SIN[p];
  }
  return out;
}

/** Phase-modulated wave (what FM plays): carrier cycle read at x + beta*sin(2 pi r x) / 2 pi, over `cycles` carrier cycles. */
export function playedWave(w: Float32Array, beta: number, ratio: number, cycles = 1): Float32Array {
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i / N) * cycles; // carrier cycles
    const ph = x + (beta / (2 * Math.PI)) * Math.sin(2 * Math.PI * ratio * x);
    const f = (((ph % 1) + 1) % 1) * N;
    const i0 = Math.floor(f) % N;
    const fr = f - Math.floor(f);
    out[i] = w[i0] * (1 - fr) + w[(i0 + 1) % N] * fr;
  }
  return out;
}

/** Amplitudes of the integer harmonics 1..32 of the FM output (sidebands included), from a band-limited render of 2 carrier cycles. */
export function sidebands(wTable: Float32Array, beta: number, ratio: number): Float32Array {
  const L = 4096,
    cycles = 2;
  const out = new Float32Array(32);
  const read = (ph: number) => {
    const f = (((ph % 1) + 1) % 1) * TABLE;
    const i0 = Math.floor(f);
    const fr = f - i0;
    return wTable[i0 % TABLE] * (1 - fr) + wTable[(i0 + 1) % TABLE] * fr;
  };
  const y = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    const x = (i / L) * cycles;
    y[i] = read(x + (beta / (2 * Math.PI)) * Math.sin(2 * Math.PI * ratio * x));
  }
  for (let h = 1; h <= 32; h++) {
    const k = h * cycles; // integer harmonics of the carrier sit on even bins of a 2-cycle frame
    let sa = 0,
      sb = 0;
    for (let i = 0; i < L; i += 2) {
      const t = (2 * Math.PI * k * i) / L;
      sa += y[i] * Math.cos(t);
      sb += y[i] * Math.sin(t);
    }
    out[h - 1] = (2 * Math.hypot(sa, sb)) / (L / 2);
  }
  return out;
}

// ---- brushes -------------------------------------------------------------------------------------------------
export type Tool = "pencil" | "fuzz" | "smooth" | "eraser";

/** Stroke state: previous index/value so a fast drag fills the gap along the shorter way round the cycle. */
export class Brush {
  private last: { i: number; v: number } | null = null;
  private seed = 12345;
  constructor(
    public tool: Tool,
    public fuzz: number,
  ) {}
  private rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296 - 0.5;
  }
  reset() {
    this.last = null;
  }
  /** Apply one pointer sample to `w` in place. */
  apply(w: Float32Array, index: number, value: number): void {
    const prev = this.last;
    const span = prev ? ((index - prev.i + N + N / 2) % N) - N / 2 : 0; // signed shortest step
    const steps = Math.max(1, Math.abs(span));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const i = ((((prev ? prev.i : index) + Math.round(span * t)) % N) + N) % N;
      const v = prev ? prev.v + (value - prev.v) * t : value;
      this.one(w, i, v);
    }
    this.last = { i: index, v: value };
  }
  private one(w: Float32Array, i: number, v: number) {
    switch (this.tool) {
      case "pencil":
        w[i] = v;
        break;
      case "fuzz":
        w[i] = clamp(w[i] + this.rnd() * 2 * this.fuzz * 0.6, -1, 1);
        break;
      case "smooth": {
        const m = (w[(i + N - 2) % N] + w[(i + N - 1) % N] + w[i] + w[(i + 1) % N] + w[(i + 2) % N]) / 5;
        w[i] = m;
        break;
      }
      case "eraser": {
        for (let d = -3; d <= 3; d++) {
          const j = (i + d + N) % N;
          w[j] += (SIN[j] - w[j]) * (0.5 / (1 + Math.abs(d)));
        }
        break;
      }
    }
  }
}

export const PRESETS: { name: string; make: () => Float32Array }[] = [
  { name: "Sine", make: sineWave },
  { name: "Square", make: () => Float32Array.from({ length: N }, (_, i) => (i < N / 2 ? 0.9 : -0.9)) },
  { name: "Saw", make: () => Float32Array.from({ length: N }, (_, i) => 0.9 * (1 - (2 * i) / N)) },
  { name: "Triangle", make: () => Float32Array.from({ length: N }, (_, i) => 0.9 * (i < N / 2 ? (4 * i) / N - 1 : 3 - (4 * i) / N)) },
  { name: "Pulse", make: () => Float32Array.from({ length: N }, (_, i) => (i < N / 8 ? 0.9 : -0.9)) },
  { name: "Bell", make: () => Float32Array.from({ length: N }, (_, i) => 0.55 * SIN[i] + 0.3 * SIN[(3 * i) % N] + 0.25 * SIN[(7 * i) % N]) },
];
