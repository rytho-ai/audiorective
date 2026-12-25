/**
 * A glass person who can play: MakeHuman's CC0 body, skeleton and face shapes (built by tools/build_human.py), posed from code.
 * Metres, y up, facing +z, right hand at negative x. Every bone rests with no rotation, so a pose is written as directions in the room.
 * Call `reset()`, pose from the hips outwards, then `finish()`.
 */
import * as THREE from "three";
import { glassMaterial, type GlassLook } from "./glass";

export type Side = "L" | "R";
export type Finger = "thumb" | "index" | "middle" | "ring" | "pinky";
export const FINGERS: readonly Finger[] = ["thumb", "index", "middle", "ring", "pinky"];
/** Bends of one finger in radians: at the knuckle, the middle and the last joint, and sideways (positive away from the middle finger). */
export type Bend = { mcp?: number; pip?: number; dip?: number; side?: number };
export type FaceShape = "blinkL" | "blinkR" | "open" | "part" | "wide" | "smile" | "round" | "pout" | "brow" | "worry";

interface Header {
  box: [number[], number[]];
  bones: { name: string; parent: number; head: number[]; tail: number[] }[];
  parts: { name: string; start: number; count: number; vertices: [number, number] }[];
  morphs: { name: string; count: number; scale: number }[];
  buffers: { name: string; type: string; shape: number[]; offset: number }[];
}
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const ARRAYS = { u4: Uint32Array, u2: Uint16Array, u1: Uint8Array, i2: Int16Array } as const;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** The rotation that takes the frame (a0, b0) to (a1, b1): a0 lands on a1 exactly, b0 as near b1 as it can. */
function frame(a0: THREE.Vector3, b0: THREE.Vector3, a1: THREE.Vector3, b1: THREE.Vector3): THREE.Quaternion {
  const make = (a: THREE.Vector3, b: THREE.Vector3) => {
    const x = a.clone().normalize();
    const z = x.clone().cross(b).normalize();
    return new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z);
  };
  return Q().setFromRotationMatrix(make(a1, b1).multiply(make(a0, b0).transpose()));
}

export interface HumanOptions {
  /** Where the body file is, from `?url`. */
  url: string;
  look: GlassLook;
  /** Parts not drawn, such as "hair" or "trousers". */
  hide?: readonly string[];
}

export class Human {
  readonly group = new THREE.Group();
  readonly bones: Record<string, THREE.Bone> = {};
  /** Joint positions at rest, in the body's own space. */
  readonly rest: Record<string, THREE.Vector3> = {};
  readonly restTail: Record<string, THREE.Vector3> = {};
  readonly meshes: Record<string, THREE.SkinnedMesh> = {};
  private readonly order: string[];
  private readonly parent: Record<string, string | null> = {};
  private readonly local: Record<string, THREE.Quaternion> = {};
  private readonly hip = V();
  private readonly face_: Partial<Record<FaceShape | "breath", number>> = {};
  private readonly hand0: Record<Side, { fingers: THREE.Vector3; palm: THREE.Vector3 }>;

  static async load(options: HumanOptions): Promise<Human> {
    const data = await (await fetch(options.url)).arrayBuffer();
    return new Human(data, options);
  }

  constructor(data: ArrayBuffer, options: HumanOptions) {
    const n = new DataView(data).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n))) as Header;
    const get = (name: string) => {
      const b = head.buffers.find((x) => x.name === name)!;
      return new ARRAYS[b.type as keyof typeof ARRAYS](
        data,
        4 + n + b.offset,
        b.shape.reduce((a, c) => a * c, 1),
      );
    };
    this.order = head.bones.map((b) => b.name);
    const bones = head.bones.map((b) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      this.bones[b.name] = bone;
      this.rest[b.name] = V(...(b.head as [number, number, number]));
      this.restTail[b.name] = V(...(b.tail as [number, number, number]));
      this.local[b.name] = Q();
      this.parent[b.name] = b.parent < 0 ? null : head.bones[b.parent].name;
      return bone;
    });
    head.bones.forEach((b, i) => {
      const p = b.parent < 0 ? V() : this.rest[head.bones[b.parent].name];
      bones[i].position.copy(this.rest[b.name]).sub(p);
      if (b.parent < 0) this.group.add(bones[i]);
      else bones[b.parent].add(bones[i]);
    });
    const skeleton = new THREE.Skeleton(
      bones,
      head.bones.map((b) => new THREE.Matrix4().makeTranslation(-b.head[0], -b.head[1], -b.head[2])),
    );
    const packed = get("position"), index = get("index"), skinIndex = get("skinIndex"), skinWeight = get("skinWeight"), marks = get("marks"); // prettier-ignore
    const [lo, hi] = head.box, position = Float32Array.from(packed, (v, i) => lo[i % 3] + (v / 65535) * (hi[i % 3] - lo[i % 3])); // prettier-ignore
    const morphs = head.morphs.map((m) => ({
      ...m,
      on: get(`morph.${m.name}.index`) as Uint32Array,
      delta: get(`morph.${m.name}.delta`) as Int16Array,
    }));
    for (const part of head.parts) {
      if (options.hide?.includes(part.name)) continue;
      const [a, b] = part.vertices;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(position.slice(a * 3, b * 3), 3));
      g.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex.slice(a * 4, b * 4), 4));
      g.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight.slice(a * 4, b * 4), 4, true));
      g.setAttribute("marks", new THREE.BufferAttribute(marks.slice(a * 2, b * 2), 2, true));
      g.setIndex(new THREE.BufferAttribute(index.slice(part.start, part.start + part.count), 1));
      g.computeVertexNormals();
      if (part.name === "eyes") {
        // the angle from the middle of the eye's front, for the iris
        const at = g.attributes.position, ring = new Float32Array(b - a); // prettier-ignore
        for (let i = 0; i < b - a; i++) { const p = V().fromBufferAttribute(at, i), c = this.rest[p.x > 0 ? "eye.L" : "eye.R"]; p.sub(c); ring[i] = Math.atan2(Math.hypot(p.x, p.y), p.z); } // prettier-ignore
        g.setAttribute("iris", new THREE.BufferAttribute(ring, 1));
      }
      const used = morphs.filter((m) => m.on.some((v) => v >= a && v < b));
      if (used.length) {
        g.morphTargetsRelative = true;
        g.morphAttributes.position = used.map((m) => {
          const d = new Float32Array((b - a) * 3);
          m.on.forEach((v, i) => { if (v >= a && v < b) for (let c = 0; c < 3; c++) d[(v - a) * 3 + c] = m.delta[i * 3 + c] * m.scale; }); // prettier-ignore
          const at = new THREE.BufferAttribute(d, 3);
          at.name = m.name;
          return at;
        });
      }
      const mesh = new THREE.SkinnedMesh(g, glassMaterial(part.name, options.look, this.rest["eye.L"]));
      mesh.name = part.name;
      mesh.frustumCulled = false;
      mesh.bind(skeleton, new THREE.Matrix4());
      this.meshes[part.name] = mesh;
      this.group.add(mesh);
    }
    const side = (s: Side) => {
      const fingers = this.rest[`finger3-1.${s}`].clone().sub(this.rest[`wrist.${s}`]).normalize();
      const palm = this.rest[`finger2-1.${s}`].clone().sub(this.rest[`finger5-1.${s}`]).cross(fingers).multiplyScalar(s === "R" ? 1 : -1).normalize(); // prettier-ignore
      return { fingers, palm };
    };
    this.hand0 = { L: side("L"), R: side("R") };
  }

  /** Back to standing at rest. */
  reset(): this {
    for (const b of this.order) this.local[b].identity();
    this.hip.set(0, 0, 0);
    return this;
  }
  /** Moves the hips by this much from where they are when standing. */
  hips(offset: THREE.Vector3, rotation?: THREE.Quaternion): this {
    this.hip.copy(offset);
    if (rotation) this.local.root.copy(rotation);
    return this;
  }
  /** Turns one bone against its parent: pitch leans forward, yaw turns to the person's left, roll tips to their right. */
  turn(bone: string, pitch: number, yaw = 0, roll = 0): this {
    this.local[bone].multiply(Q().setFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ")));
    return this;
  }
  /** Bends the whole back. */
  spine(pitch: number, yaw = 0, roll = 0): this {
    const w = { spine05: 0.12, spine04: 0.24, spine03: 0.26, spine02: 0.22, spine01: 0.16 };
    for (const [b, k] of Object.entries(w)) this.turn(b, pitch * k, yaw * k, roll * k);
    return this;
  }
  /** Bends the neck and head. */
  head(pitch: number, yaw = 0, roll = 0): this {
    for (const [b, k] of [["neck01", 0.2], ["neck02", 0.2], ["neck03", 0.2], ["head", 0.4]] as const) this.turn(b, pitch * k, yaw * k, roll * k); // prettier-ignore
    return this;
  }

  private sync(upTo: string): void {
    const chain: string[] = [];
    for (let b: string | null = upTo; b; b = this.parent[b]) chain.unshift(b);
    this.group.updateWorldMatrix(true, false);
    for (const b of chain) {
      const bone = this.bones[b];
      bone.quaternion.copy(this.local[b]);
      if (b === "root") bone.position.copy(this.rest.root).add(this.hip);
      bone.updateMatrix();
      bone.matrixWorld.multiplyMatrices(bone.parent!.matrixWorld, bone.matrix);
    }
  }
  /** Where a joint is in the room now. */
  at(bone: string): THREE.Vector3 {
    this.sync(bone);
    return V().setFromMatrixPosition(this.bones[bone].matrixWorld);
  }
  /** Where a point given in the resting body is now, carried by `bone`. */
  carry(bone: string, point: THREE.Vector3): THREE.Vector3 {
    this.sync(bone);
    return point.clone().sub(this.rest[bone]).applyMatrix4(this.bones[bone].matrixWorld);
  }
  /** How a bone is turned in the room now. */
  turned(bone: string): THREE.Quaternion {
    this.sync(bone);
    return Q().setFromRotationMatrix(new THREE.Matrix4().extractRotation(this.bones[bone].matrixWorld));
  }
  private setWorld(bone: string, q: THREE.Quaternion): void {
    const p = this.parent[bone];
    this.local[bone].copy(p ? this.turned(p).invert().multiply(q) : q);
  }

  /** How the hand is turned when its fingers point along `fingers` and its palm looks along `palm`. */
  handFrame(side: Side, fingers: THREE.Vector3, palm: THREE.Vector3): THREE.Quaternion {
    return frame(this.hand0[side].fingers, this.hand0[side].palm, fingers, palm);
  }

  private limb(
    names: [string, string, string, string, string],
    target: THREE.Vector3,
    pole: THREE.Vector3,
    bendTo: THREE.Vector3,
    end: THREE.Quaternion | null,
    twist: [number, number],
  ): number {
    const [u1, u2, l1, l2, tip] = names, A0 = this.rest[u1], B0 = this.rest[l1], C0 = this.rest[tip]; // prettier-ignore
    const ab = B0.clone().sub(A0), bc = C0.clone().sub(B0), a = ab.length(), b = bc.length(), A = this.at(u1), scale = this.group.getWorldScale(V()).x; // prettier-ignore
    const d = target.clone().sub(A), full = (a + b) * scale * 0.9985, want = d.length(), r = clamp(want, Math.abs(a - b) * scale * 1.02, full); // prettier-ignore
    d.normalize();
    const p = pole.clone().sub(A);
    p.addScaledVector(d, -p.dot(d)).normalize();
    const as = a * scale, bs = b * scale, x = (as * as - bs * bs + r * r) / (2 * r), h = Math.sqrt(Math.max(0, as * as - x * x)); // prettier-ignore
    const E = A.clone().addScaledVector(d, x).addScaledVector(p, h), T = A.clone().addScaledVector(d, r); // prettier-ignore
    const hinge0 = ab.clone().cross(bendTo), up = E.clone().sub(A), low = T.clone().sub(E), hinge = d.clone().cross(p).negate(); // prettier-ignore
    // the elbow points along the pole, so the lower part folds back across d: the hinge is d x (-p) seen from the upper part
    const upper = frame(ab, hinge0, up, hinge), lower = frame(bc, hinge0, low, hinge); // prettier-ignore
    const roll = (q: THREE.Quaternion, axis: THREE.Vector3, angle: number) => Q().setFromAxisAngle(axis, angle).multiply(q);
    const twistOf = (q: THREE.Quaternion, from: THREE.Quaternion, axis: THREE.Vector3) => { const t = q.clone().multiply(from.clone().invert()), k = 2 * Math.atan2(t.x * axis.x + t.y * axis.y + t.z * axis.z, t.w); return Math.atan2(Math.sin(k), Math.cos(k)); }; // prettier-ignore
    const shoulder = this.turned(this.parent[u1]!), upAxis = up.clone().normalize(), lowAxis = low.clone().normalize(); // prettier-ignore
    const swing = Q().setFromUnitVectors(ab.clone().normalize().applyQuaternion(shoulder), upAxis).multiply(shoulder); // prettier-ignore
    this.setWorld(u1, roll(upper, upAxis, -0.55 * twistOf(upper, swing, upAxis)));
    this.setWorld(u2, upper);
    const e = end ?? lower, k = end ? twistOf(e, lower, lowAxis) : 0; // prettier-ignore
    this.setWorld(l1, roll(lower, lowAxis, k * twist[0]));
    this.setWorld(l2, roll(lower, lowAxis, k * twist[1]));
    this.setWorld(tip, e);
    return want - r;
  }

  /** Solves a limb, then again for what the slightly crooked bones left over. Returns the metres it falls short. */
  private reach(
    names: [string, string, string, string, string],
    target: THREE.Vector3,
    pole: THREE.Vector3,
    bendTo: THREE.Vector3,
    end: THREE.Quaternion | null,
    twist: [number, number],
  ): number {
    const aim = target.clone(), short = this.limb(names, aim, pole, bendTo, end, twist); // prettier-ignore
    if (short > 1e-6) return short;
    let left = 1;
    for (let k = 0; k < 4; k++) {
      const miss = target.clone().sub(this.at(names[4]));
      left = miss.length();
      if (left < 2e-5) return 0;
      this.limb(names, aim.add(miss), pole, bendTo, end, twist);
    }
    return left < 1e-4 ? 0 : left;
  }

  /**
   * Puts the wrist at `wrist` with the elbow toward `elbow`. The shoulder gives way first when the target is far. Returns how far it falls short, in metres.
   */
  arm(side: Side, wrist: THREE.Vector3, elbow: THREE.Vector3, hand?: THREE.Quaternion): number {
    const s = side, reach = this.rest[`upperarm01.${s}`].distanceTo(this.rest[`lowerarm01.${s}`]) + this.rest[`lowerarm01.${s}`].distanceTo(this.rest[`wrist.${s}`]); // prettier-ignore
    const from = this.at(`upperarm01.${s}`), to = wrist.clone().sub(from), inv = this.turned("spine01").invert(), dir = to.clone().applyQuaternion(inv).normalize(); // prettier-ignore
    const need = clamp((to.length() / reach - 0.62) / 0.4, 0, 1), sign = s === "R" ? -1 : 1; // prettier-ignore
    this.turn(`clavicle.${s}`, 0, -sign * dir.z * 0.34 * need, sign * clamp(dir.y + 0.35, -0.2, 1) * 0.42 * need);
    return this.reach(
      [`upperarm01.${s}`, `upperarm02.${s}`, `lowerarm01.${s}`, `lowerarm02.${s}`, `wrist.${s}`],
      wrist,
      elbow,
      V(0, 0, 1),
      hand ?? null,
      [0.3, 0.78],
    );
  }
  /** Puts the ankle at `ankle` with the knee toward `knee`; `toes` is where the foot points, `lift` raises the heel in radians. */
  leg(side: Side, ankle: THREE.Vector3, knee: THREE.Vector3, toes: THREE.Vector3, lift = 0): number {
    const s = side, sole = Q().setFromUnitVectors(V(0, 0, 1), toes.clone().normalize()).multiply(Q().setFromAxisAngle(V(1, 0, 0), lift)); // prettier-ignore
    const gap = this.reach(
      [`upperleg01.${s}`, `upperleg02.${s}`, `lowerleg01.${s}`, `lowerleg02.${s}`, `foot.${s}`],
      ankle,
      knee,
      V(0, 0, -1),
      sole,
      [0, 0],
    );
    if (lift > 0) this.local[`toe1-1.${s}`].setFromAxisAngle(V(1, 0, 0), -lift);
    return gap;
  }

  private axes(side: Side, finger: Finger): { flex: THREE.Vector3; side: THREE.Vector3; names: [string, string, string] } {
    const i = FINGERS.indexOf(finger) + 1, names = [1, 2, 3].map((k) => `finger${i}-${k}.${side}`) as [string, string, string], { palm } = this.hand0[side]; // prettier-ignore
    const along = this.rest[names[1]].clone().sub(this.rest[names[0]]).normalize();
    const across = this.rest[`finger5-1.${side}`].clone().sub(this.rest[`finger2-1.${side}`]).normalize();
    const toward = finger === "thumb" ? palm.clone().multiplyScalar(0.55).addScaledVector(across, 0.85) : palm;
    const flex = along.clone().cross(toward).normalize(), away = finger === "thumb" || finger === "index" ? 1 : finger === "middle" ? 0.2 : -1; // prettier-ignore
    const outward = along.clone().cross(across.clone().multiplyScalar(-away)).normalize();
    return { flex, side: outward, names };
  }
  /** Bends one finger. */
  finger(side: Side, finger: Finger, { mcp = 0, pip = 0, dip = pip * 0.62, side: out = 0 }: Bend): this {
    const a = this.axes(side, finger);
    this.local[a.names[0]].setFromAxisAngle(a.side, out).multiply(Q().setFromAxisAngle(a.flex, mcp));
    this.local[a.names[1]].setFromAxisAngle(a.flex, pip);
    this.local[a.names[2]].setFromAxisAngle(a.flex, dip);
    return this;
  }
  /** Curls all fingers: 0 straight, 1 a fist. */
  grip(side: Side, amount: number, thumb = amount): this {
    for (const f of FINGERS) this.finger(side, f, f === "thumb" ? { mcp: 0.35 * thumb, pip: 0.55 * thumb, dip: 0.6 * thumb } : { mcp: 1.25 * amount, pip: 1.6 * amount, dip: 0.95 * amount }); // prettier-ignore
    return this;
  }
  /** The middle of the finger pad, which is what touches a string. */
  pad(side: Side, finger: Finger): THREE.Vector3 {
    const n = `finger${FINGERS.indexOf(finger) + 1}-3.${side}`, d = this.restTail[n].clone().sub(this.rest[n]); // prettier-ignore
    return this.carry(n, this.rest[n].clone().addScaledVector(d, 0.72).addScaledVector(this.hand0[side].palm, 0.0065));
  }
  /** Bends one finger until its pad is at `point`. Returns the distance left. */
  touch(side: Side, finger: Finger, point: THREE.Vector3, start: Bend = {}): number {
    const x = [start.mcp ?? 0.5, start.pip ?? 0.7, start.side ?? 0], lo = [-0.45, 0.02, -0.38], hi = [1.55, 1.85, 0.38]; // prettier-ignore
    const put = () => { this.finger(side, finger, { mcp: x[0], pip: x[1], side: x[2] }); return this.pad(side, finger).sub(point); }; // prettier-ignore
    let e = put();
    for (let k = 0; k < 9 && e.length() > 4e-4; k++) {
      const J = x.map((v, i) => { x[i] = v + 0.01; const d = put().sub(e).multiplyScalar(100); x[i] = v; return d; }); // prettier-ignore
      const m = J.map((a, i) => J.map((b, j) => a.dot(b) + (i === j ? 2e-5 : 0))), g = J.map((a) => -a.dot(e)); // prettier-ignore
      const M = new THREE.Matrix3().set(m[0][0], m[0][1], m[0][2], m[1][0], m[1][1], m[1][2], m[2][0], m[2][1], m[2][2]).invert(); // prettier-ignore
      const step = V(g[0], g[1], g[2]).applyMatrix3(M).toArray();
      for (let i = 0; i < 3; i++) x[i] = clamp(x[i] + clamp(step[i], -0.5, 0.5), lo[i], hi[i]);
      e = put();
    }
    return e.length();
  }

  /** The face: shapes 0 to 1, `jaw` in radians (0.35 is wide open), `gaze` a point in the room to look at. */
  face(shapes: Partial<Record<FaceShape, number>>, jaw = 0, gaze?: THREE.Vector3): this {
    Object.assign(this.face_, shapes);
    this.local.jaw.setFromAxisAngle(V(1, 0, 0), jaw);
    if (gaze)
      for (const s of ["L", "R"] as const) {
        const d = gaze.clone().sub(this.at(`eye.${s}`)).applyQuaternion(this.turned("head").invert()); // prettier-ignore
        this.local[`eye.${s}`].setFromEuler(new THREE.Euler(clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.4, 0.4), clamp(Math.atan2(d.x, d.z), -0.5, 0.5), 0, "YXZ")); // prettier-ignore
      }
    return this;
  }
  /** How far the jaw is open now, in radians. */
  get jaw(): number {
    return 2 * Math.atan2(this.local.jaw.x, this.local.jaw.w);
  }
  /** Bends the tongue: `up` lifts its back, `tip` lifts the tip, in radians. */
  tongue(up: number, tip: number): this {
    this.local.tongue01.setFromAxisAngle(V(1, 0, 0), -up);
    this.local.tongue02.setFromAxisAngle(V(1, 0, 0), up * 0.6 - tip * 0.4);
    this.local.tongue03.setFromAxisAngle(V(1, 0, 0), -tip);
    return this;
  }
  /** How full the lungs are, 0 to 1. */
  breath(full: number): this {
    this.face_.breath = full;
    return this;
  }

  /** Applies the pose. */
  finish(): void {
    for (const b of this.order) {
      this.bones[b].quaternion.copy(this.local[b]);
    }
    this.bones.root.position.copy(this.rest.root).add(this.hip);
    this.group.updateMatrixWorld(true);
    for (const m of Object.values(this.meshes)) if (m.morphTargetDictionary) for (const [k, i] of Object.entries(m.morphTargetDictionary)) m.morphTargetInfluences![i] = this.face_[k as FaceShape] ?? 0; // prettier-ignore
  }

  dispose(): void {
    for (const m of Object.values(this.meshes)) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.skeleton.dispose();
    }
  }
}
