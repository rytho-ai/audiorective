/** Reference FFT core extracted from audiorective, MIT; unused helpers omitted.
 * Reads: typed-array arithmetic only.
 * Source: 399872077ae2800f98a53885e8662cb24c38da12; see THIRD_PARTY_NOTICES.md.
 */
class SpectrumArgumentError extends RangeError {
  /** The name of the offending argument, for example `fftSize` or `hop`. */
  argument;
  constructor(argument, message) {
    super(message);
    this.name = "SpectrumArgumentError";
    this.argument = argument;
  }
}
const isPowerOfTwo = (n) => Number.isInteger(n) && n >= 2 && (n & n - 1) === 0;
function assertSize(name, size) {
  if (!isPowerOfTwo(size) || size > 65536) throw new SpectrumArgumentError(name, `${name} must be a power of two from 2 to 65536, got ${size}.`);
}
const plans = /* @__PURE__ */ new Map();
function planFor(size) {
  let plan = plans.get(size);
  if (plan) return plan;
  const reverse = new Uint32Array(size);
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  const bits = Math.log2(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & 1 << b) r |= 1 << bits - 1 - b;
    reverse[i] = r;
  }
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos(2 * Math.PI * i / size);
    sin[i] = -Math.sin(2 * Math.PI * i / size);
  }
  plan = { size, reverse, cos, sin };
  plans.set(size, plan);
  return plan;
}
function transform(plan, re, im) {
  const n = plan.size;
  for (let i = 0; i < n; i++) {
    const j = plan.reverse[i];
    if (j > i) {
      let tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
      tmp = im[i];
      im[i] = im[j];
      im[j] = tmp;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = plan.cos[k * step];
        const d = plan.sin[k * step];
        const tr = re[b] * c - im[b] * d;
        const ti = re[b] * d + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}
function fft(frame) {
  const size = frame.length;
  assertSize("frame.length", size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = frame[i];
  transform(planFor(size), re, im);
  const bins = size / 2 + 1;
  const real = new Float32Array(bins);
  const imag = new Float32Array(bins);
  const magnitude = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    real[k] = re[k];
    imag[k] = im[k];
    magnitude[k] = Math.hypot(re[k], im[k]);
  }
  return { real, imag, magnitude };
}
export {fft};
