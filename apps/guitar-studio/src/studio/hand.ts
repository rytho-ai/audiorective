/**
 * The fretting hand as a few numbers: where its knuckles are, how long and how thick each finger is. `place()` finds how a hand
 * holds a set of strings: every pressing pad on its string, no finger through a neighbour or the neck, the wrist near straight.
 * All of it in metres in the guitar's own directions (see neck.ts: x to the bridge, y up across the strings, z out of the face).
 */
import type { Human, Side } from "@audiorective/glass-kit/human";
import * as THREE from "three";
import { behind, STRING_Z, stringY, UNIT } from "./neck";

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
}

export function measureHand(h: Pick<Human, "rest" | "restTail">, s: Side): HandShape {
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
  /** Metres the worst pressing pad is off, and the deepest any two fingers or the neck go into each other. */
  miss: number;
  deep: number;
  /** Radians between the forearm and the hand. */
  bend: number;
  /** 0 with the thumb behind the neck, 1 high up where the hand comes over the body. */
  over: number;
  x: Float64Array;
}

/** The neck, metres. */
const BOARD = 0.304 * UNIT,
  BACK = -0.3 * UNIT,
  EDGE = 2.91 * UNIT,
  TOP = 3.93 * UNIT,
  WIRE = STRING_Z * UNIT;

/** How far a point is from the neck, less than 0 inside it. */
function neckGap(y: number, z: number): number {
  const dy = Math.max(EDGE - y, y - TOP),
    dz = Math.max(BACK - z, z - BOARD);
  return dy > 0 && dz > 0 ? Math.hypot(dy, dz) : Math.max(dy, dz);
}

/** The same for a hand in front of the neck. */
const neckFront = (y: number, z: number) => {
  const dy = Math.max(EDGE - y, y - TOP),
    dz = z - BOARD;
  return dy > 0 && dz > 0 ? Math.hypot(dy, dz) : Math.max(dy, dz);
};

/** How far a point is from the guitar's body, less than 0 inside it. Its edge is round: it stands out a little half way through. */
function bodyGap(edge: readonly THREE.Vector2[], x: number, y: number, z: number, ahead: boolean): number {
  // a hand that comes over the body from the front has no way round behind it
  const dz = ahead ? z - 0.2 * UNIT : Math.max(-0.63 * UNIT - z, z - 0.2 * UNIT);
  if (dz > 0.06) return dz;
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
  const d = Math.sqrt(near) * (inside ? -1 : 1) - 0.1 * UNIT;
  return dz > 0 && d > 0 ? Math.hypot(dz, d) : Math.max(dz, d);
}

/** How a relaxed hand reaches the neck: found by trial on this guitar (see `place`). */
export const ease = {
  forward: [-0.1, 0.62, 0.72] as Three,
  palm: [-0.15, 0.72, -0.62] as Three,
  /** Which way the upper arm hangs: to his side, down, to the front. */
  elbow: [0.35, 0.9, 0.2] as Three,
  /** Middle of the knuckles below the string and in front of it, metres. */
  below: 0.05,
  front: 0.012,
  /** The same high up, where the body is in the way: the hand comes over it from the front. */
  over: {
    forward: [0.3, 0.9, 0] as Three,
    palm: [0, 0.05, -1] as Three,
    elbow: [0.55, 0.6, 0.6] as Three,
    below: 0.062,
    front: 0.03,
  },
};
const blend = (a: Three, b: Three, k: number) => a.map((v, i) => v + (b[i]! - v) * k) as Three;

/** Places along the forearm, from the wrist, and half its thickness there. */
const ARM = [
  [0, 0.022],
  [0.3, 0.029],
  [0.6, 0.038],
] as const;

const COUNT = 7;
const rot = (v: ArrayLike<number>, i: number, base: Float64Array, out: Float64Array) => {
  const x = v[i]!, y = v[i + 1]!, z = v[i + 2]!, a = Math.hypot(x, y, z), s = a > 1e-9 ? Math.sin(a) / a : 1, k = a > 1e-9 ? (1 - Math.cos(a)) / (a * a) : 0.5, c = Math.cos(a); // prettier-ignore
  const m = [c + k * x * x, k * x * y - s * z, k * x * z + s * y, k * x * y + s * z, c + k * y * y, k * y * z - s * x, k * x * z - s * y, k * y * z + s * x, c + k * z * z]; // prettier-ignore
  for (let r = 0; r < 3; r++)
    for (let q = 0; q < 3; q++) out[r * 3 + q] = m[r * 3]! * base[q]! + m[r * 3 + 1]! * base[3 + q]! + m[r * 3 + 2]! * base[6 + q]!;
};

/** Least squares with a numeric slope, damped: small problems, a few milliseconds. */
export function fit(x: Float64Array, residuals: (x: Float64Array, out: Float64Array) => number, step: number, rounds: number): number {
  const n = x.length,
    r = new Float64Array(160),
    r2 = new Float64Array(160);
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
 * it moves no further from it than it must.
 */
export function place(shape: HandShape, arm: Arm, pressed: readonly Press[], position: number, string: number, from?: Grip): Grip {
  const idle = [0, 1, 2, 3].filter((k) => !pressed.some((p) => p.finger === k));
  const free = pressed.filter((p) => p.x === undefined);
  const over = position > 10.5 ? 1 : 0;
  const base = frameOf(shape, blend(ease.forward, ease.over.forward, over), blend(ease.palm, ease.over.palm, over)),
    hang = blend(ease.elbow, ease.over.elbow, over);
  const warm = from?.over === over ? from : undefined;
  const nominal: Three = [
    (0.25 * [0, 1, 2, 3].reduce((s, k) => s + behind(position + k), 0) + 0.1) * UNIT,
    (0.55 * stringY(string) + 0.45 * 3.3) * UNIT - THREE.MathUtils.lerp(ease.below, ease.over.below, over),
    WIRE + THREE.MathUtils.lerp(ease.front, ease.over.front, over),
  ];
  // the knuckles (cm from where they would be), the turn, the elbow's swing, then a place in the fret or a curl for each finger
  const n = COUNT + free.length + idle.length * 3;
  const start = (from?: Grip) => {
    const x = new Float64Array(n);
    if (from) x.set(from.x.subarray(3, COUNT), 3);
    idle.forEach((k, i) => x.set(from?.curls[k] ?? [0.5, 0.8, 0], COUNT + free.length + 3 * i));
    return x;
  };
  const chains = shape.fingers.map((f) => new Chain(f));
  const curls: Curl[] = [0, 1, 2, 3].map(() => [0.5, 0.8, 0]);
  const goal: Three[] = [0, 1, 2, 3].map(() => [0, 0, 0]);
  const wrist: Three = [0, 0, 0],
    elbow: Three = [0, 0, 0],
    turn = new Float64Array(9);
  const { shoulder: S, upper, fore, down, outward, front } = arm;
  let miss = 0,
    deep = 0,
    bend = 0;
  const past = (v: number) => (v > 0 ? v : 0);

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
    if (warm) for (let c = 3; c < 6; c++) r[i++] = 0.8 * (x[c]! - warm.x[c]!);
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
    r[i++] = 6 * past(bend - 0.5 - 0.3 * over);
    // the root of the thumb: behind the front of the neck and near enough for the thumb to lie across its back
    const t = shape.thumb;
    const ty = wrist[1] + turn[3]! * t[0] + turn[4]! * t[1] + turn[5]! * t[2], tz = wrist[2] + turn[6]! * t[0] + turn[7]! * t[1] + turn[8]! * t[2]; // prettier-ignore
    const far = Math.hypot(ty - 3.4 * UNIT, tz + 0.31 * UNIT);
    r[i++] = 60 * past(far - 0.09) * (1 - over);
    r[i++] = 60 * past(0.06 - far) * (1 - over);
    r[i++] = 120 * past(tz + 0.004) * (1 - over);
    r[i++] = 250 * past(ty - (EDGE - 0.035)) * (1 - over);
    // the wrist and the forearm go round the body
    if (position > 6.5)
      for (const [w, thick] of ARM) {
        const gap = bodyGap(
          arm.body,
          wrist[0] + (elbow[0] - wrist[0]) * w,
          wrist[1] + (elbow[1] - wrist[1]) * w,
          wrist[2] + (elbow[2] - wrist[2]) * w,
          over > 0.5,
        );
        r[i++] = (over ? 500 : 250) * past(thick - gap);
      }

    // fingers that press
    pressed.forEach((p) => {
      const k = p.finger,
        f = shape.fingers[k]!,
        q = free.indexOf(p),
        u = q < 0 ? 0 : x[COUNT + q]!;
      const wide = (behind(p.fret) - behind(p.fret - 1)) * UNIT;
      const gx = p.x ?? behind(p.fret) * UNIT + u * 0.2 * wide,
        gy = stringY(p.string) * UNIT;
      goal[k] = [gx, gy, WIRE];
      // in the fret, not on the wire: between 0.12 and 0.75 of a fret behind it
      r[i++] = 0.25 * u;
      r[i++] = 12 * past(u - 0.75);
      r[i++] = 12 * past(-2.2 - u);
      const ex = gx - wrist[0], ey = gy - wrist[1], ez = WIRE - wrist[2]; // prettier-ignore
      const c = curls[k]!;
      const e = curlTo(
        f,
        turn[0]! * ex + turn[3]! * ey + turn[6]! * ez - f.root[0],
        turn[1]! * ex + turn[4]! * ey + turn[7]! * ez - f.root[1],
        turn[2]! * ex + turn[5]! * ey + turn[8]! * ez - f.root[2],
        c,
      );
      miss = Math.max(miss, e);
      r[i++] = 2500 * e;
      r[i++] = 60 * past(0.022 - lever);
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
        if (position > 6.5)
          r[i++] =
            (over ? 500 : 250) *
            past(
              0.02 -
                bodyGap(
                  arm.body,
                  wrist[0] + turn[0]! * hx + turn[1]! * hy + turn[2]! * hz,
                  wrist[1] + turn[3]! * hx + turn[4]! * hy + turn[5]! * hz,
                  wrist[2] + turn[6]! * hx + turn[7]! * hy + turn[8]! * hz,
                  over > 0.5,
                ),
            );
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
    // nor through the neck: over the board, and round its lower edge
    for (let k = 0; k < 4; k++) {
      const c = chains[k]!.at,
        t = shape.fingers[k]!.thick;
      for (let p = 0; p < 3; p++)
        for (const w of [0.5, 1]) {
          if (p === 2 && w === 1) continue;
          const into = t[p]! - neckGap(c[p]![1] + (c[p + 1]![1] - c[p]![1]) * w, c[p]![2] + (c[p + 1]![2] - c[p]![2]) * w);
          deep = Math.max(deep, into);
          r[i++] = 400 * past(into);
        }
    }
    return i;
  }

  let x = start(warm);
  const cost = fit(x, residuals, 1e-4, warm ? 14 : over ? 45 : 30);
  // over the body the elbow can be on either side of it: the better of three
  if (over > 0 && !warm) {
    let least = cost;
    for (const swing of [-0.7, 0.7]) {
      const other = start();
      other[6] = swing;
      const c = fit(other, residuals, 1e-4, 45);
      if (c < least) {
        x = other;
        least = c;
      }
    }
  }
  // from an awkward grip a fresh one may be better
  if (warm && cost > 1.2) {
    const fresh = start();
    if (fit(fresh, residuals, 1e-4, 30) < 0.8 * cost) x = fresh;
  }
  residuals(x, new Float64Array(160));
  const turned = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().set(turn[0]!, turn[1]!, turn[2]!, 0, turn[3]!, turn[4]!, turn[5]!, 0, turn[6]!, turn[7]!, turn[8]!, 0, 0, 0, 0, 1),
  );
  const opposite = 0.5 * (chains[0]!.pad[0] + chains[1]!.pad[0]);
  return {
    thumb: thumbOn(shape.thumb1, V(...wrist), turned, opposite, warm?.thumb, over ? arm.body : undefined),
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
    x,
  };
}

/**
 * Lays the thumb across the back of the neck, its pad flat on it about opposite `x`. Over the body there is no back of the neck to
 * hold: given the edge of the body, the thumb lies beside the hand in front of it.
 */
function thumbOn(
  shape: ThumbShape,
  wrist: THREE.Vector3,
  turn: THREE.Quaternion,
  x: number,
  from?: number[],
  body?: readonly THREE.Vector2[],
): number[] {
  const clear = (p: THREE.Vector3) => (body ? Math.min(neckFront(p.y, p.z), bodyGap(body, p.x, p.y, p.z, true)) : neckGap(p.y, p.z));
  const root = shape.root.clone().applyQuaternion(turn).add(wrist);
  const q = new THREE.Quaternion(),
    bend = new THREE.Quaternion(),
    euler = new THREE.Euler(),
    joints = [root, V(), V(), V()],
    pad = V(),
    middle = V();
  const past = (v: number) => (v > 0 ? v : 0);
  let best: Float64Array | undefined,
    least = Infinity;
  for (const start of [from, [-0.3, 1, -0.25, 0.9, 0.1], [-0.1, 0.6, -0.35, 0.5, 0], [0, 0, 0, 0.2, 0.1]]) {
    if (!start) continue;
    const a = Float64Array.from(start),
      cost = fit(a, lie, 1e-4, 18);
    // a thumb that lies well already moves no further than it must
    if (cost < least) {
      best = a;
      least = cost;
    }
    if (start === from && cost < 0.35) break;
  }
  return [...best!];

  function lie(a: Float64Array, r: Float64Array): number {
    let i = 0;
    q.copy(turn)
      .multiply(bend.setFromAxisAngle(shape.flex, 0.1))
      .multiply(bend.setFromEuler(euler.set(a[0]!, a[1]!, a[2]!, "YXZ")));
    joints[1]!.copy(shape.bones[0]).applyQuaternion(q).add(root);
    q.multiply(bend.setFromAxisAngle(shape.flex, a[3]!));
    joints[2]!.copy(shape.bones[1]).applyQuaternion(q).add(joints[1]!);
    const side = pad.copy(shape.pad).applyQuaternion(q);
    for (const w of [0.1, 0.5, 0.9]) {
      middle.lerpVectors(joints[1]!, joints[2]!, w).addScaledVector(side, 0.005);
      r[i++] = 400 * past(0.0115 - clear(middle));
    }
    q.multiply(bend.setFromAxisAngle(shape.flex, a[4]!));
    joints[3]!.copy(shape.bones[2]).applyQuaternion(q).add(joints[2]!);
    pad.copy(shape.pad).applyQuaternion(q);
    if (!body) r[i++] = 2 * past(0.97 - pad.z);
    for (const w of [0.35, 0.62, 0.9]) {
      middle.lerpVectors(joints[2]!, joints[3]!, w).addScaledVector(pad, w < 0.8 ? 0.0095 : 0.008);
      if (w === 0.62 && !body) {
        r[i++] = 700 * (middle.z - BACK);
        r[i++] = 60 * (middle.x - x);
        r[i++] = 90 * past(3.3 * UNIT - middle.y) + 60 * past(middle.y - 3.75 * UNIT);
      } else r[i++] = 400 * past(-clear(middle));
    }
    r[i++] = 0.3 * a[0]!;
    r[i++] = 0.3 * a[1]!;
    r[i++] = 0.3 * a[2]!;
    r[i++] = 0.5 * (a[3]! - 0.2);
    r[i++] = 0.5 * (a[4]! - 0.1);
    r[i++] = 8 * past(-0.1 - a[3]!) + 8 * past(-0.35 - a[4]!) + 8 * past(a[3]! - 1) + 8 * past(a[4]! - 0.8);
    return i;
  }
}

/** A finger on its string is exact, one in the air is calm. */
export const calm = (pad: THREE.Vector3) => 0.0022 + 0.5 * Math.min(0.012, Math.max(0, pad.z - WIRE - 0.0005));

/**
 * Keeps travelling fingers out of each other: the pads of fingers that are not on a string move aside until there is room, along the
 * neck and a little off it. Returns the function that does it for one instant.
 */
export function untangle(shape: HandShape) {
  const chains = shape.fingers.map((f) => new Chain(f));
  const curl: Curl = [0, 0, 0],
    m = new THREE.Matrix4(),
    turn = new Float64Array(9);
  return (wrist: THREE.Vector3, q: THREE.Quaternion, pads: THREE.Vector3[], down: readonly number[]) => {
    const e = m.makeRotationFromQuaternion(q).elements;
    turn.set([e[0]!, e[4]!, e[8]!, e[1]!, e[5]!, e[9]!, e[2]!, e[6]!, e[10]!]);
    const w = wrist.toArray();
    const bend = (k: number) => {
      const f = shape.fingers[k]!,
        x = pads[k]!.x - w[0],
        y = pads[k]!.y - w[1],
        z = pads[k]!.z - w[2];
      const local = [0, 1, 2].map((c) => turn[c]! * x + turn[3 + c]! * y + turn[6 + c]! * z - f.root[c]!) as Three;
      curlTo(f, ...local, curl, calm(pads[k]!));
      chains[k]!.bend(curl, w, turn);
    };
    for (let k = 0; k < 4; k++) bend(k);
    for (let pass = 0; pass < 4; pass++)
      for (let k = 0; k < 3; k++) {
        if (down[k] && down[k + 1]) continue;
        const a = chains[k]!.at,
          b = chains[k + 1]!.at,
          ta = shape.fingers[k]!.thick,
          tb = shape.fingers[k + 1]!.thick;
        let into = 0;
        for (let i = 0; i < 3; i++)
          for (let j = i ? i - 1 : 1; j < Math.min(3, i + 2); j++)
            into = Math.max(into, ta[i]! + tb[j]! - 0.0008 - apart(a[i]!, a[i + 1]!, b[j]!, b[j + 1]!));
        if (into <= 0) continue;
        const share = down[k] ? 0 : down[k + 1] ? 1 : 0.5;
        if (share) {
          pads[k]!.x -= 1.5 * share * into;
          bend(k);
        }
        if (share < 1) {
          pads[k + 1]!.x += 1.5 * (1 - share) * into;
          bend(k + 1);
        }
      }
  };
}
