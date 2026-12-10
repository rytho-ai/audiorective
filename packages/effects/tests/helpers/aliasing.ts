/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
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
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const u = i + j;
        const v = u + len / 2;
        const tr = re[v]! * cr - im[v]! * ci;
        const ti = re[v]! * ci + im[v]! * cr;
        re[v] = re[u]! - tr;
        im[v] = im[u]! - ti;
        re[u]! += tr;
        im[u]! += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

const WINDOW = 1 << 15;

/** Blackman-Harris magnitude spectrum of the last 32768 samples of `signal` (bins 0..16384). */
export function spectrum(signal: Float32Array): Float64Array {
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  const start = signal.length - WINDOW;
  for (let i = 0; i < WINDOW; i++) {
    const w =
      0.35875 -
      0.48829 * Math.cos((2 * Math.PI * i) / WINDOW) +
      0.14128 * Math.cos((4 * Math.PI * i) / WINDOW) -
      0.01168 * Math.cos((6 * Math.PI * i) / WINDOW);
    re[i] = signal[start + i]! * w;
  }
  fft(re, im);
  return Float64Array.from({ length: WINDOW / 2 }, (_, i) => Math.hypot(re[i]!, im[i]!));
}

const peakNear = (mags: Float64Array, bin: number, width = 4) =>
  Math.max(...Array.from(mags.slice(Math.floor(bin) - width, Math.floor(bin) + width + 1)));

/** Level of harmonic `n` of `f0` relative to the fundamental, dB. */
export function harmonicDb(signal: Float32Array, sampleRate: number, f0: number, n: number): number {
  const mags = spectrum(signal);
  const bin = (f: number) => (f * WINDOW) / sampleRate;
  return 20 * Math.log10(peakNear(mags, bin(f0 * n)) / peakNear(mags, bin(f0)));
}

/** Strongest component that is not a harmonic of `f0` (12 bins clear of every multiple), relative to the fundamental, dB. Aliased harmonics land here. */
export function aliasDb(signal: Float32Array, sampleRate: number, f0: number): number {
  const mags = spectrum(signal);
  const bin = (f: number) => (f * WINDOW) / sampleRate;
  const fundamental = peakNear(mags, bin(f0));
  let worst = 0;
  for (let i = 8; i < mags.length; i++) {
    const harmonic = (i * sampleRate) / WINDOW / f0;
    if (Math.abs(harmonic - Math.round(harmonic)) * f0 < (12 * sampleRate) / WINDOW) continue;
    worst = Math.max(worst, mags[i]!);
  }
  return 20 * Math.log10(worst / fundamental);
}
