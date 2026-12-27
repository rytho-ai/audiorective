/**
 * Her shirt and how it breathes. The kit's collar follows the ring of its helper cloth, which shows a corner and a step at her neck when
 * her body turns under her head as a trumpeter's does. This cuts it again a little lower, along one smooth round neckline, and lays the
 * new edge on her skin. The new points keep the kit's eight bones, so its glass moves them as before.
 */
import * as B from "three";

/** How far a full breath moves her, metres: the breastbone forward and up, each side outward, the belly forward. */
const BREATH = { ahead: 0.017, up: 0.0055, wide: 0.0125, belly: 0.008 };

/**
 * Gives skin and shirt a breath of their own. The kit's ends at a line across the back, where the cloth would break by 8 mm; this one
 * fades toward the back and opens the ribs more to the sides, which is what is seen of a wind player's breath.
 */
export function shapeBreath(human) {
  const middle = human.rest.spine02,
    out = new B.Vector3();
  for (const mesh of [human.meshes.shirt, human.meshes.skin]) {
    const { position, kitIndexA, kitWeightA, kitIndexB, kitWeightB } = mesh.geometry.attributes;
    const shape = mesh.geometry.morphAttributes.position.find((m) => m.name === "breath"),
      names = mesh.skeleton.bones.map((b) => b.name);
    for (let i = 0; i < position.count; i++) {
      let ribs = 0,
        belly = 0;
      for (const [index, weight] of [[kitIndexA, kitWeightA], [kitIndexB, kitWeightB]]) for (let k = 0; k < 4; k++) {
        const name = names[index.getComponent(i, k)];
        if (/^spine0[123]$/.test(name)) ribs += weight.getComponent(i, k);
        else if (name === "spine04") belly += weight.getComponent(i, k);
      } // prettier-ignore
      out.fromBufferAttribute(position, i).sub(middle).setY(0).normalize();
      const front = B.MathUtils.smoothstep(out.z, -0.9, 0.05);
      shape.setXYZ(
        i,
        out.x * front * (ribs * BREATH.wide + belly * BREATH.wide * 0.3),
        front * ribs * BREATH.up,
        Math.max(0, out.z) * (ribs * BREATH.ahead + belly * BREATH.belly),
      );
    }
    shape.needsUpdate = true;
  }
}

/** The neckline is where the shirt meets this ellipsoid, in the resting body: its middle and half its size, metres. */
const MIDDLE = new B.Vector3(0, 1.4826, 0.0203);
const HALF = new B.Vector3(0.1105, 0.1085, 0.137);
/** Nothing below this height is touched. */
const LOW = MIDDLE.y - HALF.y * 1.6;
/** How wide the fold at the edge is, how far from the edge the cloth starts to lean in, and how far it stays off the skin. */
const FOLD = 0.013,
  LEAN = 0.045,
  GAP = 0.0028;
/** How far her skin draws back under the shirt, metres. */
const SINK = 0.006;
const PARTS = 36;

export function cutNeckline(human) {
  const mesh = human.meshes.shirt;
  const old = mesh.geometry;
  const { position, normal, marks, kitIndexA, kitWeightA, kitIndexB, kitWeightB } = old.attributes;
  const halves = [[kitIndexA, kitWeightA], [kitIndexB, kitWeightB]]; // prettier-ignore
  const breath = old.morphAttributes.position ?? [];
  const p = new B.Vector3();
  // metres outside the neckline, about; the rest of the shirt is far outside
  const beyond = (points, i) => (p.fromBufferAttribute(points, i).sub(MIDDLE).divide(HALF).length() - 1) * HALF.y;
  const outside = Array.from({ length: position.count }, (_, i) => beyond(position, i));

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
    for (const [i, share] of [[a, 1 - t], [b, t]]) for (const [joint, weight] of halves) for (let k = 0; k < 4; k++) if (weight.getComponent(i, k)) pull.set(joint.getComponent(i, k), (pull.get(joint.getComponent(i, k)) ?? 0) + share * weight.getComponent(i, k)); // prettier-ignore
    // strongest first; a ninth bone, which only a point between two others can have, is left out
    const eight = [...pull].sort((x, y) => y[1] - x[1]).slice(0, 8);
    while (eight.length < 8) eight.push([0, 0]);
    const sum = eight.reduce((s, x) => s + x[1], 0);
    joints.push(...eight.map((x) => x[0]));
    weights.push(...eight.map((x) => x[1] / sum));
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

  far.forEach((d, i) => d <= 0.08 && at[i * 3 + 1] >= LOW && (mark[i * 2 + 1] = Math.max(0, 1 - d / FOLD))); // the fold; the marks of the old edge go

  const g = new B.BufferGeometry();
  const half = (list, from) => list.filter((_, i) => i % 8 >= from && i % 8 < from + 4);
  g.setAttribute("position", new B.Float32BufferAttribute(at, 3));
  g.setAttribute("kitIndexA", new B.Uint16BufferAttribute(half(joints, 0), 4));
  g.setAttribute("kitWeightA", new B.Float32BufferAttribute(half(weights, 0), 4));
  g.setAttribute("kitIndexB", new B.Uint16BufferAttribute(half(joints, 4), 4));
  g.setAttribute("kitWeightB", new B.Float32BufferAttribute(half(weights, 4), 4));
  // the four strongest alone, made whole, for whoever reads `skinWeight`
  const four = half(weights, 0);
  for (let i = 0; i < four.length; i += 4) {
    const sum = four[i] + four[i + 1] + four[i + 2] + four[i + 3];
    for (let k = 0; k < 4; k++) four[i + k] /= sum;
  }
  g.setAttribute("skinIndex", new B.Uint16BufferAttribute(half(joints, 0), 4));
  g.setAttribute("skinWeight", new B.Float32BufferAttribute(four, 4));
  g.setAttribute("marks", new B.Float32BufferAttribute(mark, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (breath.length) {
    g.morphTargetsRelative = true;
    g.morphAttributes.position = breath.map((m, k) => Object.assign(new B.Float32BufferAttribute(morphs[k], 3), { name: m.name }));
  }
  // her skin draws back under the cloth, where nobody sees it, or it would come through the edge as she breathes
  const bare = human.meshes.skin.geometry.attributes;
  for (let i = 0; i < bare.position.count; i++) {
    const d = beyond(bare.position, i);
    if (d < 0.002 || d > 0.08 || Math.abs(bare.position.getX(i)) > 0.17 || bare.position.getY(i) > MIDDLE.y) continue; // above the middle is her face
    const [x, y, z] = [0, 1, 2].map(
      (c) => bare.position.getComponent(i, c) - bare.normal.getComponent(i, c) * SINK * B.MathUtils.smoothstep(d, 0.002, 0.014),
    );
    bare.position.setXYZ(i, x, y, z);
  }
  bare.position.needsUpdate = true;

  old.dispose();
  mesh.geometry = g;
  mesh.updateMorphTargets();
  return () => layNeckline(human, far);
}

/**
 * Lays the edge of the neckline on her skin as she stands now. Done in the playing pose, not at rest: her body is turned under her head, which
 * would open a gap on one side. `far`: how far each point of the shirt is outside the edge.
 */
function layNeckline(human, far) {
  const { skin, shirt } = human.meshes,
    g = shirt.geometry,
    { position } = g.attributes;
  const linear = new B.Matrix3(),
    bone = new B.Matrix4(),
    p = new B.Vector3();
  /** The turn and stretch the bones give point `i` of the shirt. */
  const pull = (i) => {
    const sum = new B.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (const half of ["A", "B"])
      for (let k = 0; k < 4; k++) {
        const w = g.attributes[`kitWeight${half}`].getComponent(i, k);
        if (!w) continue;
        const b = g.attributes[`kitIndex${half}`].getComponent(i, k);
        linear
          .setFromMatrix4(bone.multiplyMatrices(shirt.skeleton.bones[b].matrixWorld, shirt.skeleton.boneInverses[b]))
          .elements.forEach((v, e) => (sum.elements[e] += v * w));
      }
    return sum;
  };
  const points = [];
  far.forEach((d, i) => {
    if (d > 0.08 || position.getY(i) < LOW) return;
    const part = ((Math.atan2(position.getX(i), position.getZ(i) - MIDDLE.z) / (2 * Math.PI) + 1) % 1) * PARTS;
    points.push({ i, d, part, back: pull(i).invert(), at: shirt.getVertexPosition(i, new B.Vector3()) });
  });
  const bare = skin.geometry.attributes.position,
    neck = [];
  for (let i = 0; i < bare.count; i++)
    if (bare.getY(i) > LOW - 0.03 && bare.getY(i) < MIDDLE.y + 0.03 && Math.abs(bare.getX(i)) < 0.2)
      neck.push(skin.getVertexPosition(i, new B.Vector3()));

  // each part of the edge goes to the skin nearest to it, and takes the cloth beside it along; a few rounds, as what is nearest changes
  const next = (list, i, by) => list[(i + by + PARTS) % PARTS];
  for (let round = 0; round < 5; round++) {
    let way = Array.from({ length: PARTS }, () => new B.Vector4());
    for (const { d, part, at } of points) {
      if (d > 0.002) continue;
      let least = Infinity,
        near;
      for (const q of neck) {
        const off = q.distanceToSquared(at);
        if (off < least) [least, near] = [off, q];
      }
      const far = Math.sqrt(least);
      p.subVectors(near, at).multiplyScalar(Math.max(0, far - GAP) / far);
      // in or down, not along the edge, which would crease it
      const angle = (part / PARTS) * 2 * Math.PI,
        slip = p.x * Math.cos(angle) - p.z * Math.sin(angle);
      p.x -= slip * Math.cos(angle);
      p.z += slip * Math.sin(angle);
      const sum = way[Math.floor(part)];
      sum.set(sum.x + p.x, sum.y + p.y, sum.z + p.z, sum.w + 1);
    }
    way = way.map((v) => new B.Vector3(v.x, v.y, v.z).divideScalar(v.w || 1));
    for (let k = 0; k < 5; k++)
      way = way.map((v, i) =>
        v
          .clone()
          .multiplyScalar(2)
          .add(next(way, i, -1))
          .add(next(way, i, 1))
          .divideScalar(4),
      );
    for (const { i, d, part, back, at } of points) {
      const u = part - 0.5,
        k = Math.floor(u);
      p.lerpVectors(next(way, k, 0), next(way, k, 1), u - k).multiplyScalar(1 - B.MathUtils.smoothstep(d, -0.004, LEAN));
      at.add(p);
      // the move is meant for her as she stands; the bones will turn it again
      p.applyMatrix3(back);
      position.setXYZ(i, position.getX(i) + p.x, position.getY(i) + p.y, position.getZ(i) + p.z);
    }
  }
  position.needsUpdate = true;
  g.computeVertexNormals();
}
