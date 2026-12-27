// Plain black shoes. The kit's bodies are barefoot; a pianist at a grand is not. Each shoe is made around the foot it is for: at every step
// from heel to toe a flat sole and an arched upper, wide and high enough for the foot there.
import * as THREE from "three";

/** How far the sole reaches below the bare foot, and how far the upper stands off it. */
export const SOLE = 0.008;
const ROOM = 0.004;
/** The upper ends at this height, and the ankle comes out of it. */
export const COLLAR = 0.068;
const STEPS = 40,
  AROUND = 28;

/** The shoe for one side, hung on its foot bone. */
function shoe(human, side, material) {
  const at = human.meshes.skin.geometry.attributes.position,
    s = side === "R" ? -1 : 1,
    foot = [];
  for (let i = 0; i < at.count; i++) if (at.getX(i) * s > 0 && at.getY(i) < COLLAR + 0.02) foot.push([at.getX(i), at.getY(i), at.getZ(i)]);
  const heel = Math.min(...foot.map((p) => p[2])),
    toe = Math.max(...foot.map((p) => p[2]));
  // how wide and how high the foot is along its length, evened out
  const slices = Array.from({ length: STEPS + 1 }, (_, k) => {
    const z = heel + ((toe - heel) * k) / STEPS,
      near = foot.filter((p) => Math.abs(p[2] - z) < 0.011);
    return [Math.min(...near.map((p) => p[0])), Math.max(...near.map((p) => p[0])), Math.min(COLLAR, Math.max(...near.map((p) => p[1])))];
  });
  const even = (k, c) => {
    let sum = 0,
      all = 0;
    for (let j = -9; j <= 9; j++) {
      const w = Math.exp((-j * j) / 28);
      sum += w * slices[Math.max(0, Math.min(STEPS, k + j))][c];
      all += w;
    }
    return sum / all;
  };
  const position = [],
    index = [],
    rest = human.rest[`foot.${side}`];
  const point = (x, y, z) => position.push(x - rest.x, y - rest.y, z - rest.z);
  for (let k = 0; k <= STEPS; k++) {
    // closer together at both ends, which are round seen from above
    const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / STEPS),
      z = heel - ROOM + (toe - heel + 2.5 * ROOM) * u,
      i = Math.round(u * STEPS),
      [x0, x1, high] = [0, 1, 2].map((c) => even(i, c)),
      round = Math.min(1, Math.sqrt(1 - Math.max(0, 1 - u / 0.13) ** 2.2), Math.sqrt(1 - Math.max(0, 1 - (1 - u) / 0.2) ** 2.2)),
      wide = ((x1 - x0) / 2 + ROOM) * Math.max(0.02, round),
      top = Math.max(0.012, (high + ROOM + SOLE) * (0.55 + 0.45 * round)),
      // the heel is round behind, and the toe stands off the floor a little
      up = 0.007 * Math.max(0, 1 - (z - heel + ROOM) / 0.022) ** 2 + 0.004 * Math.max(0, 1 - (toe - z) / 0.05) ** 2;
    for (let j = 0; j < AROUND; j++) {
      const a = (2 * Math.PI * j) / AROUND,
        c = Math.cos(a),
        v = Math.sin(a);
      // the sole is flat with a small round at its rim, the upper an arch
      const x = Math.sign(c) * Math.abs(c) ** (v < 0 ? 0.35 : 0.75),
        low = up + 0.006,
        y = v < 0 ? up + 0.006 * (1 - Math.abs(v) ** 0.5) : low + (top - low) * v ** 0.8;
      point((x0 + x1) / 2 + wide * x, y - SOLE, z);
      if (k < STEPS) {
        const p = k * AROUND + j,
          q = k * AROUND + ((j + 1) % AROUND);
        index.push(p, q, q + AROUND, p, q + AROUND, p + AROUND);
      }
    }
  }
  for (const [k, turn] of [[0, 1], [STEPS, 0]]) for (let j = 1; j + 1 < AROUND; j++) index.push(k * AROUND, k * AROUND + j + turn, k * AROUND + j + 1 - turn); // prettier-ignore
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  mesh.name = `shoe ${side}`;
  human.bones[`foot.${side}`].add(mesh);
  return mesh;
}

export const createShoes = (human, material) => ["L", "R"].map((side) => shoe(human, side, material));
