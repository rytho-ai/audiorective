// Where the stick tips, the sticks and the feet are at any instant. Pure functions of the hits: motion starts before the sound
// (a stick is raised before it falls), and contact falls exactly on the note.
import { Vector3 } from "three";
import type { Kit } from "./kit";
import type { PieceName } from "./pieces";
import type { Hand, Played } from "./sticking";

export const STICK_LENGTH = 0.41;
/** The hand holds the stick this far from its butt. */
export const GRIP_FROM_BUTT = 0.12;
export const GRIP_TO_TIP = STICK_LENGTH - GRIP_FROM_BUTT;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (x: number) => {
  const u = clamp(x);
  return u * u * (3 - 2 * u);
};
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

export interface HandKey {
  at: number;
  piece: PieceName;
  velocity: number;
  /** Where the tip is at contact. */
  tip: Vector3;
  normal: Vector3;
  /** From the grip to the tip at contact. */
  dir: Vector3;
  /** How the stick pitches as the stroke is raised (radians per metre). */
  pitch: number;
  /** 1 when the tip travels with the stroke, 0 when it stays put (side stick). */
  lift: number;
  /** A stick held still, such as the one struck in the count-in. */
  hold?: boolean;
}

export interface StickPose {
  tip: Vector3;
  grip: Vector3;
  /** Unit vector from grip to tip. */
  dir: Vector3;
  /** The stroke being prepared or just finished. */
  piece: PieceName | null;
}

const TOE_R = 0.32,
  TOE_L = -0.18;
const elbow = (hand: Hand) => new Vector3(hand === "R" ? -0.34 : 0.34, 0, -0.02);

export function handKey(kit: Kit, hand: Hand, hit: { at: number; piece: PieceName; velocity: number }, point?: Vector3): HandKey {
  const place = kit.pieces[hit.piece];
  const tip = (point ?? place.point).clone();
  const base = { at: hit.at, piece: hit.piece, velocity: hit.velocity };
  if (hit.piece === "sidestick") {
    const rest = kit.sidestickRest.clone();
    const dir = rest.clone().sub(tip).normalize();
    return { ...base, tip: rest, normal: place.normal.clone(), dir, pitch: -1.4, lift: 0 };
  }
  // a left hand on the hi-hat points its stick out to it, or the hand would have to go back past its own shoulder
  // and a right hand far out to the right comes at its drum from outside, so the forearm stays clear of the ribs
  const from =
    hand === "L" && tip.x > 0.3 && tip.y < 1
      ? new Vector3(0.1, 0, -0.02)
      : hand === "R" && tip.x < -0.35
        ? new Vector3(tip.y < 0.8 ? -0.58 : -0.5, 0, -0.02)
        : elbow(hand);
  // the stick runs a little inward of the line from the elbow, so the forearm can follow it with an easy wrist
  const way = tip
    .clone()
    .sub(from)
    .setY(0)
    .normalize()
    .applyAxisAngle(new Vector3(0, 1, 0), hit.piece === "sticks" || (hand === "R" ? tip.x < -0.35 : tip.x > 0.35) ? 0 : hand === "R" ? TOE_R : TOE_L);
  // steeper where the hand would otherwise lie in the player's lap: the left hand on the floor tom, the right on the snare
  const low = (hand === "L" && hit.piece === "floor") || (hand === "R" && hit.piece === "snare");
  // a crash is met from below, the stick rising to its edge
  const down = hit.piece === "sticks" ? -0.05 : hit.piece === "crash" ? -0.28 : low ? 0.46 : 0.2;
  const dir = way.multiplyScalar(Math.cos(down)).setY(-Math.sin(down));
  return { ...base, tip, normal: place.normal.clone(), dir, pitch: 3.4, lift: 1 };
}

/** The keys of one hand through a piece; the left hand also holds its stick out to be struck while the right counts. */
export function handKeys(kit: Kit, hand: Hand, hits: readonly Played[]): HandKey[] {
  const keys = hits.filter((hit) => hit.limb === hand).map((hit) => handKey(kit, hand, hit));
  if (hand === "L")
    for (const hit of hits)
      if (hit.piece === "sticks") {
        const at = kit.pieces.sticks.point;
        const dir = new Vector3(-0.8, 0.02, 0.6).normalize();
        keys.push({
          at: hit.at,
          piece: "sticks",
          velocity: 0,
          tip: at
            .clone()
            .addScaledVector(dir, 0.08)
            .add(new Vector3(0, -0.012, 0)),
          normal: new Vector3(0, 1, 0),
          dir,
          pitch: 0,
          lift: 0,
          hold: true,
        });
      }
  return keys.sort((a, b) => a.at - b.at);
}

export function restKey(kit: Kit, hand: Hand): HandKey {
  return handKey(kit, hand, { at: 0, piece: hand === "R" ? "hat" : "snare", velocity: 0.3 });
}
const REST_HEIGHT = 0.085;
/** How high the tip is raised for a stroke of this velocity. */
export const strokeHeight = (velocity: number) => 0.075 + 0.2 * velocity;

/** The stick at time `t`. */
export function stickAt(keys: readonly HandKey[], rest: HandKey, t: number): StickPose {
  // the first key still ahead
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]!.at <= t) lo = mid + 1;
    else hi = mid;
  }
  const prev = keys[lo - 1],
    next = keys[lo];
  let a = prev ?? rest,
    b = next ?? rest,
    s = 1,
    h = REST_HEIGHT;
  const gap = prev && next ? next.at - prev.at : Infinity;
  const down = next ? Math.min(0.1, 0.55 * gap) : 0;
  const high = next ? (next.hold ? 0 : strokeHeight(next.velocity)) : REST_HEIGHT;
  let up = prev ? Math.min(0.12, 0.4 * gap) : 0;
  let bounce = prev ? (prev.hold ? 0 : Math.min(strokeHeight(prev.velocity) * 0.6, next ? high : 0.14)) : 0;
  // in a fast run there is no time to settle: the rebound is the next wind-up
  if (prev && next && gap - up - down < 0.12) {
    up = gap - down;
    bounce = high;
  }
  const travel = () => smooth((t - prev!.at - Math.min(up * 0.3, 0.03)) / (next!.at - down * 0.65 - prev!.at - Math.min(up * 0.3, 0.03)));
  if (next && t >= next.at - down) {
    // the fall: from rest at the top, fastest as it lands. A slow hand may still be arriving over the drum.
    a = prev ?? next;
    s = prev ? travel() : 1;
    const u = down > 0 ? (t - (next.at - down)) / down : 1;
    h = high * (1 - Math.pow(clamp(u), 2.2));
  } else if (prev && t < prev.at + up) {
    h = bounce * Math.sin((Math.PI / 2) * clamp((t - prev.at) / up));
    s = next ? travel() : 0;
    if (!next) b = a;
  } else if (next) {
    const from = prev ? prev.at + up : -Infinity,
      top = next.at - down,
      // with time to spare the hand settles first, and winds up only just before the stroke
      wind = Math.min(top - from, 0.32);
    s = prev ? travel() : smooth((t - (next.at - down - 0.55)) / 0.5);
    const settled = prev ? mix(bounce, REST_HEIGHT, smooth((t - from) / 0.3)) : REST_HEIGHT;
    h = mix(settled, high, smooth((t - (top - wind)) / wind));
  } else if (prev) {
    const u = smooth((t - prev.at - up - 0.35) / 0.9);
    a = prev;
    // a hand that ended far round to its own side stays there: going back would drag the arm across the body
    b = Math.abs(rest.tip.x - prev.tip.x) > 0.6 ? prev : rest;
    s = u;
    h = mix(bounce, REST_HEIGHT, u);
  }
  if (a.hold && b.hold) h = 0;
  const lift = mix(a.lift, b.lift, s);
  const tip = a.tip.clone().lerp(b.tip, s);
  const normal = a.normal.clone().lerp(b.normal, s).normalize();
  // a breath of movement between strokes, none near one
  const calm = Math.min(prev ? smooth((t - prev.at - 0.15) / 0.3) : 1, next ? smooth((next.at - t - 0.25) / 0.3) : 1);
  const breathe = calm * 0.008 * (1 + Math.sin(t * 2.4 + (rest.tip.x > 0 ? 1.7 : 0)));
  tip.addScaledVector(normal, (h + breathe) * lift);
  // travelling between pieces lifts over the hoops
  tip.y += Math.sin(Math.PI * s) * Math.min(0.07, a.tip.distanceTo(b.tip) * 0.2);
  // and a hand crossing the kit goes out round the front, clear of the player's chest
  tip.z += Math.sin(Math.PI * s) * Math.abs(a.tip.x - b.tip.x) * 0.16;
  // between the high crash and what stands under the hi-hat, the hand swings in past the edge of the hats
  if (Math.max(a.tip.x, b.tip.x) > 0.3) tip.x -= Math.sin(Math.PI * s) * Math.max(0, Math.abs(a.tip.y - b.tip.y) - 0.25) * 0.8;
  // leaving or reaching the rim, the left hand stays inside the hats too
  if (a.lift !== b.lift && !a.hold && !b.hold) tip.x -= Math.sin(Math.PI * s) * 0.06;
  const dir = a.dir.clone().lerp(b.dir, s).normalize();
  const pitch = mix(a.pitch, b.pitch, s);
  const elevation = Math.asin(dir.y) + Math.max(-0.45, Math.min(1.15, (h + breathe) * pitch));
  const flat = Math.hypot(dir.x, dir.z) || 1;
  dir.set((dir.x / flat) * Math.cos(elevation), Math.sin(elevation), (dir.z / flat) * Math.cos(elevation));
  return {
    tip,
    dir,
    grip: tip.clone().addScaledVector(dir, -GRIP_TO_TIP),
    piece: (next && t >= next.at - down - 0.3 ? next : (prev ?? next))?.piece ?? null,
  };
}

/** Right foot: 0 the plate is up and the beater drawn back, 1 the beater is on the head. */
export function kickAt(kicks: readonly { at: number; velocity: number }[], t: number): number {
  const REST = 0.45;
  let p = REST;
  for (let i = 0; i < kicks.length; i++) {
    const k = kicks[i]!,
      d = t - k.at;
    if (d >= 0 && d < 0.16) p = 1 - (1 - REST) * smooth(d / Math.min(0.09, (kicks[i + 1]?.at ?? Infinity) - k.at - 0.07 || 0.09));
    if (d < 0 && d > -0.24) {
      const since = k.at - (kicks[i - 1]?.at ?? -Infinity);
      const fall = Math.min(0.07, since * 0.5),
        back = 0.3 - 0.28 * k.velocity,
        wind = Math.min(0.17, since - fall - 0.02);
      if (d > -fall) p = mix(back, 1, Math.pow(1 + d / fall, 2));
      else if (wind > 0 && d > -fall - wind) p = mix(p, back, smooth((d + fall + wind) / wind));
    }
  }
  return p;
}

export interface Curve {
  at: number[];
  open: number[];
}

/** Left foot: the hi-hat's opening through a piece, as keyframes. */
export function hatCurve(hits: readonly { at: number; piece: PieceName }[]): Curve {
  const curve: Curve = { at: [], open: [] };
  let value = 0;
  const key = (at: number, open: number) => {
    const last = curve.at[curve.at.length - 1] ?? -Infinity;
    curve.at.push(Math.max(at, last));
    curve.open.push(open);
    value = open;
  };
  for (const hit of [...hits].sort((a, b) => a.at - b.at)) {
    if (hit.piece === "open") {
      key(hit.at - 0.11, value);
      key(hit.at - 0.02, 1);
    } else if (hit.piece === "hat" && value > 0) {
      key(hit.at - 0.09, value);
      key(hit.at - 0.02, 0);
    } else if (hit.piece === "pedal") {
      key(hit.at - 0.2, value);
      key(hit.at - 0.08, Math.max(value, 0.55));
      key(hit.at - 0.035, Math.max(value, 0.55));
      key(hit.at, 0);
    }
  }
  return curve;
}
export function hatAt(curve: Curve, t: number): number {
  let lo = 0,
    hi = curve.at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (curve.at[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  if (lo === curve.at.length) return curve.open[lo - 1]!;
  const t0 = curve.at[lo - 1]!,
    t1 = curve.at[lo]!;
  return mix(curve.open[lo - 1]!, curve.open[lo]!, smooth((t - t0) / (t1 - t0 || 1)));
}
