/** Small signal-analysis helpers for the offline measurements (radix-2 FFT, windows, edge finding). */

export function fft(re: Float64Array, im: Float64Array) {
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

/** 4-term Blackman-Harris window (sidelobes below -92 dB) */
export function bh(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / n;
    w[i] = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
  }
  return w;
}
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** magnitude spectrum (linear, bins 0..n/2) of x[start .. start+n) under a window */
export function spectrum(x: Float32Array, start: number, n: number, win: Float64Array): Float64Array {
  const re = new Float64Array(n),
    im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[start + i]! * win[i]!;
  fft(re, im);
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) out[k] = Math.hypot(re[k]!, im[k]!);
  return out;
}

/** Welch power spectrum: average of |FFT|^2 over Hann segments with 50 % overlap */
export function welch(x: Float32Array, seg: number, from = 0, to = x.length): Float64Array {
  const w = hann(seg);
  const acc = new Float64Array(seg / 2 + 1);
  let count = 0;
  for (let s = from; s + seg <= to; s += seg / 2) {
    const m = spectrum(x, s, seg, w);
    for (let k = 0; k < acc.length; k++) acc[k] += m[k]! * m[k]!;
    count++;
  }
  for (let k = 0; k < acc.length; k++) acc[k] /= count;
  return acc;
}

/** sample positions (fractional) where x rises through `level` */
export function risingCrossings(x: Float32Array, level: number, from = 0, to = x.length): number[] {
  const out: number[] = [];
  for (let i = Math.max(1, from); i < to; i++) {
    if (x[i - 1]! < level && x[i]! >= level) out.push(i - 1 + (level - x[i - 1]!) / (x[i]! - x[i - 1]!));
  }
  return out;
}
/** index of the first sample at or above `level` after each low-to-high edge (whole samples: gates are sample-exact) */
export function gateOnsets(x: Float32Array, level = 1): number[] {
  const out: number[] = [];
  let high = x[0]! >= level;
  if (high) out.push(0);
  for (let i = 1; i < x.length; i++) {
    const h = x[i]! >= level;
    if (h && !high) out.push(i);
    high = h;
  }
  return out;
}
