/**
 * The kit cuts her shirt high on the neck, where the edge comes out torn. This cuts it again below the tears, along one smooth round
 * neckline, and lays the new edge on her skin.
 */
import * as B from "three";
import { evenWeights, skinWithEight } from "./weights.js";

/** The neckline is where the shirt meets this ellipsoid, in the resting body: its middle and half its size, metres. */
const MIDDLE = new B.Vector3(0, 1.4826, 0.0203);
const HALF = new B.Vector3(0.1105, 0.1085, 0.137);
/** Nothing below this height is touched. */
const LOW = MIDDLE.y - HALF.y * 1.6;
/** How wide the fold at the edge is, how far from the edge the cloth starts to lean in, and how far it stays off the skin. */
const FOLD = 0.013,
  LEAN = 0.045,
  GAP = 0.004;
const PARTS = 36;

export function cutNeckline(human) {
  const mesh = human.meshes.shirt;
  const old = mesh.geometry;
  const { position, normal, skinIndex, skinWeight, marks } = old.attributes;
  const breath = old.morphAttributes.position ?? [];
  const p = new B.Vector3();
  // metres outside the neckline, about; the rest of the shirt is far outside
  const outside = Array.from({ length: position.count }, (_, i) => {
    p.fromBufferAttribute(position, i).sub(MIDDLE).divide(HALF);
    return (p.length() - 1) * HALF.y;
  });

  const at = [],
    n = [],
    joints = [],
    weights = [],
    mark = [],
    far = [],
    morphs = breath.map(() => []);
  const read = (a, i) => Array.from({ length: a.itemSize }, (_, k) => a.getComponent(i, k));
  /** A corner of the new shirt: old corner `a`, or the point `t` of the way to old corner `b`. */
  function corner(a, b = a, t = 0) {
    const mix = (x, y) => x.map((v, k) => v + (y[k] - v) * t);
    at.push(...mix(read(position, a), read(position, b)));
    n.push(...mix(read(normal, a), read(normal, b)));
    mark.push(...mix(read(marks, a), read(marks, b)));
    breath.forEach((m, k) => morphs[k].push(...mix(read(m, a), read(m, b))));
    far.push(outside[a] + (outside[b] - outside[a]) * t);
    const pull = new Map();
    for (const [i, share] of [[a, 1 - t], [b, t]]) for (let k = 0; k < 4; k++) pull.set(skinIndex.getComponent(i, k), (pull.get(skinIndex.getComponent(i, k)) ?? 0) + share * skinWeight.getComponent(i, k)); // prettier-ignore
    const four = [...pull].sort((x, y) => y[1] - x[1]).slice(0, 4);
    while (four.length < 4) four.push([0, 0]);
    const sum = four.reduce((s, x) => s + x[1], 0);
    joints.push(...four.map((x) => x[0]));
    weights.push(...four.map((x) => x[1] / sum));
    return far.length - 1;
  }
  const kept = new Map(),
    cut = new Map(),
    index = [];
  const keep = (i) => kept.get(i) ?? (kept.set(i, corner(i)), kept.get(i));
  const between = (a, b) => {
    const [i, j] = a < b ? [a, b] : [b, a],
      key = i * position.count + j;
    return cut.get(key) ?? (cut.set(key, corner(i, j, outside[i] / (outside[i] - outside[j]))), cut.get(key));
  };
  for (let t = 0; t < old.index.count; t += 3) {
    const three = [0, 1, 2].map((k) => old.index.getX(t + k));
    const shape = [];
    three.forEach((a, k) => {
      const b = three[(k + 1) % 3];
      if (outside[a] >= 0) shape.push(keep(a));
      if (outside[a] >= 0 !== outside[b] >= 0) shape.push(between(a, b));
    });
    for (let k = 2; k < shape.length; k++) index.push(shape[0], shape[k - 1], shape[k]);
  }

  // how far the cloth stands off her skin along the new edge, all the way around
  const bare = human.meshes.skin.geometry.attributes.position,
    neck = [];
  for (let i = 0; i < bare.count; i++)
    if (bare.getY(i) > LOW - 0.02 && bare.getY(i) < MIDDLE.y) neck.push([bare.getX(i), bare.getY(i), bare.getZ(i)]);
  const around = (i) => ((Math.atan2(at[i * 3], at[i * 3 + 2] - MIDDLE.z) / (2 * Math.PI) + 1) % 1) * PARTS;
  let room = new Array(PARTS).fill(1);
  far.forEach((d, i) => {
    if (d > 0.01 || at[i * 3 + 1] < LOW) return;
    const part = Math.floor(around(i));
    for (const q of neck) {
      const off = [0, 1, 2].map((k) => at[i * 3 + k] - q[k]);
      const up = off.reduce((sum, v, k) => sum + v * n[i * 3 + k], 0);
      if (up < room[part] && off.reduce((sum, v) => sum + v * v, 0) - up * up < 9e-6) room[part] = up;
    }
  });
  const next = (list, i, by) => list[(i + by + PARTS) % PARTS];
  room = room.map((v, i) => Math.min(v, next(room, i, -1), next(room, i, 1)));
  for (let k = 0; k < 4; k++) room = room.map((v, i) => v / 2 + (next(room, i, -1) + next(room, i, 1)) / 4);

  // lay the edge on the skin and draw its fold; the marks of the old edge go
  far.forEach((d, i) => {
    if (d > 0.08 || at[i * 3 + 1] < LOW) return;
    mark[i * 2 + 1] = Math.max(0, 1 - d / FOLD);
    const u = around(i) - 0.5,
      k = Math.floor(u);
    const gap = B.MathUtils.lerp(next(room, k, 0), next(room, k, 1), u - k);
    const lean = Math.max(0, gap - GAP) * (1 - B.MathUtils.smoothstep(d, -0.004, LEAN));
    for (let c = 0; c < 3; c++) at[i * 3 + c] -= n[i * 3 + c] * lean;
  });

  const g = new B.BufferGeometry();
  g.setAttribute("position", new B.Float32BufferAttribute(at, 3));
  g.setAttribute("skinIndex", new B.Uint16BufferAttribute(joints, 4));
  g.setAttribute("skinWeight", new B.Float32BufferAttribute(weights, 4));
  g.setAttribute("marks", new B.Float32BufferAttribute(mark, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (breath.length) {
    g.morphTargetsRelative = true;
    g.morphAttributes.position = breath.map((m, k) => Object.assign(new B.Float32BufferAttribute(morphs[k], 3), { name: m.name }));
  }
  const names = mesh.skeleton.bones.map((b) => b.name);
  const merge = (pairs) => new Map(Object.entries(pairs).map((pair) => pair.map((name) => names.indexOf(name))));
  const shoulders = { "shoulder01.L": "clavicle.L", "shoulder01.R": "clavicle.R" };
  const still = { "pelvis.L": "root", "pelvis.R": "root", neck01: "spine01", neck02: "spine01", neck03: "spine01", head: "spine01", jaw: "spine01" };
  evenWeights(g, 40, { merge: merge({ ...shoulders, ...still }), many: 8 });
  skinWithEight(mesh.material);
  const skin = human.meshes.skin.geometry;
  const height = (i) => skin.attributes.position.getY(i);
  evenWeights(skin, 40, { merge: merge(shoulders), share: (i) => (Math.abs(skin.attributes.position.getX(i)) < 0.15 ? B.MathUtils.smoothstep(height(i), LOW - 0.06, LOW - 0.04) * (1 - B.MathUtils.smoothstep(height(i), 1.43, 1.46)) : 0) }); // prettier-ignore
  old.dispose();
  mesh.geometry = g;
  mesh.updateMorphTargets();
}
