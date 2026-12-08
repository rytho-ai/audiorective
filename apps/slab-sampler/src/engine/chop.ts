import { cell } from "@audiorective/core";
import type { Pad } from "./types";

/** Slice [a, b) of a buffer (frames) as a buffer of its own: no fades, so playback is the source's samples exactly. */
export function sliceFrames(src: AudioBuffer, a: number, b: number): AudioBuffer {
  const out = new AudioBuffer({ length: b - a, numberOfChannels: src.numberOfChannels, sampleRate: src.sampleRate });
  for (let c = 0; c < src.numberOfChannels; c++) out.copyToChannel(src.getChannelData(c).subarray(a, b), c);
  return out;
}

/** Interior boundaries of `n` equal slices of [lo, hi): round(lo + i * len / n), so lengths differ by at most one frame. */
export function equalBounds(lo: number, hi: number, n: number): number[] {
  return Array.from({ length: n - 1 }, (_, i) => lo + Math.round(((i + 1) * (hi - lo)) / n));
}

/**
 * Transient detection for chopping: a 1 ms RMS envelope, an onset where the next 3 ms are `ratio` times louder than the 20 ms before,
 * pulled to the first sample that is above 10 % of its local peak. `sens` 0..1 lowers the ratio. Returns frames inside (lo, hi), at most `max`
 * (the strongest are kept). The library's onset analyzer needs a model download, so this one is the app's own.
 */
export function detectOnsets(buf: AudioBuffer, lo: number, hi: number, sens: number, max = 16): number[] {
  const sr = buf.sampleRate;
  const hop = Math.max(1, Math.round(sr * 0.001));
  const n = Math.floor((hi - lo) / hop);
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const mono = (i: number) => {
    let s = 0;
    for (const d of chans) s += d[i]!;
    return s / chans.length;
  };
  const env = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = lo + k * hop; i < lo + (k + 1) * hop; i++) s += mono(i) ** 2;
    env[k] = Math.sqrt(s / hop);
  }
  let peak = 0;
  for (const v of env) peak = Math.max(peak, v);
  if (peak <= 1e-6) return [];
  const ratio = 7 - 5.5 * Math.min(1, Math.max(0, sens));
  const floor = peak * 0.02;
  const gap = 50; // ms between onsets
  const found: { k: number; strength: number }[] = [];
  let lastK = -gap;
  for (let k = 1; k < n; k++) {
    let a = 0;
    for (let j = k; j < Math.min(n, k + 3); j++) a += env[j]!;
    a /= Math.min(3, n - k);
    let b = 0;
    const from = Math.max(0, k - 20);
    for (let j = from; j < k; j++) b += env[j]!;
    b /= Math.max(1, k - from);
    if (a > floor && a > b * ratio + floor * 0.5 && k - lastK >= gap) {
      found.push({ k, strength: a / (b + floor) });
      lastK = k;
    }
  }
  const frames = found.map((f) => {
    // refine: the first sample from 2 ms before to 4 ms after that reaches 10 % of the local peak
    const s0 = Math.max(lo, lo + f.k * hop - 2 * hop);
    const s1 = Math.min(hi, lo + f.k * hop + 4 * hop);
    let p = 0;
    for (let i = s0; i < s1; i++) p = Math.max(p, Math.abs(mono(i)));
    let at = lo + f.k * hop;
    for (let i = s0; i < s1; i++)
      if (Math.abs(mono(i)) >= 0.1 * p) {
        at = i;
        break;
      }
    return { at, strength: f.strength };
  });
  const kept = frames.length > max ? [...frames].sort((x, y) => y.strength - x.strength).slice(0, max) : frames;
  return kept
    .map((f) => f.at)
    .filter((f) => f > lo + hop && f < hi - hop)
    .sort((x, y) => x - y);
}

export type ChopMode = "equal" | "auto" | "manual";

/** The chop editor's state: the interior markers of one pad's region, how they were made, and which one the encoder moves. */
export class Chopper {
  readonly active = cell(false);
  readonly rev = cell(0);
  mode: ChopMode = "equal";
  n = 8;
  sens = 0.5;
  selected = 0;
  pad: Pad | null = null;
  /** interior boundaries in frames of the pad's buffer, ascending */
  marks: number[] = [];
  lo = 0;
  hi = 0;

  open(pad: Pad) {
    if (!pad.buffer) return false;
    this.pad = pad;
    this.lo = Math.round(pad.start * pad.buffer.length);
    this.hi = Math.round(pad.end * pad.buffer.length);
    this.active.value = true;
    this.setEqual(this.n);
    return true;
  }
  close() {
    this.active.value = false;
    this.pad = null;
  }
  private bump() {
    this.rev.value++;
  }
  setEqual(n: number) {
    this.n = n;
    this.mode = "equal";
    this.marks = equalBounds(this.lo, this.hi, n);
    this.selected = Math.min(this.selected, Math.max(0, this.marks.length - 1));
    this.bump();
  }
  setSens(s: number) {
    this.sens = s;
    this.mode = "auto";
    this.marks = detectOnsets(this.pad!.buffer!, this.lo, this.hi, s);
    this.selected = Math.min(this.selected, Math.max(0, this.marks.length - 1));
    this.bump();
  }
  select(i: number) {
    this.selected = Math.min(Math.max(0, i), Math.max(0, this.marks.length - 1));
    this.bump();
  }
  /** move the selected marker by `d` steps of 1/512 of the region (clamped between its neighbours) */
  move(d: number) {
    const m = this.marks[this.selected];
    if (m === undefined) return;
    const step = Math.max(1, Math.round((this.hi - this.lo) / 512));
    const left = (this.marks[this.selected - 1] ?? this.lo) + 1;
    const right = (this.marks[this.selected + 1] ?? this.hi) - 1;
    this.marks[this.selected] = Math.min(right, Math.max(left, m + d * step));
    this.mode = "manual";
    this.bump();
  }
  /** the slices as [start, end) frames */
  slices(): [number, number][] {
    const b = [this.lo, ...this.marks, this.hi];
    return b.slice(0, -1).map((a, i) => [a, b[i + 1]!]);
  }
}
