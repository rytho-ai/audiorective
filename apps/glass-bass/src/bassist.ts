/**
 * The glass bassist: a standing woman who holds the bass on its strap and plays it. `player.ts` says where the fretting and
 * plucking fingers are, in the bass's own space; everything here follows from that and from the plan. In a piece the whole
 * pose is a pure function of song time. Played by hand, it eases toward what the hands were just asked to do.
 *
 * A pose is worked out from the hips outwards: the bass moves with the hips, the legs stand under them, each wrist is put
 * where the knuckles need to be, and every finger pad is then bent onto its point.
 */
import * as THREE from "three";
import { FINGERS, type Human, type Finger, type Side } from "../../glass-kit/src/human";
import { fretPoint, stringY, stringZ, PLUCK_X, type Bass } from "./bass";
import { departs, EARLY, type Plan, type Planned } from "./score";
import type { PlayerState } from "./player";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (u: number) => {
  const v = clamp(u, 0, 1);
  return v * v * v * (v * (6 * v - 15) + 10);
};
/** 0 before `from`, 1 between `up` and `down`, 0 after `to`, smoothly. */
const bump = (t: number, from: number, up: number, down: number, to: number) =>
  smooth((t - from) / (up - from)) * (1 - smooth((t - down) / (to - down)));

/** Where the bass hangs on her: the bridge saddles, the neck rising to her left, the face tipped a little up. */
export const bassMount = { position: V(-0.215, 0.89, 0.224), rotation: new THREE.Euler(-0.05, -0.11, 0.48, "ZYX") };

const FRETTING: readonly Finger[] = ["index", "middle", "ring", "pinky"];

/** The measured shape of both hands on this bass, found by trial against the finger residuals. */
export const tune = {
  /** The knuckle of the sounding finger below its string and in front of the bass. */
  under: -0.041,
  front: 0.0398,
  /** How much farther out the hand comes when a knuckle has to rise toward a far string. */
  rise: 0.215,
  /** Where the thumb presses the back of the neck: along it from the middle finger, and across it. */
  thumb: [-0.008, -0.017],
  follow: 0.77,
  /** Which way the fretting fingers point and the palm faces, in the bass's space. */
  fingersL: [0.402, 0.388, 0.496],
  palmL: [0.013, 1.374, -0.753],
  /** The plucking knuckles: along the strings, above the string and in front. */
  right: [0.172, 0.052, 0.056],
  fingersR: [0.354, -1.34, 0.47],
  palmR: [-0.717, -0.033, -0.594],
  /** Where the plucking arm's elbow leans. */
  elbowR: [-0.41, 0.48, -0.32],
  /** Where the plucking thumb anchors while the thick string is played: the thumb rest beside it. */
  thumbRest: [0.19, 0.044, 0.021],
  /** The idle ring and little fingers of the plucking hand: knuckle and middle joint. */
  ringR: [0.45, 0.65],
  pinkyR: [0.6, 0.4],
  /** What the plucking knuckles add, up and out, by the time they reach the thinnest string: it lifts the forearm clear. */
  thin: [0.004, -0.002],
};
/** Each fretting knuckle from the middle of the four: along the neck, across it, out of it. */
const KNUCKLE = [
  [0.03, 0.007, 0.002],
  [0.007, 0.003, 0.005],
  [-0.011, -0.002, 0.001],
  [-0.027, -0.006, -0.008],
];

/** Everything about one instant that the body needs. Hand points are in the bass's space. */
export interface Frame {
  /** The four fretting pads, index first. */
  fingers: THREE.Vector3[];
  /** The middle of the fretting knuckles. */
  left: THREE.Vector3;
  /** The same a moment before: the elbow comes after the hand. */
  elbow: THREE.Vector3;
  /** 1 while a fretting finger presses. */
  press: number;
  /** Vibrato of the fretting wrist, metres along the neck. */
  vibrato: number;
  /** The index and middle plucking pads. */
  pads: THREE.Vector3[];
  /** Which of them plucks. */
  plucking: number;
  /** The middle of the plucking knuckles, and the plucking thumb's pad. */
  right: THREE.Vector3;
  thumb: THREE.Vector3;
  /** -1 to 1, weight from one foot to the other. */
  sway: number;
  nod: number;
  /** 0 the tapping toe is on the floor (on the beat), 1 it is up. */
  tap: number;
  /** 0 to 1, the neck coming up into a long note. */
  rise: number;
  /** 0 looking out, 1 watching the fretting hand. */
  look: number;
  /** 0 open eyes to 1 closed. */
  lids: number;
  breath: number;
  /** 0 to 1, the slow piece. */
  inward: number;
  /** Seconds, for the small movements that never stop. */
  life: number;
}

const blank = (): Frame => ({
  fingers: [V(), V(), V(), V()],
  left: V(),
  elbow: V(),
  press: 0,
  vibrato: 0,
  pads: [V(), V()],
  plucking: 0,
  right: V(),
  thumb: V(),
  sway: 0,
  nod: 0,
  tap: 0,
  rise: 0,
  look: 0,
  lids: 0,
  breath: 0,
  inward: 0,
  life: 0,
});

const home = V();
/** Where finger `k` (0 index) waits or presses while note `n` is the hand's business. */
function fingerHome(n: Planned, k: number, out = V()): THREE.Vector3 {
  const fret = Math.min(20, n.position + k);
  if (n.fret && k === n.finger - 1) return fretPoint(n.string, n.fret, out);
  fretPoint(n.string, fret, out);
  // lower fingers lie on the sounding string behind it; the others hover over their own frets
  if (n.fret && k < n.finger - 1) out.z += 0.0012;
  else {
    // a short finger does not stretch to its fret far down the neck: it waits where it naturally falls
    const root = knuckles(n.string, n.fret, n.finger, n.position, home).x + KNUCKLE[k]![0]!;
    out.x = clamp(out.x, root - 0.016, root + 0.016);
    out.y = stringY(n.string, out.x);
    out.z = stringZ(out.x) + 0.0075;
  }
  return out;
}

/** The middle of the knuckles for a hand at `position` whose finger `finger` (1..4, 0 none) is on `string`. */
function knuckles(string: number, fret: number, finger: number, position: number, out = V()): THREE.Vector3 {
  let centre = 0;
  for (let k = 0; k < 4; k++) centre += fretPoint(string, Math.min(20, position + k)).x / 4;
  const x0 = centre - 0.004;
  // across the neck the hand reaches up for the thick strings and drops for the thin ones
  const y0 = tune.under + 0.55 * stringY(string, x0) - 0.004;
  if (!finger || !fret) return out.set(x0, y0, tune.front);
  const [dx, dy, dz] = KNUCKLE[finger - 1]!;
  const p = fretPoint(string, fret);
  const y = lerp(y0, p.y + tune.under - dy!, tune.follow);
  return out.set(lerp(x0, p.x - dx!, tune.follow), y, tune.front - dz! * tune.follow + tune.rise * Math.max(0, y + 0.048));
}

/** The pads at the end of a note, as the finger eases off it. */
const eased = (n: Planned, until: number) => 0.0035 * smooth((until - n.end) / 0.15);

export function songFrame(plan: Plan, t: number, state: PlayerState, life: number, out = blank()): Frame {
  const notes = plan.notes;
  let i = 0;
  while (i + 1 < notes.length && t >= departs(notes, i + 1)) i++;
  const n = notes[i]!;
  const prev = notes[i - 1];
  const from = i ? departs(notes, i) : -1;
  const u = i ? clamp((t - from) / Math.max(0.01, n.at - EARLY - from), 0, 1) : 1;
  const k_ = smooth(u);
  const a = V(),
    b = V();
  for (let k = 0; k < 4; k++) {
    const to = out.fingers[k]!;
    const mine = !!n.fret && k === n.finger - 1;
    if (mine && (u >= 1 || n.slide || i === 0)) {
      to.copy(state.fretting.point);
      continue;
    }
    fingerHome(n, k, b);
    if (!prev) {
      to.copy(b);
      continue;
    }
    fingerHome(prev, k, a);
    if (prev.fret && k <= prev.finger - 1) a.z += eased(prev, from);
    to.lerpVectors(a, b, k_);
    const d = a.distanceTo(b);
    if (!n.slide && d > 0.004) to.z += Math.min(0.009, d * 0.4) * Math.sin(Math.PI * u) ** 2;
  }

  // the hand: a smooth path from where one note wants it to where the next does
  const handAt = (time: number, into: THREE.Vector3) => {
    let j = 0;
    while (j + 1 < notes.length && time >= departs(notes, j + 1)) j++;
    const m = notes[j]!;
    const p = notes[j - 1];
    knuckles(m.string, m.fret, m.finger, m.position, into);
    if (p) {
      const start = departs(notes, j);
      const w = smooth((time - start) / Math.max(0.01, m.at - EARLY - start));
      knuckles(p.string, p.fret, p.finger, p.position, a);
      const far = a.distanceTo(into);
      into.lerpVectors(a, into, w);
      // the hand comes off the neck a little to travel
      if (!m.slide) into.z += Math.min(0.01, far * 0.25) * Math.sin(Math.PI * w) ** 2;
    }
    return into;
  };
  handAt(t, out.left);
  handAt(t - 0.07, out.elbow)
    .add(handAt(t + 0.05, b))
    .multiplyScalar(0.5);
  out.press = state.fretting.down ? 1 : 0;

  // vibrato on a long note, once it has settled
  out.vibrato = 0;
  for (const m of [prev, n])
    if (m && m.fret && m.length > 0.55)
      out.vibrato += 0.0028 * bump(t, m.at + 0.18, m.at + 0.34, m.end - 0.15, m.end) * Math.sin((t - m.at) * Math.PI * 2 * 5.3);

  // the plucking hand crosses the strings with the notes
  const plucks = notes.filter((x) => x.pluck !== null);
  let j = plucks.findIndex((x) => x.at > t);
  if (j < 0) j = plucks.length;
  const last = plucks[j - 1] ?? plucks[0]!;
  const next = plucks[j] ?? last;
  const move = smooth((t - last.at - 0.015) / Math.max(0.05, Math.min(0.2, next.at - last.at - 0.05)));
  const y = lerp(stringY(last.string, PLUCK_X), stringY(next.string, PLUCK_X), move);
  plucking(y, out);
  out.pads[0]!.copy(state.plucking.pads[0]);
  out.pads[1]!.copy(state.plucking.pads[1]);
  out.plucking = state.plucking.finger;

  // the body
  const beat = (t * plan.bpm) / 60;
  const inward = plan.piece.id === "lantern" ? 1 : 0;
  const first = notes[0]!.at,
    end = notes[notes.length - 1]!.end;
  const going = bump(t, first - 1.2, first, end, end + 1.2);
  out.inward = inward;
  out.sway = Math.sin((Math.PI * beat) / (inward ? 4 : 2)) * (inward ? 0.75 : 1) * going;
  // the head drops on the beat, a little heavier on two and four
  const phase = beat - Math.floor(beat);
  const weight = 0.8 - 0.2 * Math.cos(Math.PI * beat);
  out.nod = going * weight * Math.exp(-((Math.min(phase, 1 - phase) / 0.22) ** 2)) * (inward ? 0.6 : 1);
  // the left toe lifts between beats and lands on each one
  out.tap = going * Math.sin(Math.PI * phase) ** 2 * (inward ? 0.6 : 1);
  // the neck comes up into a long note and settles again
  let rise = 0;
  for (const x of notes)
    if (x.length > 0.6)
      rise = Math.max(rise, Math.min(1, x.length / 1.1) * bump(t, x.at - 0.35, x.at + 0.12, x.at + x.length * 0.55, x.at + x.length + 0.45));
  out.rise = rise;

  // the eyes go to the fretting hand before it travels, and at the start of a phrase
  let look = 0;
  for (let m = 0; m < notes.length; m++) {
    const x = notes[m]!,
      p = notes[m - 1];
    const shift = p ? Math.abs(x.position - p.position) : 2;
    const phrase = !p || x.at - p.at > 1.4;
    const crosses = p && p.string !== x.string && x.fret > 0;
    const amount = shift ? Math.min(1, 0.55 + shift * 0.2) : phrase ? 0.75 : crosses && m % 3 === 0 ? 0.55 : 0;
    if (amount) look = Math.max(look, amount * bump(t, x.at - 0.85, x.at - 0.3, x.at + 0.08, x.at + 0.65));
  }
  out.look = look;

  // long notes close the eyes
  let shut = 0;
  for (const x of notes)
    if (x.length > (inward ? 0.75 : 0.95)) shut = Math.max(shut, bump(t, x.at + 0.12, x.at + 0.45, x.at + x.length - 0.2, x.at + x.length + 0.15));
  shut = Math.max(shut, bump(t, end - 0.5, end, end + 0.8, end + 1.6));
  out.lids = Math.max(inward * (0.22 + 0.14 * Math.sin(life * 0.71)), shut * (1 - look));
  out.life = life;
  out.breath = 0.5 + 0.5 * Math.sin((life * Math.PI * 2) / (inward ? 5.2 : 4.1));
  return out;
}

/** The plucking hand's knuckles and thumb when it plays the string at height `y`. */
function plucking(y: number, out: Frame): void {
  const thin = clamp((stringY(1, PLUCK_X) - y) / (stringY(1, PLUCK_X) - stringY(3, PLUCK_X)), 0, 1);
  out.right.set(tune.right[0]!, tune.right[1]! + 0.85 * (y - 0.01) + tune.thin[0]! * thin, tune.right[2]! + tune.thin[1]! * thin);
  // the thumb sits on the neck pickup; when the thin strings are played it rests on the thickest one
  const onString = smooth((stringY(1, PLUCK_X) - y) / 0.014);
  const [x, restY, restZ] = tune.thumbRest as [number, number, number];
  out.thumb.set(x, lerp(restY, stringY(0, x) + 0.001, onString), lerp(restZ, stringZ(x) + 0.0015, onString));
}

/** Closed lids from blinking: a quick blink every few seconds, never quite regularly. */
function blink(life: number): number {
  let shut = 0;
  const k = Math.floor(life / 3.4);
  for (const i of [k - 1, k, k + 1]) {
    const at = i * 3.4 + 1.1 + 0.9 * Math.sin(i * 12.9898);
    shut = Math.max(shut, 1 - Math.abs(life - at) / 0.09);
  }
  return Math.max(0, shut);
}

export interface Report {
  /** Metres left between the sounding fretting pad and its point; null when no finger presses. */
  fret: number | null;
  /** The same for the plucking pad and its point. */
  pluck: number;
  /** How far the arms and legs fall short, metres. */
  reach: number;
  thumbs: [number, number];
}

/** A strap: a flat band through points that lie on her shirt. */
class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly position: Float32Array;
  constructor(
    private readonly count: number,
    material: THREE.Material,
  ) {
    const geometry = new THREE.BufferGeometry();
    this.position = new Float32Array(count * 4 * 3);
    geometry.setAttribute("position", new THREE.BufferAttribute(this.position, 3));
    const index: number[] = [];
    for (let i = 0; i < count - 1; i++)
      for (let j = 0; j < 4; j++) {
        const a = i * 4 + j,
          b = i * 4 + ((j + 1) % 4);
        index.push(a, b, a + 4, b, b + 4, a + 4);
      }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }
  readonly points: THREE.Vector3[] = [];
  set(through: THREE.Vector3[], outward: THREE.Vector3[]) {
    const curve = new THREE.CatmullRomCurve3(through, false, "centripetal");
    const t = V(),
      w = V(),
      n = V();
    for (let i = 0; i < this.count; i++) {
      const u = i / (this.count - 1);
      const p = (this.points[i] ??= V());
      curve.getPoint(u, p);
      curve.getTangent(u, t);
      const s = u * (through.length - 1),
        k = Math.min(through.length - 2, Math.floor(s));
      n.lerpVectors(outward[k]!, outward[k + 1]!, s - k);
      n.addScaledVector(t, -n.dot(t)).normalize();
      w.crossVectors(t, n).multiplyScalar(0.021);
      n.multiplyScalar(0.0022);
      [p.clone().add(w).add(n), p.clone().sub(w).add(n), p.clone().sub(w).sub(n), p.clone().add(w).sub(n)].forEach((c, j) =>
        c.toArray(this.position, (i * 4 + j) * 3),
      );
    }
    this.mesh.geometry.attributes.position!.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}

/** Where the strap crosses her, in the resting body: a point near it and the side of the body it lies on. */
const STRAP: [number, number, number, "side" | "back" | "top" | "front"][] = [
  [-0.17, 0.95, 0.04, "side"],
  [-0.13, 0.985, -0.05, "back"],
  [-0.085, 1.045, -0.05, "back"],
  [-0.035, 1.11, -0.05, "back"],
  [0.015, 1.175, -0.05, "back"],
  [0.06, 1.245, -0.05, "back"],
  [0.095, 1.315, -0.05, "back"],
  [0.108, 1.39, -0.035, "top"],
  [0.11, 1.4, 0.005, "top"],
  [0.108, 1.38, 0.05, "top"],
  [0.1, 1.33, 0.1, "front"],
  [0.09, 1.28, 0.12, "front"],
];

export function createBassist(human: Human, bass: Pick<Bass, "group"> & Partial<Pick<Bass, "strapButtons">>) {
  const group = new THREE.Group();
  group.name = "bassist";
  const buttons = bass.strapButtons ?? [V(0.372, 0.128, -0.022), V(-0.113, 0.01, -0.022)];
  const leather = new THREE.MeshStandardMaterial({ color: 0x4a2a18, roughness: 0.6, side: THREE.DoubleSide });
  const strap = new Ribbon(72, leather);
  group.add(strap.mesh);

  // the vertices of the shirt the strap lies on
  const shirt = human.meshes.shirt!;
  const at = shirt.geometry.attributes.position!;
  const anchors = STRAP.map(([x, y, z, side]) => {
    const out = side === "back" ? V(0, 0, -1) : side === "front" ? V(0, 0, 1) : side === "top" ? V(0, 1, 0) : V(-1, 0, 0);
    const axis = side === "side" ? 0 : side === "top" ? 1 : 2;
    let best = 0,
      score = -Infinity;
    for (let i = 0; i < at.count; i++) {
      const p = [at.getX(i), at.getY(i), at.getZ(i)];
      const off = [x, y, z].reduce((s, v, k) => (k === axis ? s : s + (p[k]! - v) ** 2), 0);
      if (off > 0.022 ** 2 || (side === "side" && p[0]! < -0.215)) continue;
      const reach = p[axis]! * (side === "back" || side === "side" ? -1 : 1) - Math.sqrt(off) * 0.6;
      if (reach > score) ((score = reach), (best = i));
    }
    return { index: best, out, lift: side === "top" ? 0.007 : 0.008 };
  });

  const toWorld = (p: THREE.Vector3) => p.clone().applyMatrix4(bass.group.matrixWorld);
  const dir = (x: number, y: number, z: number) => V(x, y, z).normalize().applyQuaternion(bass.group.quaternion);
  const report: Report = { fret: null, pluck: 0, reach: 0, thumbs: [0, 0] };

  const offsets = new Map<Side, THREE.Vector3>();
  /** From the wrist to the middle of the four knuckles, in the resting hand. */
  const toKnuckles = (s: Side) => {
    let o = offsets.get(s);
    if (!o) {
      o = V();
      for (const f of s === "L" ? [2, 3, 4, 5] : [2, 3]) o.add(human.rest[`finger${f}-1.${s}`]!);
      o.multiplyScalar(s === "L" ? 0.25 : 0.5).sub(human.rest[`wrist.${s}`]!);
      offsets.set(s, o);
    }
    return o;
  };

  /** The thumb bends at its root, which `touch` cannot do: find the turn that brings its pad to `point`. */
  function thumbTo(s: Side, point: THREE.Vector3): number {
    const x = [0, 0, 0, 0.35];
    const lo = [-1.1, -1.1, -1.1, 0],
      hi = [1.1, 1.1, 1.1, 1.2];
    const put = () => {
      human.finger(s, "thumb", { mcp: 0.1, pip: x[3]!, dip: x[3]! * 0.7 });
      human.turn(`finger1-1.${s}`, x[0]!, x[1]!, x[2]!);
      return human.pad(s, "thumb").sub(point);
    };
    let e = put();
    for (let step = 0; step < 10 && e.length() > 6e-4; step++) {
      const J = x.map((v, i) => {
        x[i] = v + 0.01;
        const d = put().sub(e).multiplyScalar(100);
        x[i] = v;
        return d;
      });
      // damped least squares through the three dimensional error
      const m = new THREE.Matrix3();
      const jj = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const c of J) {
        const a = c.toArray();
        for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) jj[r * 3 + q] += a[r]! * a[q]!;
      }
      for (let r = 0; r < 3; r++) jj[r * 3 + r] += 6e-5;
      m.set(...(jj as [number, number, number, number, number, number, number, number, number])).invert();
      const y = e.clone().applyMatrix3(m);
      for (let i = 0; i < 4; i++) x[i] = clamp(x[i]! - clamp(J[i]!.dot(y), -0.4, 0.4), lo[i]!, hi[i]!);
      e = put();
    }
    return e.length();
  }

  /**
   * Bends a finger until its pad is at `point`: how far the two outer joints curl gives the distance from the knuckle, then
   * the knuckle turns that onto the point. Solved in closed form, so that a small move of the point is a small move of the
   * finger (the kit's `touch` searches, and flicked between two answers near the edge of a finger's reach).
   */
  function bendTo(s: Side, finger: Finger, point: THREE.Vector3): void {
    const shape = shapes.get(finger + s) ?? shapes.set(finger + s, fingerShape(s, finger)).get(finger + s)!;
    const { flex, out, a, b, c } = shape;
    const t = point
      .clone()
      .sub(human.at(shape.root))
      .applyQuaternion(human.turned(`wrist.${s}`).invert());
    const reach = t.length();
    const bent = (pip: number) =>
      c
        .clone()
        .applyAxisAngle(flex, pip * 0.62)
        .add(b)
        .applyAxisAngle(flex, pip)
        .add(a);
    let lo = 0.02,
      hi = 1.85;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (bent(mid).length() > reach) lo = mid;
      else hi = mid;
    }
    const v = bent(lo);
    // sideways: turn until the point lies in the plane the finger curls in
    const along = t.dot(flex),
      across = t.dot(out.clone().cross(flex)),
      radius = Math.hypot(along, across) || 1;
    const side = clamp(
      Math.atan2(across, along) - Math.sign(Math.atan2(across, along) || 1) * Math.acos(clamp(v.dot(flex) / radius, -1, 1)),
      -0.42,
      0.42,
    );
    const u = t.clone().applyAxisAngle(out, -side);
    const flat = (w: THREE.Vector3) => w.clone().addScaledVector(flex, -w.dot(flex));
    const from = flat(v),
      to = flat(u);
    const mcp = clamp(Math.atan2(from.clone().cross(to).dot(flex), from.dot(to)), -0.6, 1.65);
    human.finger(s, finger, { mcp, pip: lo, side });
  }
  const shapes = new Map<string, ReturnType<typeof fingerShape>>();
  /** The axes a finger bends about and its three segments, in the resting body: the same ones the kit turns. */
  function fingerShape(s: Side, finger: Finger) {
    const n = FINGERS.indexOf(finger) + 1;
    const rest = (name: string) => human.rest[`${name}.${s}`]!;
    const fingers = rest("finger3-1").clone().sub(rest("wrist")).normalize();
    const palm = rest("finger2-1")
      .clone()
      .sub(rest("finger5-1"))
      .cross(fingers)
      .multiplyScalar(s === "R" ? 1 : -1)
      .normalize();
    const first = rest(`finger${n}-2`)
      .clone()
      .sub(rest(`finger${n}-1`));
    const second = rest(`finger${n}-3`)
      .clone()
      .sub(rest(`finger${n}-2`));
    const third = human.restTail[`finger${n}-3.${s}`]!.clone()
      .sub(rest(`finger${n}-3`))
      .multiplyScalar(0.72)
      .addScaledVector(palm, 0.0065);
    const along = first.clone().normalize();
    const across = rest("finger5-1").clone().sub(rest("finger2-1")).normalize();
    const away = finger === "index" ? 1 : finger === "middle" ? 0.2 : -1;
    const flex = along.clone().cross(palm).normalize();
    const out = along.clone().cross(across.multiplyScalar(-away)).normalize();
    return { root: `finger${n}-1.${s}`, flex, out, a: first, b: second, c: third };
  }

  function apply(f: Frame): Report {
    const life = f.life;
    // the weight moves from foot to foot, and the bass rides with the hips and the breath
    const shift = V(f.sway * 0.034, -0.013 * f.nod - 0.004 * Math.abs(f.sway), 0.002 * Math.sin(life * 0.9) - 0.006 * f.nod);
    bass.group.position.copy(bassMount.position).add(shift);
    bass.group.position.z += 0.0022 * f.breath;
    bass.group.rotation.copy(bassMount.rotation);
    bass.group.rotation.z += 0.014 * f.sway - 0.008 * f.nod + 0.045 * f.rise;
    bass.group.rotation.y += 0.03 * f.sway * (1 - f.rise);
    bass.group.updateWorldMatrix(true, true);

    const h = human;
    h.reset();
    h.hips(
      V(-0.012 + shift.x, -0.014 + shift.y, -0.004),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.05 + 0.03 * f.sway, -0.028 + 0.036 * f.sway, "YXZ")),
    );
    h.spine(
      0.03 + 0.05 * f.inward + 0.055 * f.nod + 0.03 * f.look - 0.025 * f.rise,
      -0.09 + 0.06 * f.sway,
      0.03 - 0.06 * f.sway + 0.012 * f.inward + 0.015 * f.rise,
    );
    h.breath(f.breath);
    for (const s of ["L", "R"] as const) h.turn(`clavicle.${s}`, 0, 0, (s === "L" ? -1 : 1) * (0.035 - 0.014 * f.breath));

    // the head: beat, the fretting hand, or out to the room
    const hand = toWorld(f.left);
    const pitch =
      0.02 +
      0.15 * f.nod * (1 - 0.5 * f.look) +
      0.065 * f.inward +
      0.22 * f.look -
      0.07 * f.rise * (1 - f.look) +
      0.015 * Math.sin(life * 0.53) +
      0.045 * f.inward * Math.sin(life * 0.71);
    const yaw = 0.06 + 0.4 * f.look + (0.07 + 0.08 * f.inward) * Math.sin(life * 0.37) * (1 - f.look);
    h.head(pitch, yaw, -0.03 - 0.05 * f.look + 0.11 * f.sway);

    // legs: the weight on her right, the left knee soft and the foot turned out
    let short = 0;
    short = Math.max(short, h.leg("R", V(-0.14, 0.069, 0.012), V(-0.17, 0.5, 0.9), V(-0.2, 0, 1)));
    short = Math.max(short, h.leg("L", V(0.158, 0.071 + 0.014 * f.tap, 0.075), V(0.2, 0.5, 0.9), V(0.34, 0, 1), 0.03 * (1 - f.tap) - 0.24 * f.tap));

    // ---- the fretting hand, from under the neck: palm toward it, knuckles just below the board
    const [lx, ly, lz] = tune.fingersL;
    const fingersL = dir(lx! - 0.5 * clamp(f.left.x - 0.62, -0.2, 0.2), ly!, lz!);
    const palmL = dir(...(tune.palmL as [number, number, number]));
    const qL = h.handFrame("L", fingersL, palmL);
    const middle = f.left.clone();
    middle.x += f.vibrato;
    const wristL = toWorld(middle).sub(toKnuckles("L").clone().applyQuaternion(qL));
    const shoulderL = h.at("upperarm01.L");
    const inBody = smooth((0.55 - f.elbow.x) / 0.25);
    const elbowL = V(
      shoulderL.x + 0.14 + 0.5 * (f.elbow.x - 0.62) + 0.06 * inBody,
      shoulderL.y - 0.46,
      shoulderL.z + 0.03 + 0.2 * inBody + 0.006 * Math.sin(life * 1.3),
    );
    short = Math.max(short, h.arm("L", wristL, elbowL, qL));
    FRETTING.forEach((name, k) => {
      const target = toWorld(f.fingers[k]!);
      bendTo("L", name, target);
    });
    // thumb behind the neck, about opposite the middle finger
    const behind = V(clamp(f.fingers[1]!.x + tune.thumb[0]!, 0.27, 0.86), tune.thumb[1]! + 0.15 * (f.left.y + 0.049), -0.0125);
    report.thumbs[0] = thumbTo("L", toWorld(behind));

    // ---- the plucking hand, the forearm lying over the top edge of the body
    const fingersR = dir(...(tune.fingersR as [number, number, number]));
    const palmR = dir(...(tune.palmR as [number, number, number]));
    const qR = h.handFrame("R", fingersR, palmR);
    const right = f.right.clone();
    right.y += 0.0012 * Math.sin(life * 1.9);
    const wristR = toWorld(right).sub(toKnuckles("R").clone().applyQuaternion(qR));
    const elbowR = toWorld(V(...(tune.elbowR as [number, number, number])));
    short = Math.max(short, h.arm("R", wristR, elbowR, qR));
    (["index", "middle"] as const).forEach((name, k) => bendTo("R", name, toWorld(f.pads[k]!)));
    h.finger("R", "ring", { mcp: tune.ringR[0]!, pip: tune.ringR[1]! });
    h.finger("R", "pinky", { mcp: tune.pinkyR[0]!, pip: tune.pinkyR[1]! });
    report.thumbs[1] = thumbTo("R", toWorld(f.thumb));

    // ---- the face
    const shut = Math.max(f.lids, blink(life));
    const out = V(0.15 + 0.5 * Math.sin(life * 0.23), 1.42 - 0.12 * f.inward, 3);
    h.face(
      {
        blinkL: shut,
        blinkR: shut,
        smile: 0.3 - 0.14 * f.inward + 0.04 * Math.sin(life * 0.6),
        brow: 0.12 * f.look,
        worry: 0.16 * f.inward,
        part: 0,
      },
      0.012 * f.inward,
      out.lerp(hand, f.look),
    );
    h.finish();

    // ---- what was reached
    report.reach = short;
    const on = f.fingers.findIndex((p) => p.distanceTo(fretting) < 1e-6);
    report.fret = f.press && on >= 0 ? h.pad("L", FRETTING[on]!).distanceTo(toWorld(f.fingers[on]!)) : null;
    report.pluck = h.pad("R", f.plucking ? "middle" : "index").distanceTo(toWorld(f.pads[f.plucking]!));

    // ---- the strap: from the end button behind her hip, up across her back, over the left shoulder, down to the horn
    const through = [toWorld(buttons[1]!)],
      outward = [dir(-0.6, 0, -0.8)];
    for (const a of anchors) {
      const p = shirt.getVertexPosition(a.index, V()).applyMatrix4(shirt.matrixWorld);
      through.push(p.addScaledVector(a.out, a.lift));
      outward.push(a.out);
    }
    through.push(toWorld(buttons[0]!));
    outward.push(dir(0, 0, 1));
    strap.set(through, outward);
    return report;
  }

  const fretting = V();
  const live = blank();
  const goal = blank();
  let started = false;
  let hand = 2;
  let moved = 9;

  return {
    human,
    group,
    strap,
    report,
    /** The pose at song time `t`: the same whenever it is asked. */
    song(plan: Plan, t: number, state: PlayerState, life: number): Report {
      songFrame(plan, t, state, life, live);
      fretting.copy(state.fretting.point);
      started = true;
      hand = state.fretting.handFret;
      return apply(live);
    },
    /** Played by hand: ease toward what was just played. `since` is the age of the last pluck. */
    live(state: PlayerState, since: number, dt: number, time: number): Report {
      const s = state.fretting;
      const g = goal;
      const finger = s.fret ? clamp(Math.round(s.fret - s.handFret + 1), 1, 4) : 0;
      const n = { string: s.string, fret: s.fret, finger, position: Math.round(clamp(s.handFret, 1, 17)) } as Planned;
      for (let k = 0; k < 4; k++) {
        if (finger === k + 1) g.fingers[k]!.copy(s.point);
        else fingerHome(n, k, g.fingers[k]!);
      }
      knuckles(n.string, n.fret, n.finger, n.position, g.left);
      g.elbow.copy(g.left);
      plucking(stringY(state.plucking.string, PLUCK_X), g);
      if (Math.abs(s.handFret - hand) > 0.5) moved = 0;
      hand = s.handFret;
      moved += dt;
      g.look = bump(moved, -0.01, 0.15, 0.7, 1.3);
      g.nod = since < 0.4 ? Math.sin((Math.PI * since) / 0.4) * 0.8 : 0;
      g.sway = 0.45 * Math.sin(time * 0.8);
      g.tap = 0;
      g.rise = 0;
      g.lids = 0;

      const ease = (tau: number) => (started ? 1 - Math.exp(-dt / tau) : 1);
      const quick = ease(0.045),
        slow = ease(0.09),
        body = ease(0.2);
      for (let k = 0; k < 4; k++) live.fingers[k]!.lerp(g.fingers[k]!, quick);
      live.left.lerp(g.left, ease(0.075));
      live.elbow.lerp(g.elbow, slow);
      // the plucking pads already move by themselves in the player
      for (const k of [0, 1] as const) live.pads[k]!.lerp(state.plucking.pads[k], ease(0.012));
      live.right.lerp(g.right, slow);
      live.thumb.lerp(g.thumb, slow);
      live.plucking = state.plucking.finger;
      live.press = s.down ? 1 : 0;
      for (const key of ["sway", "nod", "tap", "rise", "look", "lids"] as const) live[key] = lerp(live[key], g[key], body);
      live.vibrato *= 1 - quick;
      live.inward *= 1 - body;
      live.life = time;
      live.breath = lerp(live.breath, 0.5 + 0.5 * Math.sin((time * Math.PI * 2) / 4.1), body);
      fretting.copy(s.point);
      started = true;
      return apply(live);
    },
  };
}
export type Bassist = ReturnType<typeof createBassist>;
