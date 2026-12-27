// The body's shirt is cut for a man who stands. When he sits, the thighs come up through its front, so here the front of the shirt is laid
// over them once, in the pose he plays in, and stays there as he moves.
import * as THREE from "three";

/** How high above the hem the shirt may be moved, and how far it lies off the trousers, metres. */
const BAND = 0.14,
  GAP = 0.0055;
/** How far forward the hem lies on the lap: this much of what would hang down. */
const LAP = 1.1;
const CELL = 0.02;
const cell = (v) => Math.floor(v / CELL),
  key = (x, y, z) => x * 73856093 + y * 19349663 + z * 83492791;

/** Where the points `list` of a skinned mesh are in the room now. */
function placed(mesh, list) {
  const out = new Map();
  for (const i of list) out.set(i, mesh.localToWorld(mesh.getVertexPosition(i, new THREE.Vector3())));
  return out;
}

/** The trousers as they are now, near the points `near`, to be asked how far a point is outside of them (`out`) or below them (`under`). */
export function outsideOf(mesh, near) {
  const index = mesh.geometry.index.array,
    at = placed(mesh, new Set(index)),
    box = new THREE.Box3().setFromPoints(near).expandByScalar(0.05),
    normals = new Map(),
    around = new THREE.Box3();
  let tris = [];
  for (let t = 0; t < index.length; t += 3) {
    const ids = [index[t], index[t + 1], index[t + 2]],
      [a, b, c] = ids.map((i) => at.get(i));
    const face = b.clone().sub(a).cross(c.clone().sub(a));
    for (const i of ids) normals.set(i, (normals.get(i) ?? new THREE.Vector3()).add(face));
    tris.push({ shape: new THREE.Triangle(a, b, c), ids, close: around.setFromPoints([a, b, c]).intersectsBox(box) });
  }
  for (const n of normals.values()) n.normalize();
  const sort = () => {
    const cells = new Map();
    for (const tri of tris) {
      around.setFromPoints([tri.shape.a, tri.shape.b, tri.shape.c]);
      for (let x = cell(around.min.x); x <= cell(around.max.x); x++)
        for (let y = cell(around.min.y); y <= cell(around.max.y); y++)
          for (let z = cell(around.min.z); z <= cell(around.max.z); z++) {
            const k = key(x, y, z);
            if (!cells.has(k)) cells.set(k, []);
            cells.get(k).push(tri);
          }
    }
    return cells;
  };
  // At the groin the bent cloth runs into itself. Cloth lies on what is uppermost, so the rest is left out.
  let cells = sort();
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 1, 0)),
    hit = new THREE.Vector3();
  tris = tris.filter((tri) => {
    if (!tri.close) return false;
    const [x, y, z] = tri.shape.getMidpoint(ray.origin).toArray().map(cell);
    for (let up = 0; up < 0.3 / CELL; up++)
      for (const { shape, ids } of cells.get(key(x, y + up, z)) ?? [])
        if (!ids.some((i) => tri.ids.includes(i)) && ray.intersectTriangle(shape.a, shape.b, shape.c, false, hit)) return false;
    return true;
  });
  cells = sort();
  const on = new THREE.Vector3(),
    share = new THREE.Vector3();
  /** How far below the uppermost cloth `p` lies; 0 when nothing is above it. */
  const under = (p) => {
    const [x, y, z] = ray.origin.copy(p).toArray().map(cell);
    let top = p.y;
    for (let up = 0; up < 0.15 / CELL; up++)
      for (const { shape } of cells.get(key(x, y + up, z)) ?? [])
        if (ray.intersectTriangle(shape.a, shape.b, shape.c, false, hit)) top = Math.max(top, hit.y);
    return top - p.y;
  };
  /** The way out at the nearest point of the trousers and how far along it `p` is; null when they are more than about 10 cm away. */
  const out = (p) => {
    let best = Infinity,
      found = null;
    const [cx, cy, cz] = p.toArray().map(cell);
    // one shell of cells after the other, until nothing nearer can come
    for (let r = 0; r < 6 && best > ((r - 1) * CELL) ** 2; r++)
      for (let x = -r; x <= r; x++)
        for (let y = -r; y <= r; y++)
          for (let z = -r; z <= r; z++) {
            if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < r) continue;
            for (const tri of cells.get(key(cx + x, cy + y, cz + z)) ?? []) {
              const d = tri.shape.closestPointToPoint(p, on).distanceToSquared(p);
              if (d < best) {
                best = d;
                found = { tri, on: on.clone() };
              }
            }
          }
    if (!found) return null;
    found.tri.shape.getBarycoord(found.on, share);
    const way = new THREE.Vector3();
    found.tri.ids.forEach((i, k) => way.addScaledVector(normals.get(i), share.getComponent(k)));
    way.normalize();
    return { way, far: p.clone().sub(found.on).dot(way), ids: found.tri.ids, share: share.toArray() };
  };
  return { out, under };
}

/** Lets point `i` of the shirt follow the trousers by `much`, at the spot `o` it lies on. Eight bones a point, the strongest first. */
function follow(geo, i, trousers, o, much) {
  const all = new Map(),
    add = (bone, w) => w && all.set(bone, (all.get(bone) ?? 0) + w),
    { kitIndexA, kitWeightA, kitIndexB, kitWeightB, skinWeight } = geo.attributes;
  for (let k = 0; k < 4; k++) {
    add(kitIndexA.getComponent(i, k), kitWeightA.getComponent(i, k) * (1 - much));
    add(kitIndexB.getComponent(i, k), kitWeightB.getComponent(i, k) * (1 - much));
    o.ids.forEach((v, c) => add(trousers.skinIndex.getComponent(v, k), trousers.skinWeight.getComponent(v, k) * o.share[c] * much));
  }
  const eight = [...all].sort((a, b) => b[1] - a[1]).slice(0, 8),
    share = (list) => list.reduce((sum, [, w]) => sum + w, 0),
    // kept as whole 255ths that add up
    whole = (list) => {
      const parts = list.map(([, w]) => Math.round((w / share(list)) * 255));
      parts[0] += 255 - parts.reduce((a, b) => a + b, 0);
      return parts;
    },
    parts = whole(eight),
    strongest = whole(eight.slice(0, 4));
  for (let k = 0; k < 8; k++) {
    const [index, weight] = k < 4 ? [kitIndexA, kitWeightA] : [kitIndexB, kitWeightB];
    index.setComponent(i, k % 4, eight[k]?.[0] ?? 0);
    weight.setComponent(i, k % 4, (parts[k] ?? 0) / 255);
    if (k < 4) skinWeight.setComponent(i, k, (strongest[k] ?? 0) / 255);
  }
}

/** The points of the shirt's front that may be moved, with how freely each may: not at all at the sides and at the top. */
function lowShirt(human) {
  const rest = human.meshes.shirt.geometry.attributes.position,
    free = new Map();
  let hem = Infinity;
  for (let i = 0; i < rest.count; i++) hem = Math.min(hem, rest.getY(i));
  for (let i = 0; i < rest.count; i++) {
    const up = rest.getY(i) - hem,
      front = Math.abs(Math.atan2(rest.getX(i), rest.getZ(i) + 0.02));
    const w = (1 - THREE.MathUtils.smoothstep(up, BAND * 0.7, BAND)) * (1 - THREE.MathUtils.smoothstep(front, 1.35, 1.75));
    if (w > 0) free.set(i, w);
  }
  return { free, hem };
}

/** Lays the shirt of a posed `Human` over the trousers. Returns the points it was free to move. */
export function drape(human) {
  const { shirt, trousers } = human.meshes;
  if (!shirt || !trousers) return [];
  const geo = shirt.geometry,
    rest = geo.attributes.position,
    index = geo.index.array,
    { free, hem } = lowShirt(human),
    list = [...free.keys()],
    at = placed(shirt, list),
    { out, under } = outsideOf(trousers, [...at.values()]);
  const near = new Map(list.map((i) => [i, new Set()]));
  for (let t = 0; t < index.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = index[t + k],
        b = index[t + ((k + 1) % 3)];
      if (!near.has(a) || !near.has(b)) continue;
      near.get(a).add(b);
      near.get(b).add(a);
    }
  const p = new Map(list.map((i) => [i, at.get(i).clone()])),
    moved = new Map(list.map((i) => [i, new THREE.Vector3()])),
    mean = new THREE.Vector3();
  // how much of the lap is under a point: all of it in front, none at the sides
  const lap = new Map(list.map((i) => [i, 1 - THREE.MathUtils.smoothstep(Math.abs(Math.atan2(rest.getX(i), rest.getZ(i) + 0.02)), 0.8, 1.3)]));
  // as deep as a point is in the thigh, so far forward it lies on it
  for (const i of list) {
    const deep = under(p.get(i));
    p.get(i).add(mean.set(0, deep, -LAP * deep).multiplyScalar(lap.get(i) * free.get(i)));
  }
  /** Out of the trousers; and the hem in front down onto them, where it is not far. */
  const lay = (gap) => {
    for (const i of list) {
      const o = out(p.get(i));
      if (!o) continue;
      const low =
        lap.get(i) * (1 - THREE.MathUtils.smoothstep(rest.getY(i) - hem, 0.01, 0.045)) * (1 - THREE.MathUtils.smoothstep(o.far, 0.015, 0.035));
      if (o.far < gap) p.get(i).addScaledVector(o.way, (gap - o.far) * free.get(i));
      else p.get(i).addScaledVector(o.way, (gap - o.far) * low);
    }
  };
  /** Spreads the pull over the cloth around it. */
  const even = (passes) => {
    for (const i of list) moved.get(i).copy(p.get(i)).sub(at.get(i));
    for (let pass = 0; pass < passes; pass++)
      for (const i of list) {
        mean.set(0, 0, 0);
        for (const j of near.get(i)) mean.add(moved.get(j));
        moved.get(i).lerp(mean.multiplyScalar(free.get(i) / Math.max(1, near.get(i).size)), 0.5);
      }
    for (const i of list) p.get(i).copy(at.get(i)).add(moved.get(i));
  };
  // again and again, until it hangs in one soft curve
  for (const passes of [12, 12, 12, 10, 10, 8, 8, 6, 6, 5, 4]) {
    lay(GAP);
    even(passes);
  }
  lay(GAP * 0.9);
  // what lies on the lap goes with the lap
  for (const i of list) {
    const o = out(p.get(i)),
      much = lap.get(i) * free.get(i) * (1 - THREE.MathUtils.smoothstep(rest.getY(i) - hem, 0.015, 0.07));
    if (o && much > 0.01) follow(geo, i, trousers.geometry.attributes, o, much);
  }
  for (const name of ["kitIndexA", "kitWeightA", "kitIndexB", "kitWeightB", "skinIndex", "skinWeight"]) geo.attributes[name].needsUpdate = true;
  // back into the resting shirt: the place, and the way it looks, that its bones carry to where it lies now
  const { bones, boneInverses } = shirt.skeleton,
    turned = bones.map((b, k) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, boneInverses[k]).elements),
    back = new Map();
  for (const i of list) {
    const sum = new THREE.Matrix4();
    sum.elements.fill(0);
    for (const half of ["A", "B"])
      for (let k = 0; k < 4; k++) {
        const w = geo.attributes[`kitWeight${half}`].getComponent(i, k);
        if (w) turned[geo.attributes[`kitIndex${half}`].getComponent(i, k)].forEach((e, c) => (sum.elements[c] += w * e));
      }
    back.set(i, sum.invert());
    const v = p.get(i).clone().applyMatrix4(sum);
    rest.setXYZ(i, v.x, v.y, v.z);
  }
  rest.needsUpdate = true;
  const now = placed(shirt, index),
    looks = new Map(list.map((i) => [i, new THREE.Vector3()]));
  for (let t = 0; t < index.length; t += 3) {
    const ids = [index[t], index[t + 1], index[t + 2]];
    if (!ids.some((i) => looks.has(i))) continue;
    const [a, b, c] = ids.map((i) => now.get(i)),
      face = b.clone().sub(a).cross(c.clone().sub(a));
    for (const i of ids) looks.get(i)?.add(face);
  }
  for (const n of looks.values()) n.normalize();
  // (soft folds: cloth this thin would show every point of the net it is made of)
  for (let pass = 0; pass < 14; pass++)
    for (const i of list) {
      mean.set(0, 0, 0);
      for (const j of near.get(i)) mean.add(looks.get(j));
      looks.get(i).lerp(mean.multiplyScalar(1 / Math.max(1, near.get(i).size)), 0.6);
    }
  geo.computeVertexNormals();
  const { normal } = geo.attributes;
  for (const [i, n] of looks) {
    const here = THREE.MathUtils.smoothstep(lap.get(i) * free.get(i), 0, 0.5);
    n.applyMatrix3(new THREE.Matrix3().setFromMatrix4(back.get(i))).normalize();
    n.lerp(mean.fromBufferAttribute(normal, i), 1 - here).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  normal.needsUpdate = true;
  return list.filter((i) => free.get(i) > 0.99);
}
