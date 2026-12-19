/**
 * Natural vibrato: what a player does on a long note without being told to. It is a performance default, not a mark: a
 * long enough note of an instrument that has a vibrato gets a delayed, gentle pitch curve unless the note already says
 * something of its own (see `layerClip`). The curve is the same kind a guitar vibrato mark makes.
 */
import type { Point } from "./marks";

/** The vibrato an instrument plays: peak depth in cents, rate in hertz, seconds before it starts, seconds it takes to reach full depth. */
export type Vibrato = Readonly<{ depth: number; rate: number; delay: number; ramp: number }>;

/** A note shorter than this (in seconds) gets no natural vibrato. */
export const NATURAL_MIN_SECONDS = 0.6;

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Whether a note of `duration` beats sounds long enough for natural vibrato at `beatsPerSecond`. */
export const longEnough = (duration: number, beatsPerSecond: number): boolean => duration / beatsPerSecond > NATURAL_MIN_SECONDS + 1e-9;

/** The pitch curve (cents against beats from the note's start): flat for `delay` seconds, then a sine that grows to `depth` over `ramp` seconds. Eight points to a cycle. */
export function naturalVibratoCurve(duration: number, beatsPerSecond: number, v: Vibrato): Point[] {
  const startAt = v.delay * beatsPerSecond; // beats
  const step = beatsPerSecond / v.rate / 8; // beats
  const at = (t: number) => {
    const s = (t - startAt) / beatsPerSecond;
    return Math.round(v.depth * Math.min(1, s / v.ramp) * Math.sin(2 * Math.PI * v.rate * s));
  };
  const out: Point[] = [{ time: 0, value: 0 }];
  for (let k = 0; ; k++) {
    const t = round(startAt + k * step);
    if (t >= duration - 1e-9) break;
    if (t > out[out.length - 1].time) out.push({ time: t, value: at(t) });
  }
  out.push({ time: round(duration), value: at(duration) });
  return out;
}
