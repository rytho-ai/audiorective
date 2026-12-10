// Worklet source shared by the delay-based worklets (feedback delay, ping-pong delay, vibrato): a power-of-two ring buffer read at a fractional
// delay. `tap(buf, mask, t, delay, newest)` reads the sample written `delay` samples before index `t`; `newest` is the last index that holds
// real data (t before the current write, t after it), so a read never touches a stale slot. A delay that lands on a whole sample returns that
// sample untouched, which is what keeps echo spacing exact; between samples it is cubic Hermite (Catmull-Rom).
export const DELAY_LINE_SOURCE = /* js */ `
function ringSize(samples) {
  let n = 8;
  while (n < samples) n <<= 1;
  return n;
}
function tap(buf, mask, t, delay, newest) {
  const pos = t - delay;
  const r = Math.round(pos);
  if (Math.abs(pos - r) < 1e-6) return buf[(r > newest ? newest : r) & mask];
  const i0 = Math.floor(pos);
  const f = pos - i0;
  const a = buf[(i0 - 1) & mask];
  const b = buf[(i0 > newest ? newest : i0) & mask];
  const c = buf[(i0 + 1 > newest ? newest : i0 + 1) & mask];
  const d = buf[(i0 + 2 > newest ? newest : i0 + 2) & mask];
  const c1 = 0.5 * (c - a);
  const c2 = a - 2.5 * b + 2 * c - 0.5 * d;
  const c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * f + c2) * f + c1) * f + b;
}
`;
