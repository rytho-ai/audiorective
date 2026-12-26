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
  const samples: { mesh: THREE.SkinnedMesh; i: number; part: string }[] = [];
  for (const name of ["skin", "shirt", "trousers"]) {
    const mesh = human.meshes[name]!;
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    for (let i = 0; i < position!.count; i++) {
      let best = 0;
      for (let c = 1; c < 4; c++) if (skinWeight!.getComponent(i, c) > skinWeight!.getComponent(i, best)) best = c;
      const bone = mesh.skeleton.bones[skinIndex!.getComponent(i, best)]!.name;
      const part = PARTS.find(([, r]) => r.test(bone))![0];
      if (!only || only.test(part)) samples.push({ mesh, i, part });
    }
  }
  const p = new THREE.Vector3();
  /** The deepest each part is in the bass in the pose she is in now, metres. */
  return (worst: Record<string, number>) => {
    const into = bass.group.matrixWorld.clone().invert();
    for (const s of samples) {
      s.mesh.getVertexPosition(s.i, p).applyMatrix4(s.mesh.matrixWorld).applyMatrix4(into);
      // quick way out: nowhere near the instrument
      if (p.z < -0.05 || p.z > 0.02 || p.x < -0.12 || p.x > SCALE || Math.abs(p.y) > 0.2) continue;
      const d = depth(p);
      if (d > (worst[s.part] ?? 0)) worst[s.part] = d;
    }
    return worst;
  };
}
