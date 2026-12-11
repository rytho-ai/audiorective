/** Fundamental frequency of a steady signal: Hann-windowed FFT peak refined by parabolic interpolation on log magnitude. */
export function peakHz(x: Float32Array, sampleRate: number, lo: number, hi: number): number {
  const n = 1 << Math.floor(Math.log2(x.length));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const off = x.length - n;
  for (let i = 0; i < n; i++) re[i] = x[off + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  const mag = (k: number) => Math.hypot(re[k]!, im[k]!);
  const a = Math.max(1, Math.floor((lo * n) / sampleRate));
  const b = Math.min(n / 2 - 2, Math.ceil((hi * n) / sampleRate));
  let k = a;
  for (let i = a; i <= b; i++) if (mag(i) > mag(k)) k = i;
  const l = Math.log(mag(k - 1)),
    c = Math.log(mag(k)),
    r = Math.log(mag(k + 1));
  const d = (0.5 * (l - r)) / (l - 2 * c + r);
  return ((k + d) * sampleRate) / n;
}

export const cents = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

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
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const u = i + j,
          v = u + len / 2;
        const tr = re[v]! * cr - im[v]! * ci;
        const ti = re[v]! * ci + im[v]! * cr;
        re[v] = re[u]! - tr;
        im[v] = im[u]! - ti;
        re[u] = re[u]! + tr;
        im[u] = im[u]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}
