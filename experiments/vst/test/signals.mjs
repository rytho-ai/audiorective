export const rng = (s) => () => {
  s |= 0;
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
export const VOICES = 8,
  SR = 48000;
// the same deterministic test signals everywhere: gates, stepped pitch, loud audio (saw + noise + silence), slow and audio-rate control
export function signal(key, voice, frames, seed) {
  const r = rng(hash(key) + voice * 7919 + seed),
    o = new Float32Array(frames);
  if (/gate|retrig|clock/.test(key)) {
    let i = 0,
      on = 0;
    while (i < frames) {
      const n = Math.floor(200 + r() * 9000);
      o.fill(on ? 1 : 0, i, i + n);
      i += n;
      on ^= 1;
    }
    return o;
  }
  if (/pitch|voct/.test(key)) {
    let i = 0;
    while (i < frames) {
      const n = Math.floor(2000 + r() * 9000);
      o.fill(Math.round((r() * 4 - 2) * 12) / 12, i, i + n);
      i += n;
    }
    return o;
  }
  if (/^(in|m)$/.test(key)) {
    const f = (55 + r() * 900) / SR;
    let p = r();
    for (let i = 0; i < frames; i++) {
      p = (p + f) % 1;
      const quiet = Math.floor(i / 24000) % 5 === 4;
      o[i] = quiet ? 0 : (2 * p - 1) * 0.7 + (r() * 2 - 1) * 0.2;
    }
    return o;
  }
  const f = (r() < 0.5 ? 3 : 300 + r() * 500) / SR;
  for (let i = 0; i < frames; i++) o[i] = Math.floor(i / 30000) % 4 === 3 ? 0 : Math.sin(2 * Math.PI * f * i) * 0.8;
  return o;
}
// one param value per block; a new random value every 10 to 60 blocks
export function paramTrack(p, blocks, seed) {
  const r = rng(hash(p.key) * 31 + seed),
    o = new Float32Array(blocks);
  let v = p.default,
    left = 20;
  const log = p.kind === "number" && p.min > 0 && p.max / p.min > 50;
  for (let b = 0; b < blocks; b++) {
    if (!left--) {
      left = 10 + Math.floor(r() * 50);
      v = p.kind === "number" ? (log ? p.min * (p.max / p.min) ** r() : p.min + (p.max - p.min) * r()) : Math.floor(r() * (p.max + 1));
    }
    o[b] = v;
  }
  return o;
}
export const drawn = (len, seed) => {
  const r = rng(seed);
  const h = [1, 2, 3, 5, 8].map((k) => [k, r() - 0.5]);
  return Float32Array.from({ length: len }, (_, i) => h.reduce((s, [k, a]) => s + a * Math.sin((2 * Math.PI * k * i) / len), 0));
};
