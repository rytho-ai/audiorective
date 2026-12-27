/**
 * Grips that were found once and are kept as plain numbers in grips.json (see tests/grips.test.ts, which writes them): the ones of the
 * two pieces, and one for every fret and string high on the neck. The search ends a little differently with each browser's sine and
 * cosine, and over the body it takes long.
 */
import * as THREE from "three";
import kept from "./grips.json";
import type { Curl, Grip, Press } from "./hand";
import { FRETS } from "./neck";
import type { Hold, Place } from "./score";

/** The wrist, its turn, the elbow, the thumb, the four pads and the joints of the four fingers. */
export type PackedGrip = number[];
export interface PackedHold {
  t: number;
  position: number;
  string: number;
  slide?: boolean;
  /** Finger, string, fret and where along the string, for each that presses. */
  pressed: number[][];
  hand: PackedGrip;
}
interface Kept {
  pieces: PackedHold[][];
  /** By finger, string, and fret from the first that finger has over the body. */
  high: PackedGrip[][][];
}
export const grips = kept as Kept;

const round = (v: number, places: number) => Number(v.toFixed(places)) || 0;
export const packGrip = ({ wrist, turn, elbow, thumb, pads, curls }: Grip): PackedGrip => [
  ...[...wrist, ...turn, ...elbow].map((v) => round(v, 5)),
  ...thumb.map((v) => round(v, 4)),
  ...pads.flatMap((p) => p.toArray()).map((v) => round(v, 5)),
  ...curls.flat().map((v) => round(v, 4)),
];
export function unpackGrip(hand: PackedGrip, pressed: readonly Press[], over: number): Grip {
  const at = (i: number) => new THREE.Vector3().fromArray(hand, i);
  return {
    wrist: at(0),
    turn: new THREE.Quaternion().fromArray(hand, 3).normalize(),
    elbow: at(7),
    thumb: hand.slice(10, 15),
    pads: [15, 18, 21, 24].map(at),
    curls: [27, 30, 33, 36].map((i) => hand.slice(i, i + 3) as Curl),
    down: [0, 1, 2, 3].map((k) => pressed.some((p) => p.finger === k)),
    over,
    miss: 0,
    deep: 0,
    bend: 0,
    cost: 0,
    x: new Float64Array(0),
  };
}
export const packHold = ({ t, position, string, slide, pressed, grip }: Hold): PackedHold => ({
  t: round(t, 6),
  position,
  string,
  ...(slide && { slide }),
  pressed: pressed.map((p) => [p.finger, p.string, p.fret, round(p.x!, 5)]),
  hand: packGrip(grip),
});
export function unpackHold({ t, position, string, slide, pressed, hand }: PackedHold): Hold {
  const press = pressed.map(([finger, string, fret, x]) => ({ finger, string, fret, x }) as Press);
  return { t, grip: unpackGrip(hand, press, 0), pressed: press, position, string, slide };
}

/** The first fret finger `k` plays with the hand over the body. */
export const firstHigh = (k: number) => 12 + k;
/** The hand is over the body from here on: a position is the fret under the index finger. */
export const isHigh = (position: number) => position > 11.5;

/** A grip with every finger off the strings, a little above them. */
export function lifted(grip: Grip): Grip {
  const pads = grip.pads.map((p, k) => (grip.down[k] ? p.clone().add(new THREE.Vector3(0, 0, 0.009)) : p));
  return { ...grip, pads, down: grip.down.map(() => false) };
}

/** `search`, but high on the neck the kept grips: one finger at a time, the last that was put down. Between two frets it is between their grips. */
export const withKept =
  (search: Place): Place =>
  (pressed, position, string, from, open) => {
    const p = pressed[pressed.length - 1];
    if (!isHigh(position) || !grips.high.length) return search(pressed, position, string, from, open);
    if (!p) return from?.over ? lifted(from) : search(pressed, 11, string, from, open);
    const first = firstHigh(p.finger),
      row = grips.high[p.finger]![p.string]!,
      fret = Math.min(FRETS, Math.max(first, p.fret)),
      low = Math.floor(fret),
      part = fret - low;
    const a = row[low - first]!,
      b = row[Math.min(row.length - 1, low - first + 1)]!;
    const grip = unpackGrip(
      a.map((v, i) => v + (b[i]! - v) * part),
      [p],
      1,
    );
    if (p.x !== undefined) grip.pads[p.finger]!.x = p.x;
    // more than one finger does not hold here: the others let go
    return pressed.length > 1 ? { ...grip, miss: 1 } : grip;
  };
