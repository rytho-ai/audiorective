/** What passes into the bass: every vertex of the glass player against the solid wood, in the bass's own space. */
import * as THREE from "three";
import type { Human } from "../../glass-kit/src/human";
import { bodyShape, fretX, SCALE, type Bass } from "../src/bass";

const outline = bodyShape().getPoints(24);
/** Distance to the outline, positive inside. */
function inside2d(x: number, y: number): number {
  let inside = false,
    near = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]!,
      b = outline[j]!;
    if (a.y > y !== b.y > y && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    near = Math.min(near, Math.hypot(x - a.x - dx * u, y - a.y - dy * u));
  }
  return inside ? near : -near;
}

/** How deep a point is in the body or the neck, metres; 0 outside. */
export function depth(p: THREE.Vector3): number {
  let d = 0;
  if (p.z > -0.046 && p.z < 0 && p.x > -0.11 && p.x < 0.41 && Math.abs(p.y) < 0.19) d = Math.max(0, Math.min(inside2d(p.x, p.y), -p.z, p.z + 0.046));
  if (p.x > 0.252 && p.x < SCALE) {
    const half = THREE.MathUtils.lerp(0.064, 0.042, THREE.MathUtils.clamp((p.x - fretX(20)) / (SCALE - fretX(20)), 0, 1)) / 2;
    if (Math.abs(p.y) < half) {
      const back = 0.0125 - 0.023 * Math.sqrt(1 - (p.y / half) ** 2);
      d = Math.max(d, Math.min(half - Math.abs(p.y), 0.0165 - p.z, p.z - back));
    }
  }
  return Math.max(0, d);
}

const PARTS: [string, RegExp][] = [
  ["left thumb", /^finger1-\d\.L$/],
  ["right thumb", /^finger1-\d\.R$/],
  ["left fingers", /^finger[2-5]-\d\.L$/],
  ["right fingers", /^finger[2-5]-\d\.R$/],
  ["left hand", /^(wrist|metacarpal\d)\.L$/],
  ["right hand", /^(wrist|metacarpal\d)\.R$/],
  ["left forearm", /^lowerarm0\d\.L$/],
  ["right forearm", /^lowerarm0\d\.R$/],
  ["upper arms", /^(upperarm0\d|shoulder01)\.[LR]$/],
  ["thighs", /^(upperleg0\d|lowerleg0\d)\.[LR]$/],
  ["trunk", /./],
];

export function watch(human: Human, bass: Bass, only?: RegExp) {
  const layers: { mesh: THREE.SkinnedMesh; samples: { i: number; part: string }[] }[] = [];
  for (const name of ["skin", "shirt", "trousers"]) {
    const mesh = human.meshes[name]!;
    const samples: { i: number; part: string }[] = [];
    layers.push({ mesh, samples });
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    for (let i = 0; i < position!.count; i++) {
      let best = 0;
      for (let c = 1; c < 4; c++) if (skinWeight!.getComponent(i, c) > skinWeight!.getComponent(i, best)) best = c;
      const bone = mesh.skeleton.bones[skinIndex!.getComponent(i, best)]!.name;
      const part = PARTS.find(([, r]) => r.test(bone))![0];
      if (!only || only.test(part)) samples.push({ i, part });
    }
  }
  const p = new THREE.Vector3();
  const rest = new THREE.Vector3();
  const moved = new THREE.Vector3();
  /** The deepest each part is in the bass in the pose she is in now, metres. */
  return (worst: Record<string, number>) => {
    const into = bass.group.matrixWorld.clone().invert();
    for (const { mesh, samples } of layers) {
      // Every vertex shares these, so the bones are worked out once a pose. `getVertexPosition` works them out again for each vertex.
      const toBass = into.clone().multiply(mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
      const bones = mesh.skeleton.bones.map((bone, b) =>
        toBass.clone().multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[b]!).multiply(mesh.bindMatrix),
      );
      const { skinIndex, skinWeight } = mesh.geometry.attributes;
      for (const { i, part } of samples) {
        THREE.Mesh.prototype.getVertexPosition.call(mesh, i, rest);
        p.set(0, 0, 0);
        for (let c = 0; c < 4; c++) {
          const weight = skinWeight!.getComponent(i, c);
          if (weight) p.addScaledVector(moved.copy(rest).applyMatrix4(bones[skinIndex!.getComponent(i, c)]!), weight);
        }
        // quick way out: nowhere near the instrument
        if (p.z < -0.05 || p.z > 0.02 || p.x < -0.12 || p.x > SCALE || Math.abs(p.y) > 0.2) continue;
        const d = depth(p);
        if (d > (worst[part] ?? 0)) worst[part] = d;
      }
    }
    return worst;
  };
}
