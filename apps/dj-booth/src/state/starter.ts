// Two original arrangements, on a shared A minor progression. Their score supplies the exact beat grid.
import type { CachedAnalysis } from "../engine/analysis";
import type { TrackEntry } from "./tracks";

export const starters = [
  { id: "demo:low-tide", title: "Low Tide", bpm: 120 },
  { id: "demo:neon-relay", title: "Neon Relay", bpm: 126 },
] as const;
const bars = 48;

export function starterEntries(now: number): TrackEntry[] {
  return starters.map(({ id, title, bpm }, i) => ({
    id,
    title,
    artist: "Audiorective",
    added: now - i * 1000,
    crates: ["demo"],
    duration: (bars * 240) / bpm,
  }));
}

const scores = new Map<string, CachedAnalysis>();
for (const { id, bpm } of starters) {
  const beats = Array.from({ length: bars * 4 }, (_, n) => (60 * n) / bpm);
  scores.set(id, { raw: { beats, bpm, downbeats: beats.filter((_, n) => n % 4 === 0) }, key: { tonic: "A", mode: "minor", confidence: 1 }, ms: 0 });
}
export function starterScore(id: string) {
  return scores.get(id);
}

// Render short voices once per note, then place them at sample-accurate offsets.
// There is no playback graph here. The two decks treat the result like any decoded song.
export function renderStarter(ctx: BaseAudioContext, id: string): AudioBuffer | undefined {
  const song = starters.find((s) => s.id === id);
  if (!song) return;
  const b = song === starters[1],
    sr = ctx.sampleRate,
    beat = 60 / song.bpm;
  const buffer = ctx.createBuffer(1, Math.round(bars * 4 * beat * sr), sr);
  const out = buffer.getChannelData(0);
  const { sin, exp, PI } = Math;
  let seed = b ? 31 : 73;
  const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) | 0) / 2147483648;
  function voice(seconds: number, wave: (t: number) => number) {
    const pcm = Float32Array.from(
      { length: Math.round(sr * seconds) },
      (_, i) => wave(i / sr) * Math.min(1, i / 24, (seconds * sr - i) / (sr * 0.012)),
    );
    return (at: number, gain = 1) => {
      const start = Math.round(at * beat * sr);
      const n = Math.min(pcm.length, out.length - start);
      for (let i = 0; i < n; i++) out[start + i]! += gain * pcm[i]!;
    };
  }
  const kick = voice(0.45, (t) => 0.6 * exp(-9 * t) * sin(2 * PI * ((b ? 54 : 49) * t + 2.8 * (1 - exp(-48 * t)))) + 0.08 * noise() * exp(-300 * t));
  let prev = 0;
  const hat = voice(0.21, (t) => {
    const x = noise();
    const high = x - prev;
    prev = x;
    return 0.096 * high * exp(-t * (b ? 31 : 42));
  });
  const clap = voice(0.26, (t) => 0.22 * noise() * (exp(-20 * t) + 0.6 * exp(-260 * Math.abs(t - 0.017))) + 0.085 * sin(1130 * t) * exp(-24 * t));
  const notes = new Map<number, ReturnType<typeof voice>>();
  function note(n: number) {
    if (!notes.has(n)) {
      const w = 440 * 2 ** ((n - 69) / 12) * 2 * PI;
      const bass = n < 48;
      notes.set(
        n,
        voice(bass ? 0.68 : 1.85, (t) => {
          const p = w * t;
          if (bass) return 0.34 * exp(-t * (b ? 7 : 4.9)) * sin(p + 0.65 * sin(p) * exp(-13 * t));
          const bell = sin(p + (b ? 1.65 : 0.7) * sin(2 * p) * exp(-10 * t));
          return 0.11 * (bell + 0.44 * sin(p * 1.003)) * exp(-t * (b ? 4.6 : 2.6)) * Math.min(1, t / 0.009);
        }),
      );
    }
    return notes.get(n)!;
  }
  const chords = [
    [33, 60, 64, 67, 71],
    [29, 60, 64, 69, 72],
    [36, 59, 62, 64, 67],
    [31, 59, 62, 65, 69],
  ];
  for (let bar = 0; bar < bars; bar++) {
    const t = bar * 4,
      section = Math.floor(bar / 8),
      fill = bar % 8 === 7;
    const [root, ...keys] = chords[bar % 4]!;
    const breakdown = section === 3 && bar % 8 < 4;
    for (let k = 0; k < 4; k++) {
      if (!breakdown && !(fill && k === 3)) kick(t + k);
      if (k % 2 && !breakdown) clap(t + k, b ? 0.92 : 0.72);
      hat(t + k + 0.5, k % 2 ? 0.86 : 0.66);
      if (b || section === 2) hat(t + k + 0.77, 0.38);
      if (fill) hat(t + k + 0.25, 0.53);
    }
    if (!breakdown)
      for (const offset of b ? [0.5, 1.25, 2.5, 2.75, 3.5] : [0, 1.5, 2.5, 3.25]) {
        note(root! + (offset === 2.75 ? 12 : 0))(t + offset, offset === 0 ? 0.73 : 1);
      }
    if (section !== 5 || bar % 8 < 4) {
      for (const offset of b ? [0.75, 2.25] : [0, 1.75, 3.5]) {
        keys.forEach((pitch, i) => note(pitch)(t + offset + i * 0.016, b ? 0.51 : 0.63));
      }
      if (section > 0 || b) {
        const motif = b ? [0, 2, 1, 3, 1] : [2, 3, 1, 0, 2];
        motif.forEach((step, i) => {
          const when = t + [0.25, 0.75, 1.5, 2.75, 3][i]!;
          const lead = note(keys[(step + (bar % 2)) % 4]! + 12);
          lead(when, 0.78);
          lead(when + 0.75, 0.24);
          lead(when + 1.5, 0.1);
        });
      }
    }
    if (fill) for (let j = 0; j < 4; j++) clap(t + 3 + j / 4, 0.3 + j * 0.12);
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i]!) * 0.84 * Math.min(1, (out.length - i) / (sr * 0.16));
  return buffer;
}
