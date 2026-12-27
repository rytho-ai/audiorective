/**
 * The fretting hand as a few numbers: where its knuckles are, how long and how thick each finger is. `place()` finds how a hand
 * holds a set of strings: every pressing pad on its string, no finger through a neighbour or the neck, the wrist near straight.
 * All of it in metres in the guitar's own directions (see neck.ts: x to the bridge, y up across the strings, z out of the face).
 */
import type { Human, Side } from "@audiorective/glass-kit/human";
import * as THREE from "three";
import {
  behind,
  BOARD_END,
  BOARD_Z,
  GUARD_Z,
  NECK_BACK,
  NECK_HIGH,
  NECK_LOW,
  NECK_PICKUP,
  neckBack,
  PICKUP_WIDE,
  PICKUP_Z,
  PRESS_Z,
  STRING_Z,
  stringY,
  UNIT,
} from "./neck";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const NAMES = ["index", "middle", "ring", "pinky"] as const;
type Three = [number, number, number];

/** One finger in its own frame: along the first bone, toward the palm, and the axis it curls about. */
interface FingerShape {
  root: Three;
  /** Columns: the finger's three directions in the hand. */
  basis: Three[];
  /** Length of the first bone, and the second bone and the pad from the joint before them. */
  a: number;
  b: Three;
  c: Three;
  tip: Three;
  /** The axis it swings sideways about. */
  out: Three;
  /** How thick it is beside other fingers, one for each bone. */
  thick: Three;
}
const THICK = [1, 1, 0.94, 0.79];

/** The thumb: its root, its three bones, the axis it curls about and the way its pad looks, all in the hand at rest. */
interface ThumbShape {
  root: THREE.Vector3;
  bones: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  flex: THREE.Vector3;
  pad: THREE.Vector3;
}

export interface HandShape {
  fingers: FingerShape[];
  thumb1: ThumbShape;
  /** From the wrist to the middle of the four knuckles, and to the root of the thumb. */
  knuckles: Three;
  thumb: Three;
  /** Where the fingers point and the palm looks at rest. */
  forward: Three;
  palm: Three;
  /** Points on the skin of the palm and back of the hand, from the wrist at rest: what of the hand can go into the wood. */
  skin: Three[];
}

/** Points spread over the skin that moves with the wrist alone, from the wrist. */
function handSkin(h: Pick<Human, "rest" | "meshes">, s: Side, count: number): Three[] {
  const mesh = h.meshes.skin!,
    { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const mine = new RegExp(`^(wrist|metacarpal\\d)\\.${s}$`),
    wrist = h.rest[`wrist.${s}`]!;
  const all: THREE.Vector3[] = [];
  for (let i = 0; i < position!.count; i++) {
    let weight = 0;
    for (let c = 0; c < 4; c++) if (mine.test(mesh.skeleton.bones[skinIndex!.getComponent(i, c)]!.name)) weight += skinWeight!.getComponent(i, c);
    if (weight > 0.45)
      all.push(
        V()
          .fromBufferAttribute(position as THREE.BufferAttribute, i)
          .sub(wrist),
      );
  }
  // each next one is the point farthest from all that are taken
  const far = all.map((p) => p.length()),
    out: Three[] = [];
  while (out.length < Math.min(count, all.length)) {
    const best = far.indexOf(Math.max(...far)),
      p = all[best]!;
    out.push(p.toArray() as Three);
    all.forEach((q, i) => (far[i] = Math.min(far[i]!, q.distanceTo(p))));
  }
  return out;
}

export function measureHand(h: Pick<Human, "rest" | "restTail" | "meshes">, s: Side): HandShape {
  const rest = (name: string) => h.rest[`${name}.${s}`]!,
    wrist = rest("wrist");
  const forward = rest("finger3-1").clone().sub(wrist).normalize();
  const palm = rest("finger2-1")
    .clone()
    .sub(rest("finger5-1"))
    .cross(forward)
    .multiplyScalar(s === "R" ? 1 : -1)
    .normalize();
  const across = rest("finger5-1").clone().sub(rest("finger2-1")).normalize();
  const middle = V();
  const fingers = NAMES.map((name, k) => {
    const n = k + 2;
    const a = rest(`finger${n}-2`)
        .clone()
        .sub(rest(`finger${n}-1`)),
      b = rest(`finger${n}-3`)
        .clone()
        .sub(rest(`finger${n}-2`)),
      c = h.restTail[`finger${n}-3.${s}`]!.clone().sub(rest(`finger${n}-3`));
    middle.addScaledVector(rest(`finger${n}-1`), 0.25);
    const e1 = a.clone().normalize(),
      e3 = e1.clone().cross(palm).normalize(),
      e2 = e3.clone().cross(e1);
    const away = name === "index" ? 1 : name === "middle" ? 0.2 : -1;
    const out = e1.clone().cross(across.clone().multiplyScalar(-away)).normalize();
    const own = (v: THREE.Vector3): Three => [v.dot(e1), v.dot(e2), v.dot(e3)];
    return {
      root: rest(`finger${n}-1`).clone().sub(wrist).toArray() as Three,
      basis: [e1, e2, e3].map((v) => v.toArray() as Three),
      a: a.length(),
      b: own(b),
      c: own(c.clone().multiplyScalar(0.72).addScaledVector(palm, 0.0065)),
      tip: own(c.clone().multiplyScalar(0.8).addScaledVector(palm, 0.0025)),
      out: own(out),
      thick: [0.0102, 0.0098, 0.0078].map((r) => r * THICK[k]!) as Three,
    };
  });
  const joint = [1, 2, 3].map((k) => rest(`finger1-${k}`)),
    end = h.restTail[`finger1-3.${s}`]!;
  const bones = [joint[1]!.clone().sub(joint[0]!), joint[2]!.clone().sub(joint[1]!), end.clone().sub(joint[2]!)] as ThumbShape["bones"];
  const thumb1: ThumbShape = {
    root: joint[0]!.clone().sub(wrist),
    bones,
    // the same axis the kit bends it about
    flex: bones[0].clone().normalize().cross(palm.clone().multiplyScalar(0.55).addScaledVector(across, 0.85)).normalize(),
    // the thumb is flat: its pad looks across the palm, not out of it
    pad: palm
      .clone()
      .cross(bones[2])
      .multiplyScalar(s === "R" ? 1 : -1)
      .normalize(),
  };
  return {
    fingers,
    thumb1,
    knuckles: middle.sub(wrist).toArray() as Three,
    thumb: rest("finger1-1").clone().sub(wrist).toArray() as Three,
    forward: forward.toArray() as Three,
    palm: palm.toArray() as Three,
    skin: handSkin(h, s, 90),
  };
}

/** Radians: at the knuckle, at the middle joint, sideways. The last joint follows the middle one. */
export type Curl = [mcp: number, pip: number, side: number];
const DIP = 0.62;

/** How far the last pad `curlTo` placed is from the axis its finger swings about: near 0 no swing moves it aside. */
let lever = 0;

/** Turns `v`, given in the finger's own frame, sideways about its root. */
function swing(f: FingerShape, side: number, x: number, y: number, z: number, out: Three): void {
  const [, oy, oz] = f.out,
    c = Math.cos(side),
    s = Math.sin(side),
    d = (y * oy + z * oz) * (1 - c);
  out[0] = x * c + (oy * z - oz * y) * s;
  out[1] = y * c + oz * x * s + oy * d;
  out[2] = z * c - oy * x * s + oz * d;
}

/**
 * Curls a finger until its pad is at (x, y, z), given in the hand from the finger's root: how far the two outer joints curl gives
 * the distance from the knuckle, then the knuckle turns that onto the point. In closed form, so a small move of the point is a
 * small move of the finger. `ease`, metres, is what a finger in the air may miss by to stay calm. Returns what is left, metres.
 */
export function curlTo(f: FingerShape, x: number, y: number, z: number, out: Curl, ease = 0.0022): number {
  const [e1, e2, e3] = f.basis as [Three, Three, Three];
  const tx = x * e1[0] + y * e1[1] + z * e1[2],
    ty = x * e2[0] + y * e2[1] + z * e2[2],
    tz = x * e3[0] + y * e3[1] + z * e3[2];
  const reach2 = tx * tx + ty * ty + tz * tz;
  let lo = 0.02,
    hi = 2.05,
    vx = 0,
    vy = 0;
  const vz = f.b[2] + f.c[2];
  const bent = (pip: number) => {
    const c1 = Math.cos(pip),
      s1 = Math.sin(pip),
      c2 = Math.cos(pip * (1 + DIP)),
      s2 = Math.sin(pip * (1 + DIP));
    vx = f.a + f.b[0] * c1 - f.b[1] * s1 + f.c[0] * c2 - f.c[1] * s2;
    vy = f.b[0] * s1 + f.b[1] * c1 + f.c[0] * s2 + f.c[1] * c2;
    return vx * vx + vy * vy + vz * vz;
  };
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bent(mid) > reach2) lo = mid;
    else hi = mid;
  }
  bent(lo);
  // sideways: turn until the point lies in the plane the finger curls in, softly, because under its own knuckle no turn helps
  const [, oy, oz] = f.out,
    lift = oz * (ty * oy + tz * oz),
    soft = ease * ease;
  lever = Math.hypot(tx, ty * oz - tz * oy);
  let side = 0;
  for (let i = 0; i < 12; i++) {
    const c = Math.cos(side),
      s = Math.sin(side),
      slope = -tz * s + oy * tx * c + lift * s,
      off = tz * c + oy * tx * s + lift * (1 - c) - vz;
    side = THREE.MathUtils.clamp(side - (off * slope + soft * side) / (slope * slope + soft), -0.6, 0.6);
  }
  const c = Math.cos(-side),
    s = Math.sin(-side),
    d = (ty * oy + tz * oz) * (1 - c);
  const ux = tx * c + (oy * tz - oz * ty) * s,
    uy = ty * c + oz * tx * s + oy * d,
    uz = tz * c - oy * tx * s + oz * d;
  const mcp = THREE.MathUtils.clamp(Math.atan2(vx * uy - vy * ux, vx * ux + vy * uy), -0.8, 1.65);
  out[0] = mcp;
  out[1] = lo;
  out[2] = side;
  const cm = Math.cos(mcp),
    sm = Math.sin(mcp);
  return Math.hypot(vx * cm - vy * sm - ux, vx * sm + vy * cm - uy, vz - uz);
}

/** The middle of a finger at its knuckle, two joints and tip, and its pad, in the guitar's directions. */
class Chain {
  readonly at = [0, 1, 2, 3].map(() => [0, 0, 0] as Three);
  readonly pad: Three = [0, 0, 0];
  private readonly t: Three = [0, 0, 0];
  constructor(private readonly f: FingerShape) {}
  bend(curl: Curl, wrist: ArrayLike<number>, turn: Float64Array): void {
    const { f, at, pad } = this,
      [mcp, pip, side] = curl;
    const c1 = Math.cos(mcp),
      s1 = Math.sin(mcp),
      c2 = Math.cos(mcp + pip),
      s2 = Math.sin(mcp + pip),
      c3 = Math.cos(mcp + pip * (1 + DIP)),
      s3 = Math.sin(mcp + pip * (1 + DIP));
    // the bone runs near the back of the finger; its middle lies a little toward the palm
    const x1 = f.a * c1,
      y1 = f.a * s1,
      x2 = x1 + f.b[0] * c2 - f.b[1] * s2,
      y2 = y1 + f.b[0] * s2 + f.b[1] * c2,
      z2 = f.b[2];
    this.put(side, -0.0058 * s1, 0.0058 * c1, 0, wrist, turn, at[0]!);
    this.put(side, x1 - 0.0055 * s2, y1 + 0.0055 * c2, 0, wrist, turn, at[1]!);
    this.put(side, x2 - 0.0042 * s3, y2 + 0.0042 * c3, z2, wrist, turn, at[2]!);
    this.put(side, x2 + f.tip[0] * c3 - f.tip[1] * s3, y2 + f.tip[0] * s3 + f.tip[1] * c3, z2 + f.tip[2], wrist, turn, at[3]!);
    this.put(side, x2 + f.c[0] * c3 - f.c[1] * s3, y2 + f.c[0] * s3 + f.c[1] * c3, z2 + f.c[2], wrist, turn, pad);
  }
  private put(side: number, x: number, y: number, z: number, w: ArrayLike<number>, r: Float64Array, out: Three): void {
    const { f, t } = this,
      [e1, e2, e3] = f.basis as [Three, Three, Three];
    swing(f, side, x, y, z, t);
    const hx = f.root[0] + e1[0] * t[0] + e2[0] * t[1] + e3[0] * t[2],
      hy = f.root[1] + e1[1] * t[0] + e2[1] * t[1] + e3[1] * t[2],
      hz = f.root[2] + e1[2] * t[0] + e2[2] * t[1] + e3[2] * t[2];
    out[0] = w[0]! + r[0]! * hx + r[1]! * hy + r[2]! * hz;
    out[1] = w[1]! + r[3]! * hx + r[4]! * hy + r[5]! * hz;
    out[2] = w[2]! + r[6]! * hx + r[7]! * hy + r[8]! * hz;
  }
}

/** How near the lines p1-q1 and p2-q2 come to each other. */
export function apart(p1: Three, q1: Three, p2: Three, q2: Three): number {
  const d1x = q1[0] - p1[0], d1y = q1[1] - p1[1], d1z = q1[2] - p1[2]; // prettier-ignore
  const d2x = q2[0] - p2[0], d2y = q2[1] - p2[1], d2z = q2[2] - p2[2]; // prettier-ignore
  const rx = p1[0] - p2[0], ry = p1[1] - p2[1], rz = p1[2] - p2[2]; // prettier-ignore
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz; // prettier-ignore
  const c = d1x * rx + d1y * ry + d1z * rz, b = d1x * d2x + d1y * d2y + d1z * d2z, m = a * e - b * b; // prettier-ignore
  let s = m > 1e-14 ? Math.min(1, Math.max(0, (b * f - c * e) / m)) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = Math.min(1, Math.max(0, -c / a));
  } else if (t > 1) {
    t = 1;
    s = Math.min(1, Math.max(0, (b - c) / a));
  }
  return Math.hypot(rx + d1x * s - d2x * t, ry + d1y * s - d2y * t, rz + d1z * s - d2z * t);
}

/** The arm the hand is on, in the guitar's directions: his shoulder, which way his down, his side and his front are; and the body of the guitar. */
export interface Arm {
  shoulder: THREE.Vector3;
  upper: number;
  fore: number;
  down: THREE.Vector3;
  outward: THREE.Vector3;
  front: THREE.Vector3;
  /** The edge of the guitar's body, metres. */
  body: readonly THREE.Vector2[];
}

export interface Press {
  /** 0 index to 3 little. */
  finger: number;
  string: number;
  fret: number;
  /** Where the pad already is along the string, for a finger that stays down. */
  x?: number;
}
/** A hand at rest on the strings, in the guitar's directions. */
export interface Grip {
  /** The thumb: three turns of its root (pitch, yaw, roll), then its middle and last joint. */
  thumb: number[];
  wrist: THREE.Vector3;
  turn: THREE.Quaternion;
  elbow: THREE.Vector3;
  /** All four pads, pressing or waiting, metres. */
  pads: THREE.Vector3[];
  down: boolean[];
  curls: Curl[];
  /** Metres the worst pressing pad is off, and the deepest any two fingers go into each other or into the wood. */
  miss: number;
  deep: number;
  /** Radians between the forearm and the hand. */
  bend: number;
  /** 0 with the thumb behind the neck, 1 high up where the hand comes over the body. */
  over: number;
  /** What the search was left with: less is better. */
  cost: number;
  x: Float64Array;
}

/** The neck and the strings, metres; `HELD` is how high the pad of a pressing finger is. */
const BOARD = BOARD_Z * UNIT,
  BACK = NECK_BACK * UNIT,
  EDGE = NECK_LOW * UNIT,
  TOP = NECK_HIGH * UNIT,
  WIRE = STRING_Z * UNIT,
  HELD = PRESS_Z * UNIT;
/** The faces of the body with the plate on it, and how far its rounded edge stands outside the outline (see guitar.ts). */
const BELLY = -0.63 * UNIT,
  FACE = GUARD_Z * UNIT,
  BEVEL = 0.12 * UNIT;

/** How far (x, y) is outside a closed line, less than 0 inside it. */
function outlineGap(edge: readonly { x: number; y: number }[], x: number, y: number): number {
  let near = Infinity,
    inside = false;
  for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
    const a = edge[i]!,
      b = edge[j]!,
      ex = b.x - a.x,
      ey = b.y - a.y,
      u = Math.min(1, Math.max(0, ((x - a.x) * ex + (y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    near = Math.min(near, (x - a.x - ex * u) ** 2 + (y - a.y - ey * u) ** 2);
    if (a.y > y !== b.y > y && x < (ex * (y - a.y)) / ey + a.x) inside = !inside;
  }
  return Math.sqrt(near) * (inside ? -1 : 1);
}

/** `outlineGap` on a grid, made once: a grip is searched with tens of thousands of points. Outside the grid it is `FAR`. */
const FAR = 0.06;
function field(edge: readonly { x: number; y: number }[], x0: number, y0: number, wide: number, high: number, step: number) {
  const columns = Math.ceil(wide / step) + 1,
    rows = Math.ceil(high / step) + 1,
    map = new Float32Array(columns * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) map[j * columns + i] = outlineGap(edge, x0 + i * step, y0 + j * step);
  return (x: number, y: number): number => {
    const u = (x - x0) / step,
      v = (y - y0) / step;
    if (!(u >= 0 && v >= 0 && u < columns - 1 && v < rows - 1)) return FAR;
    const i = Math.floor(u),
      j = Math.floor(v),
      at = j * columns + i,
      a = u - i,
      b = v - j;
    return (map[at]! * (1 - a) + map[at + 1]! * a) * (1 - b) + (map[at + columns]! * (1 - a) + map[at + columns + 1]! * a) * b;
  };
}
/** How far a point is from the neck, less than 0 inside it. */
const neckGap = field(
  [...neckBack, [NECK_HIGH, BOARD_Z] as const, [NECK_LOW, BOARD_Z] as const].map(([y, z]) => ({ x: y * UNIT, y: z * UNIT })),
  EDGE - FAR,
  BACK - FAR,
  TOP - EDGE + 2 * FAR,
  BOARD - BACK + 2 * FAR,
  0.001,
);
const bodies = new WeakMap<readonly THREE.Vector2[], ReturnType<typeof field>>();
/** The same for the body, on the side of the neck a hand can come to. */
function bodyGap(edge: readonly THREE.Vector2[], x: number, y: number, z: number): number {
  const dz = Math.max(BELLY - z, z - FACE);
  if (dz > FAR) return FAR;
  let found = bodies.get(edge);
  if (!found) bodies.set(edge, (found = field(edge, -4.8 * UNIT, -0.1 * UNIT, 8 * UNIT, 6.8 * UNIT, 0.0025)));
  const d = found(x, y) - BEVEL;
  return dz > 0 && d > 0 ? Math.hypot(dz, d) : Math.max(dz, d);
}
/** How far a point is from a box that is open downwards. */
function boxGap(x: number, y: number, z: number, x0: number, x1: number, y0: number, y1: number, top: number): number {
  const dx = Math.max(x0 - x, x - x1),
    dy = Math.max(y0 - y, y - y1),
    dz = z - top,
    most = Math.max(dx, dy, dz);
  return most <= 0 ? most : Math.hypot(Math.max(0, dx), Math.max(0, dy), Math.max(0, dz));
}

/** How far a point is from anything solid of the guitar: the neck with its board, which ends over the body, the body and the pickup. */
export function woodGap(edge: readonly THREE.Vector2[], x: number, y: number, z: number): number {
  const along = x - BOARD_END * UNIT,
    across = neckGap(y, z);
  const neck = along > 0 ? (across > 0 ? Math.hypot(along, across) : along) : across;
  const half = PICKUP_WIDE / 2;
  const pickup = boxGap(x, y, z, (NECK_PICKUP - half) * UNIT, (NECK_PICKUP + half) * UNIT, 2.61 * UNIT, 4.23 * UNIT, PICKUP_Z * UNIT);
  return Math.min(neck, pickup, bodyGap(edge, x, y, z));
}
/** The same with the strings: what does not press one may not reach through them. */
function stringGap(edge: readonly THREE.Vector2[], x: number, y: number, z: number): number {
  return Math.min(woodGap(edge, x, y, z), boxGap(x, y, z, -1, 1.2 * UNIT, stringY(5.2) * UNIT, stringY(-0.2) * UNIT, WIRE + 0.0008));
}

/** How a relaxed hand reaches the neck: found by trial on this guitar (see `place`). */
export const ease = {
  forward: [-0.1, 0.62, 0.72] as Three,
  palm: [-0.15, 0.72, -0.62] as Three,
  /** Which way the upper arm hangs: to his side, down, to the front. */
  elbow: [0.72, 0.68, 0.2] as Three,
  /** Middle of the knuckles below the string and in front of it, metres. */
  below: 0.05,
  front: 0.012,
  /** The same high up, where the body is in the way: the hand comes over it from the front. */
  over: {
    forward: [0.3, 0.9, 0] as Three,
    palm: [0, 0.05, -1] as Three,
    elbow: [0.45, 0.45, 0.8] as Three,
    below: 0.062,
    front: 0.046,
  },
};
const blend = (a: Three, b: Three, k: number) => a.map((v, i) => v + (b[i]! - v) * k) as Three;

/** Places along the forearm, from the wrist, and half its thickness there. */
const ARM = [
  [0, 0.025],
  [0.1, 0.027],
  [0.2, 0.029],
  [0.3, 0.032],
  [0.4, 0.035],
  [0.5, 0.0375],
  [0.6, 0.04],
  [0.8, 0.046],
] as const;

const COUNT = 7;
const rot = (v: ArrayLike<number>, i: number, base: Float64Array, out: Float64Array) => {
  const x = v[i]!, y = v[i + 1]!, z = v[i + 2]!, a = Math.hypot(x, y, z), s = a > 1e-9 ? Math.sin(a) / a : 1, k = a > 1e-9 ? (1 - Math.cos(a)) / (a * a) : 0.5, c = Math.cos(a); // prettier-ignore
  const m = [c + k * x * x, k * x * y - s * z, k * x * z + s * y, k * x * y + s * z, c + k * y * y, k * y * z - s * x, k * x * z - s * y, k * y * z + s * x, c + k * z * z]; // prettier-ignore
  for (let r = 0; r < 3; r++)
    for (let q = 0; q < 3; q++) out[r * 3 + q] = m[r * 3]! * base[q]! + m[r * 3 + 1]! * base[3 + q]! + m[r * 3 + 2]! * base[6 + q]!;
};

/** How strongly a grip over the body holds on to the one beside it. */
const TIE = 5;

/** Room for the residuals of one fit. */
const SIZE = 420;

/** Least squares with a numeric slope, damped: small problems, a few milliseconds. */
export function fit(x: Float64Array, residuals: (x: Float64Array, out: Float64Array) => number, step: number, rounds: number): number {
  const n = x.length,
    r = new Float64Array(SIZE),
    r2 = new Float64Array(SIZE);
  const m = residuals(x, r);
  const J = new Float64Array(m * n),
    A = new Float64Array(n * n),
    L = new Float64Array(n * n),
    g = new Float64Array(n),
    y = new Float64Array(n),
    next = new Float64Array(n);
  const sum = (v: Float64Array) => {
    let s = 0;
    for (let i = 0; i < m; i++) s += v[i]! * v[i]!;
    return s;
  };
  let cost = sum(r),
    damp = 0.01;
  for (let round = 0; round < rounds; round++) {
    for (let j = 0; j < n; j++) {
      const v = x[j]!;
      x[j] = v + step;
      residuals(x, r2);
      x[j] = v;
      for (let i = 0; i < m; i++) J[i * n + j] = (r2[i]! - r[i]!) / step;
    }
    A.fill(0);
    g.fill(0);
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) {
        const a = J[i * n + j]!;
        if (!a) continue;
        g[j] += a * r[i]!;
        for (let k = 0; k <= j; k++) A[j * n + k] += a * J[i * n + k]!;
      }
    let better = false;
    for (let tries = 0; tries < 6 && !better; tries++) {
      // Cholesky
      for (let j = 0; j < n; j++)
        for (let k = 0; k <= j; k++) {
          let s = A[j * n + k]! + (j === k ? damp * (A[j * n + j]! + 1e-3) : 0);
          for (let q = 0; q < k; q++) s -= L[j * n + q]! * L[k * n + q]!;
          L[j * n + k] = j === k ? Math.sqrt(Math.max(1e-12, s)) : s / L[k * n + k]!;
        }
      for (let j = 0; j < n; j++) {
        let s = -g[j]!;
        for (let k = 0; k < j; k++) s -= L[j * n + k]! * y[k]!;
        y[j] = s / L[j * n + j]!;
      }
      for (let j = n - 1; j >= 0; j--) {
        let s = y[j]!;
        for (let k = j + 1; k < n; k++) s -= L[k * n + j]! * y[k]!;
        y[j] = s / L[j * n + j]!;
      }
      for (let j = 0; j < n; j++) next[j] = x[j]! + y[j]!;
      residuals(next, r2);
      const now = sum(r2);
      if (now < cost) {
        better = true;
        x.set(next);
        r.set(r2);
        damp = Math.max(1e-5, damp * 0.2);
        if (cost - now < 1e-5 * cost) return now;
        cost = now;
      } else damp *= 8;
    }
    if (!better) break;
  }
  return cost;
}

/** The hand turned so that its fingers point along `forward` and its palm looks along `palm`, as rows of a matrix. */
function frameOf(shape: HandShape, forward: Three, palm: Three): Float64Array {
  const make = (a: Three, b: Three) => {
    const x = V(...a).normalize(),
      z = x
        .clone()
        .cross(V(...b))
        .normalize();
    return new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z);
  };
  const m = make(forward, palm).multiply(make(shape.forward, shape.palm).transpose()).elements;
  return Float64Array.from([m[0]!, m[4]!, m[8]!, m[1]!, m[5]!, m[9]!, m[2]!, m[6]!, m[10]!]);
}

/**
 * How the hand holds `pressed`, the hand standing at `position` (the fret under its index finger). `from` is the grip it comes from:
 * it moves no further from it than it must. Strings in `open` ring beside the fingers, which stand clear of them.
 * `tries` false looks no further than from `from`.
 */
export function place(
  shape: HandShape,
  arm: Arm,
  pressed: readonly Press[],
  position: number,
  string: number,
  from?: Grip,
  open: readonly number[] = [],
  tries = true,
): Grip {
  const idle = [0, 1, 2, 3].filter((k) => !pressed.some((p) => p.finger === k));
  const free = pressed.filter((p) => p.x === undefined);
  const over = position > 11.5 ? 1 : 0;
  const base = frameOf(shape, blend(ease.forward, ease.over.forward, over), blend(ease.palm, ease.over.palm, over)),
    hang = blend(ease.elbow, ease.over.elbow, over);
  const warm = from?.over === over && from.x.length ? from : undefined;
  const nominal: Three = [
    (0.25 * [0, 1, 2, 3].reduce((s, k) => s + behind(position + k), 0) + 0.1) * UNIT,
    (0.55 * stringY(string) + 0.45 * 3.3) * UNIT - THREE.MathUtils.lerp(ease.below, ease.over.below, over),
    WIRE + THREE.MathUtils.lerp(ease.front, ease.over.front, over),
  ];
  // the knuckles (cm from where they would be), the turn, the elbow's swing, then a place in the fret or a curl for each finger
  const n = COUNT + free.length + idle.length * 3 + (over ? 5 : 0);
  // behind the neck the thumb is found for the hand; in front of the body, where it is easily in the way, together with it
  const thumbAt = n - 5;
  const start = (from?: Grip) => {
    const x = new Float64Array(n);
    if (from) x.set(from.x.subarray(3, COUNT), 3);
    idle.forEach((k, i) => x.set(from?.curls[k] ?? [0.5, 0.8, 0], COUNT + free.length + 3 * i));
    if (over) x.set(from?.thumb ?? [0, 0, 0, 0.2, 0.1], thumbAt);
    return x;
  };
  const chains = shape.fingers.map((f) => new Chain(f));
  const curls: Curl[] = [0, 1, 2, 3].map(() => [0.5, 0.8, 0]);
  const goal: Three[] = [0, 1, 2, 3].map(() => [0, 0, 0]);
  const wrist: Three = [0, 0, 0],
    elbow: Three = [0, 0, 0],
    turn = new Float64Array(9);
  const turned = new THREE.Quaternion(),
    hand = V(),
    rows = new THREE.Matrix4();
  const settle = () => {
    hand.fromArray(wrist);
    turned.setFromRotationMatrix(
      rows.set(turn[0]!, turn[1]!, turn[2]!, 0, turn[3]!, turn[4]!, turn[5]!, 0, turn[6]!, turn[7]!, turn[8]!, 0, 0, 0, 0, 1),
    );
  };
  const thumb = thumbLies(shape.thumb1, over ? arm.body : undefined);
  const { shoulder: S, upper, fore, down, outward, front } = arm;
  let miss = 0,
    deep = 0,
    bend = 0;
  const past = (v: number) => (v > 0 ? v : 0);
  // the body begins past the middle of the neck: below that only the neck is near
  const wood = position > 6.5 ? (x: number, y: number, z: number) => woodGap(arm.body, x, y, z) : (_: number, y: number, z: number) => neckGap(y, z);
  // over the body the hand is in front of the strings, too
  const solid = over ? (x: number, y: number, z: number) => stringGap(arm.body, x, y, z) : wood;

  function residuals(x: Float64Array, r: Float64Array): number {
    let i = 0;
    miss = deep = 0;
    rot(x, 3, base, turn);
    const o = shape.knuckles;
    for (let c = 0; c < 3; c++) wrist[c] = nominal[c]! + 0.01 * x[c]! - (turn[c * 3]! * o[0] + turn[c * 3 + 1]! * o[1] + turn[c * 3 + 2]! * o[2]);
    // near where a relaxed hand would be
    r[i++] = 0.25 * x[0]!;
    r[i++] = 0.12 * x[1]!;
    r[i++] = 0.12 * x[2]!;
    r[i++] = 0.9 * x[3]!;
    r[i++] = 1.2 * x[4]!;
    r[i++] = 1.2 * x[5]!;
    if (warm) for (let c = 3; c < 6; c++) r[i++] = (over ? TIE : 0.8) * (x[c]! - warm.x[c]!);
    // over the body a slide goes from grip to grip, so all of the hand stays as it was
    if (warm && over) {
      for (let c = 0; c < 3; c++) r[i++] = 0.12 * TIE * (x[c]! - warm.x[c]!);
      for (let c = 0; c < 5; c++) r[i++] = 0.6 * TIE * (x[thumbAt + c]! - warm.thumb[c]!);
      idle.forEach((k, j) => [0, 1, 2].forEach((c) => (r[i++] = 0.3 * TIE * (x[COUNT + free.length + 3 * j + c]! - warm.curls[k]![c]!))));
    }
    // the arm: the elbow on its circle, hanging, and the wrist in line with the forearm
    const dx = wrist[0] - S.x, dy = wrist[1] - S.y, dz = wrist[2] - S.z, d = Math.hypot(dx, dy, dz); // prettier-ignore
    const full = 0.995 * (upper + fore),
      dd = Math.min(d, full);
    r[i++] = 300 * past(d - full);
    const nx = dx / d, ny = dy / d, nz = dz / d, mid = (upper * upper - fore * fore + dd * dd) / (2 * dd), hgt = Math.sqrt(past(upper * upper - mid * mid)); // prettier-ignore
    const dn = down.x * nx + down.y * ny + down.z * nz;
    let px = down.x - dn * nx, py = down.y - dn * ny, pz = down.z - dn * nz; // prettier-ignore
    const pl = Math.hypot(px, py, pz) || 1;
    px /= pl;
    py /= pl;
    pz /= pl;
    const qx = ny * pz - nz * py, qy = nz * px - nx * pz, qz = nx * py - ny * px, cs = Math.cos(x[6]!), sn = Math.sin(x[6]!); // prettier-ignore
    elbow[0] = S.x + nx * mid + hgt * (cs * px + sn * qx);
    elbow[1] = S.y + ny * mid + hgt * (cs * py + sn * qy);
    elbow[2] = S.z + nz * mid + hgt * (cs * pz + sn * qz);
    const ux = (elbow[0] - S.x) / upper, uy = (elbow[1] - S.y) / upper, uz = (elbow[2] - S.z) / upper; // prettier-ignore
    const side = ux * outward.x + uy * outward.y + uz * outward.z,
      low = ux * down.x + uy * down.y + uz * down.z,
      fwd = ux * front.x + uy * front.y + uz * front.z;
    r[i++] = 1.4 * (side - hang[0]);
    r[i++] = 1.0 * (low - hang[1]);
    r[i++] = 1.2 * (fwd - hang[2]);
    if (warm) {
      r[i++] = 9 * (elbow[0] - warm.elbow.x);
      r[i++] = 9 * (elbow[1] - warm.elbow.y);
      r[i++] = 9 * (elbow[2] - warm.elbow.z);
    }
    r[i++] = 8 * past(0.12 - side);
    r[i++] = 8 * past(-0.05 - fwd);
    // the forearm in the hand: bent toward the palm, and toward the little finger
    const fx = (wrist[0] - elbow[0]) / fore, fy = (wrist[1] - elbow[1]) / fore, fz = (wrist[2] - elbow[2]) / fore; // prettier-ignore
    const hx = turn[0]! * fx + turn[3]! * fy + turn[6]! * fz, hy = turn[1]! * fx + turn[4]! * fy + turn[7]! * fz, hz = turn[2]! * fx + turn[5]! * fy + turn[8]! * fz; // prettier-ignore
    const [ax, ay, az] = shape.forward,
      [bx, by, bz] = shape.palm;
    const straight = hx * ax + hy * ay + hz * az,
      flexed = hx * bx + hy * by + hz * bz,
      aside = hx * (ay * bz - az * by) + hy * (az * bx - ax * bz) + hz * (ax * by - ay * bx);
    r[i++] = 1.9 * flexed;
    r[i++] = 2.4 * aside;
    bend = Math.acos(Math.min(1, Math.max(-1, straight)));
    r[i++] = (over ? 40 : 24) * past(bend - (over ? 0.62 : 0.56));
    // the root of the thumb: behind the front of the neck and near enough for the thumb to lie across its back
    const t = shape.thumb;
    const ty = wrist[1] + turn[3]! * t[0] + turn[4]! * t[1] + turn[5]! * t[2], tz = wrist[2] + turn[6]! * t[0] + turn[7]! * t[1] + turn[8]! * t[2]; // prettier-ignore
    const far = Math.hypot(ty - 3.4 * UNIT, tz - BACK);
    r[i++] = 60 * past(far - 0.09) * (1 - over);
    r[i++] = 60 * past(0.06 - far) * (1 - over);
    r[i++] = 120 * past(tz - BACK - 0.013) * (1 - over);
    r[i++] = 250 * past(ty - (EDGE - 0.035)) * (1 - over);
    // the wrist and the forearm go round the wood
    for (const [w, thick] of ARM) {
      const gap = solid(wrist[0] + (elbow[0] - wrist[0]) * w, wrist[1] + (elbow[1] - wrist[1]) * w, wrist[2] + (elbow[2] - wrist[2]) * w);
      r[i++] = 1400 * past(thick + 0.0042 - gap);
    }
    // and so does the skin of the hand
    for (const [hx, hy, hz] of shape.skin)
      r[i++] =
        700 *
        past(
          0.0038 -
            solid(
              wrist[0] + turn[0]! * hx + turn[1]! * hy + turn[2]! * hz,
              wrist[1] + turn[3]! * hx + turn[4]! * hy + turn[5]! * hz,
              wrist[2] + turn[6]! * hx + turn[7]! * hy + turn[8]! * hz,
            ),
        );

    // fingers that press
    pressed.forEach((p) => {
      const k = p.finger,
        f = shape.fingers[k]!,
        q = free.indexOf(p),
        u = q < 0 ? 0 : x[COUNT + q]!;
      const wide = (behind(p.fret) - behind(p.fret - 1)) * UNIT;
      const gx = p.x ?? behind(p.fret) * UNIT + u * 0.2 * wide,
        // beside a string that rings the pad sits a little off the middle of its own, away from the other
        gy = stringY(p.string) * UNIT + 0.0024 * (Number(open.includes(p.string + 1)) - Number(open.includes(p.string - 1)));
      goal[k] = [gx, gy, HELD];
      // in the fret, not on the wire: between 0.12 and 0.75 of a fret behind it
      r[i++] = 0.25 * u;
      r[i++] = 12 * past(u - 0.75);
      r[i++] = 12 * past(-2.2 - u);
      const ex = gx - wrist[0], ey = gy - wrist[1], ez = HELD - wrist[2]; // prettier-ignore
      const c = curls[k]!;
      const e = curlTo(
        f,
        turn[0]! * ex + turn[3]! * ey + turn[6]! * ez - f.root[0],
        turn[1]! * ex + turn[4]! * ey + turn[7]! * ez - f.root[1],
        turn[2]! * ex + turn[5]! * ey + turn[8]! * ez - f.root[2],
        c,
      );
      miss = Math.max(miss, e);
      r[i++] = (over ? 5000 : 2500) * e;
      r[i++] = (over ? 250 : 60) * past(0.022 - lever);
      comfort(c, r);
    });
    // fingers that wait: curled as a hand curls, over the strings
    idle.forEach((k, j) => {
      const c = curls[k]!,
        at = COUNT + free.length + 3 * j;
      c[0] = x[at]!;
      c[1] = x[at + 1]!;
      c[2] = x[at + 2]!;
      comfort(c, r);
      r[i++] = 1.2 * c[2];
    });
    function comfort(c: Curl, r: Float64Array) {
      r[i++] = 0.45 * (c[0] - 0.55);
      r[i++] = 0.45 * (c[1] - 0.95);
      r[i++] = 0.9 * c[2];
      r[i++] = 14 * past(Math.abs(c[2]) - 0.3) + 10 * past(-0.35 - c[0]) + 10 * past(c[0] - 1.4) + 10 * past(c[1] - 1.75) + 10 * past(0.12 - c[1]);
    }
    for (let k = 0; k < 4; k++) chains[k]!.bend(curls[k]!, wrist, turn);
    for (const k of idle) {
      const p = chains[k]!.pad;
      r[i++] = 90 * (p[2] - (WIRE + 0.013));
      r[i++] = 200 * past(WIRE + 0.007 - p[2]);
      r[i++] = 60 * past(EDGE + 0.004 - p[1]);
      // side by side, over the strings that are played
      r[i++] = 45 * (p[1] - (0.6 * stringY(string) + 0.4 * 3.3 - 0.03 * k) * UNIT);
    }
    // no finger through its neighbour
    for (let k = 0; k < 3; k++) {
      const a = chains[k]!.at,
        b = chains[k + 1]!.at,
        ta = shape.fingers[k]!.thick,
        tb = shape.fingers[k + 1]!.thick;
      for (let p = 0; p < 3; p++)
        for (let q = Math.max(0, p - 1); q < Math.min(3, p + 2); q++) {
          if (!p && !q) continue;
          const into = ta[p]! + tb[q]! - apart(a[p]!, a[p + 1]!, b[q]!, b[q + 1]!);
          deep = Math.max(deep, into);
          r[i++] = 1500 * past(into + 0.0002);
        }
    }
    // the palm stays below the neck
    for (const k of [0, 2])
      for (const w of [0.6, 0.95]) {
        const f = shape.fingers[k]!.root,
          hx = f[0] * w + bx * 0.009,
          hy = f[1] * w + by * 0.009,
          hz = f[2] * w + bz * 0.009;
        r[i++] =
          300 *
          past(
            0.0175 -
              neckGap(
                wrist[1] + turn[3]! * hx + turn[4]! * hy + turn[5]! * hz, //
                wrist[2] + turn[6]! * hx + turn[7]! * hy + turn[8]! * hz,
              ),
          );
      }
    // no finger through the wood: over the board, and round its lower edge
    for (let k = 0; k < 4; k++) {
      const c = chains[k]!.at,
        t = shape.fingers[k]!.thick,
        gapOf = idle.includes(k) ? solid : wood;
      for (let p = 0; p < 3; p++)
        for (const w of [0.5, 1]) {
          // the flesh of a fingertip gives a little on the board
          const into =
            t[p]! -
            (p === 2 && w === 1 ? (over ? 0.0015 : 0.0022) : 0) -
            gapOf(c[p]![0] + (c[p + 1]![0] - c[p]![0]) * w, c[p]![1] + (c[p + 1]![1] - c[p]![1]) * w, c[p]![2] + (c[p + 1]![2] - c[p]![2]) * w);
          if (p < 2 || w < 1) deep = Math.max(deep, into);
          r[i++] = (p === 2 && w === 1 ? (over ? 1500 : 700) : 400) * past(into);
        }
      // and clear of the strings that ring open: seen along them, each is a point
      for (const s of open)
        for (const p of [1, 2]) {
          const a = c[p]!,
            b = c[p + 1]!,
            y = stringY(s) * UNIT,
            ey = b[1] - a[1],
            ez = b[2] - a[2],
            u = Math.min(1, Math.max(0, ((y - a[1]) * ey + (WIRE - a[2]) * ez) / (ey * ey + ez * ez || 1)));
          r[i++] = 1600 * past(t[p]! + 0.0012 - Math.hypot(a[1] + ey * u - y, a[2] + ez * u - WIRE));
        }
    }
    if (over) {
      settle();
      i = thumb(hand, turned, 0, x.subarray(thumbAt), r, i);
    }
    return i;
  }

  let x = start(warm);
  let cost = fit(x, residuals, 1e-4, warm ? 14 : over ? 45 : 30);
  /** Whether the wrist is bent too far, or something presses into the wood or a neighbour. */
  const awkward = (v: Float64Array) => {
    const r = new Float64Array(SIZE),
      n = residuals(v, r);
    return bend > 0.68 || r.subarray(0, n).some((e) => Math.abs(e) > 1.5);
  };
  if (!tries) {
    // as it is
  } else if (over) {
    // the elbow can be on either side of the body's edge, and the thumb open or closed: many are tried, once (see grips.json)
    for (const swing of [-0.7, 0, 0.7])
      for (const out of [0, 3])
        for (const open of [0, 1]) {
          const other = start();
          other[6] = swing;
          other[2] = out;
          if (open) other.set([-0.1, 0.6, -0.35, 0.5, 0], thumbAt);
          const c = fit(other, residuals, 1e-4, 45);
          if (c < (warm ? 0.7 : 1) * cost) {
            x = other;
            cost = c;
          }
        }
  } else if (warm && (cost > 1.2 || awkward(x))) {
    // from an awkward grip a fresh one may be better
    const other = start();
    if (fit(other, residuals, 1e-4, 30) < 0.8 * cost) x = other;
  }
  residuals(x, new Float64Array(SIZE));
  settle();
  const opposite = 0.5 * (chains[0]!.pad[0] + chains[1]!.pad[0]);
  return {
    thumb: over ? [...x.subarray(thumbAt)] : thumbOn(thumb, hand, turned, opposite, warm?.thumb),
    wrist: V(...wrist),
    turn: turned,
    elbow: V(...elbow),
    pads: chains.map((c, k) => (pressed.some((p) => p.finger === k) ? V(...goal[k]!) : V(...c.pad))),
    down: [0, 1, 2, 3].map((k) => pressed.some((p) => p.finger === k)),
    curls,
    miss,
    deep,
    bend,
    over,
    cost,
    x,
  };
}

type ThumbLies = (wrist: THREE.Vector3, turn: THREE.Quaternion, x: number, joints: Float64Array, r: Float64Array, i: number) => number;

/**
 * How badly a thumb lies, as residuals for `fit` from `i` on: across the back of the neck, its pad flat on it about opposite `x`. Over
 * the body there is no back of the neck to hold: given the edge of the body, the thumb rests on the guitar beside the hand, below the
 * strings.
 */
function thumbLies(shape: ThumbShape, body?: readonly THREE.Vector2[]): ThumbLies {
  const clear = (p: THREE.Vector3) => (body ? stringGap(body, p.x, p.y, p.z) : neckGap(p.y, p.z));
  const q = new THREE.Quaternion(),
    bend = new THREE.Quaternion(),
    euler = new THREE.Euler(),
    root = V(),
    one = V(),
    two = V(),
    end = V(),
    pad = V(),
    middle = V();
  const past = (v: number) => (v > 0 ? v : 0),
    firm = body ? 2 : 1;
  return (wrist, turn, x, a, r, i) => {
    root.copy(shape.root).applyQuaternion(turn).add(wrist);
    q.copy(turn)
      .multiply(bend.setFromAxisAngle(shape.flex, 0.1))
      .multiply(bend.setFromEuler(euler.set(a[0]!, a[1]!, a[2]!, "YXZ")));
    one.copy(shape.bones[0]).applyQuaternion(q).add(root);
    // the ball of the thumb
    for (const w of [0.3, 0.65, 1]) r[i++] = 700 * firm * past((w < 1 ? 0.0205 : 0.0152) - clear(middle.lerpVectors(root, one, w)));
    q.multiply(bend.setFromAxisAngle(shape.flex, a[3]!));
    two.copy(shape.bones[1]).applyQuaternion(q).add(one);
    pad.copy(shape.pad).applyQuaternion(q);
    for (const w of [0.1, 0.5, 0.9]) r[i++] = 800 * firm * past(0.0147 - clear(middle.lerpVectors(one, two, w).addScaledVector(pad, 0.005)));
    q.multiply(bend.setFromAxisAngle(shape.flex, a[4]!));
    end.copy(shape.bones[2]).applyQuaternion(q).add(two);
    pad.copy(shape.pad).applyQuaternion(q);
    if (!body) r[i++] = 2 * past(0.97 - pad.z);
    for (const w of [0.35, 0.62, 0.9]) {
      middle.lerpVectors(two, end, w).addScaledVector(pad, w < 0.8 ? 0.0095 : 0.008);
      if (w === 0.62 && body) {
        r[i++] = 60 * (clear(middle) - 0.0012);
        r[i++] = 200 * past(middle.y - (EDGE - 0.004));
      } else if (w === 0.62) {
        r[i++] = 700 * (clear(middle) - 0.0012);
        r[i++] = 60 * (middle.x - x);
        r[i++] = 90 * past(3.3 * UNIT - middle.y) + 60 * past(middle.y - 3.75 * UNIT);
      } else r[i++] = 700 * firm * past(0.0012 - clear(middle));
    }
    // the whole of the last bone, not only its pad
    for (const w of [0.35, 0.7, 1]) r[i++] = 800 * firm * past(0.0122 - clear(middle.lerpVectors(two, end, w)));
    r[i++] = 0.3 * a[0]!;
    r[i++] = 0.3 * a[1]!;
    r[i++] = 0.3 * a[2]!;
    r[i++] = 0.5 * (a[3]! - 0.2);
    r[i++] = 0.5 * (a[4]! - 0.1);
    r[i++] = 8 * past(-0.1 - a[3]!) + 8 * past(-0.35 - a[4]!) + 8 * past(a[3]! - 1) + 8 * past(a[4]! - 0.8);
    return i;
  };
}

/** Finds the joints of a thumb that lies well for a hand that is found already. */
function thumbOn(lies: ThumbLies, wrist: THREE.Vector3, turn: THREE.Quaternion, x: number, from?: number[]): number[] {
  let best: Float64Array | undefined,
    least = Infinity;
  for (const start of [from, [-0.3, 1, -0.25, 0.9, 0.1], [-0.1, 0.6, -0.35, 0.5, 0], [0, 0, 0, 0.2, 0.1]]) {
    if (!start) continue;
    const a = Float64Array.from(start),
      cost = fit(a, (joints, r) => lies(wrist, turn, x, joints, r, 0), 1e-4, 18);
    if (cost < least) {
      best = a;
      least = cost;
    }
    // a thumb that lies well already moves no further than it must
    if (start === from && cost < 0.35) break;
  }
  return [...best!];
}

/** What the fingers do at one instant: joint angles, and for those on a string the point their pad is at. See `Hands` in score.ts. */
export interface Fingers {
  wrist: THREE.Vector3;
  turn: THREE.Quaternion;
  pads: THREE.Vector3[];
  curls: Curl[];
  /** 0 in the air to 1 on its string. */
  down: number[];
}
/** The knuckle, the middle joint and sideways, radians. */
const LEAST: Curl = [-0.8, 0.02, -0.6],
  MOST: Curl = [1.65, 2.05, 0.6];

/**
 * Bends the fingers for one instant. A finger on its string is bent until its pad is there, exactly. One in the air goes from joint
 * angles to joint angles, not from place to place: a pad that passes under its own knuckle would swing the whole finger over. It is
 * only raised at the knuckle, to the height given for its pad, and moved aside where it would touch its neighbour.
 */
export function bendFingers(shape: HandShape) {
  const chains = shape.fingers.map((f) => new Chain(f)),
    m = new THREE.Matrix4(),
    turn = new Float64Array(9),
    held: Curl = [0, 0, 0];
  return ({ wrist, turn: q, pads, curls, down }: Fingers): void => {
    const e = m.makeRotationFromQuaternion(q).elements;
    turn.set([e[0]!, e[4]!, e[8]!, e[1]!, e[5]!, e[9]!, e[2]!, e[6]!, e[10]!]);
    const w = wrist.toArray();
    const bend = (k: number) => chains[k]!.bend(curls[k]!, w, turn);
    /** What a small turn of joint `j` of finger `k` does to coordinate `c` of its pad, metres a radian. */
    const slope = (k: number, j: 0 | 2, c: 0 | 2) => {
      const curl = curls[k]!,
        was = chains[k]!.pad[c];
      curl[j] += 1e-3;
      bend(k);
      const by = (chains[k]!.pad[c] - was) * 1e3;
      curl[j] -= 1e-3;
      bend(k);
      return by;
    };
    for (let k = 0; k < 4; k++) {
      const f = shape.fingers[k]!,
        curl = curls[k]!,
        on = down[k]!;
      bend(k);
      if (on < 1)
        for (let pass = 0; pass < 3; pass++) {
          // only up, and by no more than the finger can: which way is up must not turn over while it swings
          const lack = Math.max(0, pads[k]!.z - chains[k]!.pad[2]);
          curl[0] = Math.max(LEAST[0], curl[0] - Math.min(0.25, lack / Math.hypot(slope(k, 0, 2), 0.03)));
          bend(k);
        }
      if (on > 0) {
        const x = pads[k]!.x - w[0],
          y = pads[k]!.y - w[1],
          z = pads[k]!.z - w[2];
        const local = [0, 1, 2].map((c) => turn[c]! * x + turn[3 + c]! * y + turn[6 + c]! * z - f.root[c]!) as Three;
        curlTo(f, ...local, held);
        for (const j of [0, 1, 2] as const) curl[j] += (held[j] - curl[j]) * on;
        bend(k);
      }
    }
    for (let pass = 0; pass < 5; pass++)
      for (let k = 0; k < 3; k++) {
        if (down[k]! >= 1 && down[k + 1]! >= 1) continue;
        const a = chains[k]!.at,
          b = chains[k + 1]!.at,
          ta = shape.fingers[k]!.thick,
          tb = shape.fingers[k + 1]!.thick;
        let into = 0;
        for (let i = 0; i < 3; i++)
          for (let j = i ? i - 1 : 1; j < Math.min(3, i + 2); j++)
            into = Math.max(into, ta[i]! + tb[j]! - 0.0008 - apart(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!));
        if (into <= 0) continue;
        // the one in the air gives way: aside, away from the other
        const give = 1 - down[k]!,
          next = 1 - down[k + 1]!,
          all = give + next;
        for (const [n, share, way] of [
          [k, give / all, -1],
          [k + 1, next / all, 1],
        ] as const) {
          if (!share) continue;
          const by = slope(n, 2, 0);
          curls[n]![2] = THREE.MathUtils.clamp(curls[n]![2] + (way * share * into * by) / (by * by + 1e-3), LEAST[2], MOST[2]);
          bend(n);
        }
      }
    for (let k = 0; k < 4; k++) if (down[k]! < 1) pads[k]!.fromArray(chains[k]!.pad);
  };
}
