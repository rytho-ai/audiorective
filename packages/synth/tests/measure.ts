/** Offline measurement helpers: render a module's jack to samples and read frequency, spectrum and envelope times off them. */
import type { Module } from "@audiorective/core";

export const RATE = 48000;

/** A constant (or stepped) control signal: `steps` are [time, value] pairs applied on the audio clock. */
export function control(ctx: BaseAudioContext, steps: ReadonlyArray<readonly [number, number]>): ConstantSourceNode {
  const src = new ConstantSourceNode(ctx, { offset: steps[0]?.[1] ?? 0 });
  for (const [t, v] of steps) src.offset.setValueAtTime(v, t);
  src.start();
  return src;
}

/** Renders `seconds` of one output jack (one channel per name) of a module built by `make` on an offline context. */
export async function render(
  seconds: number,
  outputs: string[],
  make: (ctx: OfflineAudioContext) => Promise<Module<never, never>> | Module<never, never>,
  rate = RATE,
): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(outputs.length, Math.round(seconds * rate), rate);
  const mod = await make(ctx);
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: outputs.length });
  outputs.forEach((name, k) => mod.jack(name)!.node.connect(merger, 0, k));
  merger.connect(ctx.destination);
  const buf = await ctx.startRendering();
  return outputs.map((_, k) => buf.getChannelData(k));
}

/** Frequency of a periodic wave from the rising crossings of `level`, over whole cycles (sub-sample interpolated). */
export function frequencyOf(x: Float32Array, rate: number, level = 0, from = 0.1): number {
  const at: number[] = [];
  for (let i = Math.max(1, Math.round(from * rate)); i < x.length; i++) {
    if (x[i - 1]! < level && x[i]! >= level) at.push(i - 1 + (level - x[i - 1]!) / (x[i]! - x[i - 1]!));
  }
  if (at.length < 3) return NaN;
  return ((at.length - 1) * rate) / (at[at.length - 1]! - at[0]!);
}

export const cents = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

function fft(re: Float64Array, im: Float64Array) {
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
    const wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = i + k + len / 2;
        const tr = re[b]! * cr - im[b]! * ci,
          ti = re[b]! * ci + im[b]! * cr;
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

/** Magnitude spectrum (bins 0..n/2) of `x[start .. start+n)` under a 4-term Blackman-Harris window (sidelobes below -92 dB). */
export function spectrum(x: Float32Array, start: number, n: number): Float64Array {
  const re = new Float64Array(n),
    im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    re[i] = x[start + i]! * (0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t));
  }
  fft(re, im);
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) out[k] = Math.hypot(re[k]!, im[k]!);
  return out;
}

/**
 * How far the strongest component that is not a harmonic of `f0` sits below the fundamental, in dB. A bandwidth of `guard` bins around each
 * harmonic is left out (the window's main lobe); what is left is aliasing, noise and spurs.
 */
export function aliasRejectionDb(x: Float32Array, rate: number, f0: number, n = 32768, guard = 8): number {
  const mag = spectrum(x, Math.round(0.2 * rate), n);
  const bin = (f: number) => (f * n) / rate;
  const fundamental = Math.max(...mag.slice(Math.round(bin(f0)) - guard, Math.round(bin(f0)) + guard + 1));
  let worst = 0;
  for (let k = 0; k < mag.length; k++) {
    const h = k / bin(f0);
    if (Math.abs(h - Math.round(h)) * bin(f0) <= guard && Math.round(h) >= 1) continue;
    if (k < guard) continue;
    worst = Math.max(worst, mag[k]!);
  }
  return 20 * Math.log10(fundamental / worst);
}
