// Pairs of endpoints preserve vertical jumps in rhythms. Y is delay in cycles
// for time patterns and linear gain for volume patterns.
export const steps = 16;
function line(fn: (x: number, segment: number) => number) {
  return Array.from({ length: steps * 2 }, (_, i) => {
    const k = Math.floor(i / 2);
    return fn((k + (i % 2)) / steps, k);
  });
}
export const patterns = {
  time: [line((x) => x / 2), line((_, i) => Math.floor(i / 4) / 4), line((x) => Math.max(0, 2 * x - 1)), line((x) => (x * x) / 2)],
  level: [
    line((x) => 1 - (1 - x) ** 4),
    line((_, i) => (i % 4 < 2 ? 1 : 0)),
    line((x) => 0.5 - 0.5 * Math.cos(4 * Math.PI * x)),
    line((_, i) => [1, 0.3, 0.65, 0][i % 4]),
  ],
};
