/**
 * The kit keeps the four strongest bones of every point. Where the fourth and the fifth change places the surface steps when an arm is
 * raised: a crack across the shoulder of the shirt and at the root of the neck. This spreads the weights over their neighbours and
 * lets each bone fade out before another takes its place. Cloth over a shoulder needs more than four; `skinWithEight` gives it eight.
 */
import * as B from "three";

/**
 * `merge` maps the number of a bone to one that moves with it, or as good as, so that four are enough. `share(i)` says how much of the
 * new weights point `i` takes, 0 to 1; a point with 0 keeps its own. `many` bones are kept for a point: 4, or 8 for `skinWithEight`.
 */
export function evenWeights(geometry, rounds, { merge = new Map(), share = () => 1, many = 4 } = {}) {
  const { skinIndex, skinWeight, position } = geometry.attributes,
    index = geometry.index;
  const count = position.count;
  const part = Float32Array.from({ length: count }, (_, i) => share(i));
  const bones = [],
    slot = new Map(),
    boneAt = (i, k) => merge.get(skinIndex.getComponent(i, k)) ?? skinIndex.getComponent(i, k);
  for (let i = 0; i < count; i++)
    for (let k = 0; k < 4; k++) {
      const bone = boneAt(i, k);
      if (part[i] && skinWeight.getComponent(i, k) > 0 && !slot.has(bone)) slot.set(bone, bones.push(bone) - 1);
    }
  const n = bones.length;
  let now = new Float32Array(count * n),
    next = new Float32Array(count * n);
  const degree = new Float32Array(count);
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) if (slot.has(boneAt(i, k))) now[i * n + slot.get(boneAt(i, k))] += skinWeight.getComponent(i, k); // prettier-ignore
  const edges = [];
  for (let t = 0; t < index.count; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = index.getX(t + k),
        b = index.getX(t + ((k + 1) % 3));
      if (!part[a] && !part[b]) continue;
      edges.push(a, b);
      degree[a]++;
      degree[b]++;
    }
  for (let round = 0; round < rounds; round++) {
    next.fill(0);
    for (let e = 0; e < edges.length; e += 2) {
      const a = edges[e] * n,
        b = edges[e + 1] * n;
      for (let k = 0; k < n; k++) {
        next[a + k] += now[b + k];
        next[b + k] += now[a + k];
      }
    }
    for (let i = 0; i < count; i++) {
      const w = degree[i] ? 0.5 * part[i] : 0;
      for (let k = 0; k < n; k++) next[i * n + k] = now[i * n + k] * (1 - w) + (w ? (next[i * n + k] / degree[i]) * w : 0);
    }
    [now, next] = [next, now];
  }
  const joints = new Uint16Array(count * many),
    weights = new Float32Array(count * many);
  for (let i = 0; i < count; i++) {
    if (!part[i]) {
      for (let k = 0; k < 4; k++) {
        joints[i * many + k] = skinIndex.getComponent(i, k);
        weights[i * many + k] = skinWeight.getComponent(i, k);
      }
      continue;
    }
    const all = bones.map((bone, k) => [bone, now[i * n + k]]).sort((a, b) => b[1] - a[1]);
    const out = all[many]?.[1] ?? 0;
    const best = all.slice(0, many).map(([bone, w]) => [bone, w - out]);
    const sum = best.reduce((s, x) => s + x[1], 0);
    best.forEach(([bone, w], k) => {
      joints[i * many + k] = bone;
      weights[i * many + k] = w / sum;
    });
  }
  const four = (list, from) => list.filter((_, i) => i % many >= from && i % many < from + 4);
  geometry.setAttribute("skinIndex", new B.BufferAttribute(four(joints, 0), 4));
  geometry.setAttribute("skinWeight", new B.BufferAttribute(four(weights, 0), 4));
  if (many < 8) return;
  geometry.setAttribute("skinIndexB", new B.BufferAttribute(four(joints, 4), 4));
  geometry.setAttribute("skinWeightB", new B.BufferAttribute(four(weights, 4), 4));
}

/** Makes one of the kit's glass materials move with all eight bones of its points. */
export function skinWithEight(material) {
  const sum = (index, weight) => [..."xyzw"].map((c) => `skinAll += ${weight}.${c} * getBoneMatrix(${index}.${c});`).join(" ");
  material.vertexShader =
    "attribute vec4 skinIndexB, skinWeightB;\n" +
    material.vertexShader
      .replace(
        "#include <skinbase_vertex>",
        `mat4 skinAll = mat4(0.0); ${sum("skinIndex", "skinWeight")} ${sum("skinIndexB", "skinWeightB")} skinAll = bindMatrixInverse * skinAll * bindMatrix;`,
      ) // prettier-ignore
      .replace("#include <skinnormal_vertex>", "objectNormal = (skinAll * vec4(objectNormal, 0.0)).xyz;")
      .replace("#include <skinning_vertex>", "transformed = (skinAll * vec4(transformed, 1.0)).xyz;");
}
