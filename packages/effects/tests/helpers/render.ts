// Offline rendering and measurement helpers for the effect tests that listen to audio (echo spacing, quantiser levels, filter sweeps, pitch).

export interface Renderable {
  input: AudioNode;
  output: AudioNode;
  ready: Promise<void>;
  dispose(): void;
}

export interface Step<E> {
  /** Context time in seconds; rounded to a render quantum, which is where `suspend` can stop. */
  at: number;
  run: (effect: E) => void;
}

export interface RenderOptions<E> {
  sampleRate: number;
  seconds: number;
  /** One array per channel. */
  input: Float32Array[];
  /** Runs once the effect is ready, before the first sample. */
  configure?: (effect: E) => void;
  steps?: Step<E>[];
}

/** Renders `input` through the effect (offline, stereo) and returns both channels. The effect is disposed afterwards. */
export async function renderEffect<E extends Renderable>(
  make: (ctx: OfflineAudioContext) => E,
  { sampleRate, seconds, input, configure, steps = [] }: RenderOptions<E>,
): Promise<{ L: Float32Array; R: Float32Array; effect: E }> {
  const frames = Math.round(seconds * sampleRate);
  const ctx = new OfflineAudioContext(2, frames, sampleRate);
  const effect = make(ctx);
  await effect.ready;
  configure?.(effect);
  const buffer = ctx.createBuffer(input.length, frames, sampleRate);
  input.forEach((channel, i) => buffer.copyToChannel(channel.length === frames ? (channel as Float32Array<ArrayBuffer>) : pad(channel, frames), i));
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(effect.input);
  effect.output.connect(ctx.destination);
  src.start();
  for (const step of steps) {
    const at = Math.round((step.at * sampleRate) / 128) * (128 / sampleRate);
    void ctx.suspend(at).then(() => {
      step.run(effect);
      void ctx.resume();
    });
  }
  const out = await ctx.startRendering();
  effect.dispose();
  return { L: out.getChannelData(0).slice(), R: out.getChannelData(1).slice(), effect };
}

function pad(channel: Float32Array, frames: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames);
  out.set(channel.subarray(0, frames));
  return out;
}

export const impulse = (sampleRate: number, seconds: number, channels = 1): Float32Array[] =>
  Array.from({ length: channels }, (_, c) => {
    const x = new Float32Array(Math.round(seconds * sampleRate));
    if (c === 0) x[0] = 1;
    return x;
  });

export function sine(hz: number, seconds: number, sampleRate: number, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sampleRate);
  return out;
}

/** Uniform white noise in -amp..amp from a fixed seed. */
export function noise(seconds: number, sampleRate: number, amp: number, seed = 12345): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  let s = seed >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = amp * ((s / 2 ** 32) * 2 - 1);
  }
  return out;
}

/** Sample indices where |x| is a local maximum above `threshold`, strongest-first within `min` samples of each other left out. */
export function peaks(x: Float32Array, threshold: number, min = 8): number[] {
  const found: number[] = [];
  for (let i = 1; i < x.length - 1; i++) {
    const a = Math.abs(x[i]!);
    if (a < threshold || a < Math.abs(x[i - 1]!) || a <= Math.abs(x[i + 1]!)) continue;
    if (found.length && i - found[found.length - 1]! < min) {
      if (a > Math.abs(x[found[found.length - 1]!]!)) found[found.length - 1] = i;
      continue;
    }
    found.push(i);
  }
  return found;
}

/** First moment (signed) of the pulse around `at`: where a pulse that falls between samples, or is smeared by a filter, sits, to a fraction of a sample. */
export function momentCentre(x: Float32Array, at: number, half = 6): number {
  let num = 0;
  let den = 0;
  for (let i = Math.max(0, at - half); i <= Math.min(x.length - 1, at + half); i++) {
    num += i * x[i]!;
    den += x[i]!;
  }
  return num / den;
}

/** A `hz` tone under a Hann window of `seconds`, starting `offset` samples (fractional is fine) after sample 0: a band-limited pulse whose position survives filtering and interpolation. */
export function burst(hz: number, seconds: number, sampleRate: number, total: number, amp = 0.5, offset = 0): Float32Array {
  const out = new Float32Array(Math.round(total * sampleRate));
  const n = seconds * sampleRate;
  for (let i = 0; i < out.length; i++) {
    const u = i - offset;
    if (u >= 0 && u < n) out[i] = amp * (0.5 - 0.5 * Math.cos((2 * Math.PI * u) / n)) * Math.sin((2 * Math.PI * hz * u) / sampleRate);
  }
  return out;
}

/** How many samples later the pulse around `b` is than the one around `a` (both +-`half` samples), by cross-correlation with a parabola through the peak: sub-sample. */
export function lagBetween(x: Float32Array, a: number, b: number, half: number, search = 12): number {
  const score = (lag: number) => {
    let s = 0;
    for (let i = -half; i <= half; i++) s += (x[a + i] ?? 0) * (x[b + lag + i] ?? 0);
    return s;
  };
  let best = -search;
  let bestScore = -Infinity;
  for (let lag = -search; lag <= search; lag++) {
    const v = score(lag);
    if (v > bestScore) {
      bestScore = v;
      best = lag;
    }
  }
  const y0 = score(best - 1);
  const y2 = score(best + 1);
  const shift = (0.5 * (y0 - y2)) / (y0 - 2 * bestScore + y2);
  return b - a + best + shift;
}

/** Energy-weighted position of the pulse around `at` (within +-`half` samples): a sub-sample position for a pulse that falls between samples. */
export function pulseCentre(x: Float32Array, at: number, half = 6): number {
  let num = 0;
  let den = 0;
  for (let i = Math.max(0, at - half); i <= Math.min(x.length - 1, at + half); i++) {
    num += i * x[i]! * x[i]!;
    den += x[i]! * x[i]!;
  }
  return num / den;
}

export const maxAbs = (x: ArrayLike<number>, a = 0, b = x.length): number => {
  let m = 0;
  for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i]!));
  return m;
};

export const rms = (x: ArrayLike<number>, a = 0, b = x.length): number => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
};

/**
 * Click check at each event time: the largest |first difference| in the next 50 ms relative to the local peak amplitude. A smooth signal of
 * tones up to 2 kHz cannot step by more than 2*pi*2000/48000 = 0.26 of its amplitude per sample; a jumped gain, delay time or phase can.
 */
export function clickScore(y: Float32Array, events: number[], sampleRate: number): { ratio: number; step: number } {
  let worst = { ratio: 0, step: 0 };
  for (const t of events) {
    const a = Math.max(1, Math.round(t * sampleRate));
    const b = Math.min(y.length, Math.round((t + 0.05) * sampleRate));
    let step = 0;
    let amp = 0;
    for (let i = a; i < b; i++) {
      step = Math.max(step, Math.abs(y[i]! - y[i - 1]!));
      amp = Math.max(amp, Math.abs(y[i]!));
    }
    const ratio = step / Math.max(amp, 1e-9);
    if (ratio > worst.ratio) worst = { ratio, step };
  }
  return worst;
}

export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Power-weighted mean of log2(frequency) over 100 Hz..Nyquist/2, averaged over `frames` windows of `n` samples from `start`: for a band-pass that is the centre. Returns Hz. */
export function logCentre(x: Float32Array, sampleRate: number, start: number, n = 4096, frames = 1): number {
  const power = new Float64Array(n / 2);
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = (x[start + f * n + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    fft(re, im);
    for (let k = 0; k < n / 2; k++) power[k]! += re[k]! ** 2 + im[k]! ** 2;
  }
  let num = 0;
  let den = 0;
  for (let k = Math.ceil((100 * n) / sampleRate); k < n / 4; k++) {
    num += power[k]! * Math.log2((k * sampleRate) / n);
    den += power[k]!;
  }
  return 2 ** (num / den);
}

/** Upward zero crossings of `x` (linear interpolation) as fractional sample positions. */
export function upwardCrossings(x: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 && x[i]! >= 0) out.push(i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!));
  return out;
}

/** Pitch of a tone near `centreHz` over time, in cents against `centreHz`, one reading per period (zero-crossing spacing): `{ t, cents }[]`. */
export function pitchTrack(x: Float32Array, sampleRate: number, centreHz: number): { t: number; cents: number }[] {
  const z = upwardCrossings(x);
  const out: { t: number; cents: number }[] = [];
  for (let i = 1; i < z.length; i++) {
    const hz = sampleRate / (z[i]! - z[i - 1]!);
    out.push({ t: (z[i]! + z[i - 1]!) / 2 / sampleRate, cents: 1200 * Math.log2(hz / centreHz) });
  }
  return out;
}

/** Rate of a signal's oscillation, Hz, from its upward crossings of its own mean; `series` are `{t, v}` points. */
export function oscillationRate(series: { t: number; v: number }[]): number {
  const mean = series.reduce((a, p) => a + p.v, 0) / series.length;
  const ups: number[] = [];
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]!.v - mean;
    const b = series[i]!.v - mean;
    if (a < 0 && b >= 0) ups.push(series[i - 1]!.t + ((series[i]!.t - series[i - 1]!.t) * -a) / (b - a));
  }
  return (ups.length - 1) / (ups[ups.length - 1]! - ups[0]!);
}
