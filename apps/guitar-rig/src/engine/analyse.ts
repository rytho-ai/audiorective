// Numbers about rendered audio, for the agent's "prove it sounds" tools. Pure functions on Float32Array; no audio nodes here.
import { spectrum } from "./measure";

const db = (x: number) => (x > 1e-12 ? 20 * Math.log10(x) : -240);
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface Levels {
  peakDbfs: number;
  rmsDbfs: number;
  crestDb: number;
}

export function levels(y: Float32Array, from = 0): Levels {
  let peak = 0;
  let sum = 0;
  for (let i = from; i < y.length; i++) {
    const a = Math.abs(y[i]!);
    if (a > peak) peak = a;
    sum += y[i]! * y[i]!;
  }
  const rms = Math.sqrt(sum / Math.max(1, y.length - from));
  return { peakDbfs: r1(db(peak)), rmsDbfs: r1(db(rms)), crestDb: r1(db(peak) - db(rms)) };
}

export interface Tone {
  /** Power-weighted mean frequency: higher is brighter. */
  centroidHz: number;
  /** Frequency below which 85 % of the power lies. */
  rolloff85Hz: number;
  /** Share of the power per band, in dB relative to the total (so the bands are comparable between renders of different loudness). */
  bandsDb: { below200Hz: number; "200to800Hz": number; "800to2kHz": number; "2kto5kHz": number; above5kHz: number };
}

/** Average power spectrum over 8192-sample windows (Blackman-Harris, hop 4096), from `from` on. */
export function tone(y: Float32Array, sampleRate: number, from: number): Tone {
  const N = 8192;
  const power = new Float64Array(N / 2);
  let n = 0;
  for (let s = from; s + N <= y.length; s += N / 2) {
    const mag = spectrum(y, s, N);
    for (let k = 0; k < N / 2; k++) power[k]! += mag[k]! * mag[k]!;
    n++;
  }
  const bin = sampleRate / N;
  let total = 0;
  let weighted = 0;
  const edges = [200, 800, 2000, 5000];
  const band = [0, 0, 0, 0, 0];
  for (let k = 1; k < N / 2; k++) {
    const f = k * bin;
    const p = power[k]! / Math.max(1, n);
    total += p;
    weighted += p * f;
    band[edges.findIndex((e) => f < e) === -1 ? 4 : edges.findIndex((e) => f < e)]! += p;
  }
  let acc = 0;
  let roll = 0;
  for (let k = 1; k < N / 2; k++) {
    acc += power[k]! / Math.max(1, n);
    if (acc >= 0.85 * total) {
      roll = k * bin;
      break;
    }
  }
  const rel = (p: number) => r1(10 * Math.log10(Math.max(p / Math.max(total, 1e-30), 1e-24)));
  return {
    centroidHz: Math.round(weighted / Math.max(total, 1e-30)),
    rolloff85Hz: Math.round(roll),
    bandsDb: {
      below200Hz: rel(band[0]!),
      "200to800Hz": rel(band[1]!),
      "800to2kHz": rel(band[2]!),
      "2kto5kHz": rel(band[3]!),
      above5kHz: rel(band[4]!),
    },
  };
}

export interface Harmonics {
  fundamentalHz: number;
  /** Level of harmonics 2..6 in dB relative to the fundamental (0 dB = as loud as the fundamental). */
  harmonicsDb: Record<string, number>;
  /** sqrt(sum of harmonics 2..8 squared) / fundamental, in percent: how much the rig distorts a clean sine. */
  thdPercent: number;
  outputFundamentalDbfs: number;
}

/** A steady sine rendered through the rig; the last 32768 samples are analysed. */
export function harmonics(y: Float32Array, sampleRate: number, f0: number): Harmonics {
  const N = 32768;
  const start = y.length - N;
  const mag = spectrum(y, start, N);
  const bin = sampleRate / N;
  const at = (f: number) => {
    const k = Math.round(f / bin);
    let m = 0;
    for (let j = k - 3; j <= k + 3; j++) m = Math.max(m, mag[j] ?? 0);
    return m;
  };
  const h1 = at(f0);
  const out: Record<string, number> = {};
  let sq = 0;
  for (let h = 2; h <= 8; h++) {
    if (h * f0 >= sampleRate / 2 - 500) break;
    const m = at(h * f0);
    sq += m * m;
    if (h <= 6) out[`h${h}`] = r1(db(m / Math.max(h1, 1e-12)));
  }
  return { fundamentalHz: f0, harmonicsDb: out, thdPercent: r2((100 * Math.sqrt(sq)) / Math.max(h1, 1e-12)), outputFundamentalDbfs: r1(db(h1)) };
}

export interface Echo {
  /** Detected repeats after the dry stab: time since the stab, and level relative to the stab. */
  repeats: { tMs: number; levelDb: number }[];
  /** Median gap between successive repeats (and the stab), ms; null when no repeat stands out. */
  spacingMs: number | null;
  /** Average level drop per repeat, dB; null with fewer than two repeats. */
  decayPerRepeatDb: number | null;
}

/** A short stab (decays in ~100 ms) goes in at `stabAt` seconds; repeats show as separate bumps in the 2 ms energy envelope of the stereo output. */
export function echo(l: Float32Array, r: Float32Array, sampleRate: number, stabAt: number): Echo {
  const hop = Math.round(0.002 * sampleRate);
  const win = hop * 4;
  const env: number[] = [];
  for (let s = 0; s + win <= l.length; s += hop) {
    let e = 0;
    for (let i = 0; i < win; i++) e += l[s + i]! * l[s + i]! + r[s + i]! * r[s + i]!;
    env.push(Math.sqrt(e / win));
  }
  const t0 = Math.round(stabAt / (hop / sampleRate));
  const head = env.slice(t0, t0 + 40).reduce((m, v) => Math.max(m, v), 0);
  const tHead = t0 + env.slice(t0, t0 + 40).indexOf(head);
  const near = 40; // 80 ms either side must be lower for a peak
  const peaks: number[] = [];
  for (let i = tHead + near; i < env.length - near; i++) {
    let isMax = true;
    for (let j = i - near; j <= i + near; j++)
      if (env[j]! > env[i]!) {
        isMax = false;
        break;
      }
    if (!isMax || env[i]! < head * 0.03) continue;
    // a repeat stands out: clearly above the dip that precedes it
    const dip = Math.min(...env.slice(Math.max(tHead, i - near * 3), i));
    if (env[i]! > dip * 1.8) peaks.push(i);
  }
  const ms = (i: number) => ((i - tHead) * hop * 1000) / sampleRate;
  const repeats = peaks.map((i) => ({ tMs: Math.round(ms(i)), levelDb: r1(db(env[i]! / head)) }));
  const pos = [tHead, ...peaks];
  const gaps = pos.slice(1).map((p, k) => ms(p) - ms(pos[k]!));
  const sorted = [...gaps].sort((a, b) => a - b);
  const spacing = sorted.length ? sorted[sorted.length >> 1]! : null;
  const decay = repeats.length >= 2 ? (repeats[repeats.length - 1]!.levelDb - repeats[0]!.levelDb) / (repeats.length - 1) : null;
  return { repeats, spacingMs: spacing === null ? null : Math.round(spacing), decayPerRepeatDb: decay === null ? null : r1(decay) };
}

export function diff(a: Float32Array, b: Float32Array, from = 0) {
  const n = Math.min(a.length, b.length);
  let d = 0;
  let s = 0;
  for (let i = from; i < n; i++) {
    const x = a[i]! - b[i]!;
    d += x * x;
    s += a[i]! * a[i]!;
  }
  return { rmsDiffDb: r1(db(Math.sqrt(d / (n - from))) - db(Math.sqrt(s / (n - from)))), refRmsDbfs: r1(db(Math.sqrt(s / (n - from)))) };
}
