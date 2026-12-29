// The test tune, as [sample, note, velocity (0 = off)] at 48 kHz: a line with repeats, chords, and more than eight notes at once so voices are taken over.
const rng = (s) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const r = rng(7),
  ev = [],
  add = (at, len, note, vel) => ev.push([at, note, vel], [at + len, note, 0]);
const step = 6000; // 1/16 at 120 bpm
[36, 36, 48, 36, 39, 43, 46, 48, 36, 36, 48, 51, 43, 39, 46, 41].forEach((n, i) => add(48 + i * step, 5000, n, 70 + ((r() * 57) | 0)));
[
  [60, 63, 67, 70],
  [56, 60, 63, 67],
  [58, 62, 65, 69],
].forEach((c, i) => c.forEach((n, k) => add(96048 + i * 36000 + k * 37, 34000, n, 60 + k * 15)));
for (let i = 0; i < 12; i++) add(216048 + i * 3001, 90000, 48 + i * 3, 90); // 12 held notes on 8 voices
add(330001, 4000, 72, 127);
add(334051, 4000, 72, 100);
add(337000, 30000, 72, 80); // the same key again while it sounds
export const notes = ev.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
export const FRAMES = 480000;
if (process.argv[1]?.endsWith("notes.mjs")) console.log(JSON.stringify(notes));
