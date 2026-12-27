/** What passes into the wood: every vertex of the glass player against the solid parts of the guitar, in its own units. */
import * as THREE from "three";
import type { Human } from "../../glass-kit/src/human";
import {
  BOARD_END,
  BOARD_Z,
  BRIDGE_X,
  HEAD_Z,
  NECK_END,
  NECK_HIGH,
  NECK_LOW,
  NECK_PICKUP,
  NECK_START,
  neckBack,
  NUT_X,
  PICKUP_WIDE,
  PICKUP_Z,
  STRING_Z,
  stringY,
  UNIT,
} from "../src/studio/neck";
import type { Rig } from "./rig";

function inside2d(edge: readonly THREE.Vector2[], x: number, y: number): number {
  let inside = false,
    near = Infinity;
  for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
    const a = edge[i]!,
      b = edge[j]!;
    if (a.y > y !== b.y > y && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    near = Math.min(near, Math.hypot(x - a.x - dx * u, y - a.y - dy * u));
  }
  return inside ? near : -near;
}

export type Wood = Pick<Rig["guitar"], "outline" | "guard">;

/** A plate of the body: its faces at `from` and `to`, its edge `bevel` outside the outline, rounded toward the faces. */
function plate(edge: readonly THREE.Vector2[], p: THREE.Vector3, from: number, to: number, bevel: number): number {
  const face = Math.min(p.z - from, to - p.z);
  if (face <= 0) return 0;
  const round = Math.max(0, bevel - face) / bevel;
  return Math.max(0, Math.min(face, inside2d(edge, p.x, p.y) + bevel * Math.sqrt(1 - round * round)));
}
const box = (p: THREE.Vector3, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  Math.max(0, Math.min(p.x - x0, x1 - p.x, p.y - y0, y1 - p.y, p.z - z0, z1 - p.z));

/** The neck cut across: its round back, and the board on it. */
const section = [...neckBack, [NECK_HIGH, BOARD_Z] as const, [NECK_LOW, BOARD_Z] as const].map(([y, z]) => new THREE.Vector2(y, z));

/** How deep a point (guitar units) is in the body with its plate, the neck, the headstock or the neck pickup, in metres; 0 outside. */
export function depth({ outline, guard }: Wood, p: THREE.Vector3): number {
  return (
    UNIT *
    Math.max(
      plate(outline, p, -0.63, 0.2, 0.15),
      Math.max(0, Math.min(p.x - NECK_START, NECK_END - p.x, p.z < BOARD_Z && p.y > NECK_LOW && p.y < NECK_HIGH ? inside2d(section, p.y, p.z) : 0)),
      box(p, NECK_START, BOARD_END, NECK_LOW, NECK_HIGH, 0.2, BOARD_Z),
      plate(guard, p, 0.145, 0.285, 0.045),
      box(p, NECK_PICKUP - PICKUP_WIDE / 2, NECK_PICKUP + PICKUP_WIDE / 2, 2.61, 4.23, 0.2, PICKUP_Z),
      box(p, -12.4, -10.38, 2.62, 4.24, HEAD_Z - 0.28, HEAD_Z),
    )
  );
}

const PARTS: [string, RegExp][] = [
  ["fretting thumb", /^finger1-\d\.R$/],
  ["fretting fingers", /^finger[2-5]-\d\.R$/],
  ["fretting hand", /^(wrist|metacarpal\d)\.R$/],
  ["fretting forearm", /^lowerarm0\d\.R$/],
  ["picking hand", /^(finger\d-\d|wrist|metacarpal\d)\.L$/],
  ["picking forearm", /^lowerarm0\d\.L$/],
  ["upper arms", /^(upperarm0\d|shoulder01)\.[LR]$/],
  ["legs", /^(upperleg0\d|lowerleg0\d|foot|toe.*)\.[LR]$/],
  ["trunk", /./],
];

export function watch({ human, guitar }: Pick<Rig, "human" | "guitar">, only?: RegExp) {
  const samples: { mesh: THREE.SkinnedMesh; i: number; part: string }[] = [];
  for (const name of ["skin", "shirt", "trousers"]) {
    const mesh = (human as Human).meshes[name]!;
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
  /** The deepest each part is in the wood in the pose he is in now, metres. */
  return (worst: Record<string, number>) => {
    const into = guitar.group.matrixWorld.clone().invert();
    for (const s of samples) {
      s.mesh.getVertexPosition(s.i, p).applyMatrix4(s.mesh.matrixWorld).applyMatrix4(into);
      if (p.x < -12.5 || p.x > 3 || p.y < 0 || p.y > 6.5 || p.z < -0.65 || p.z > PICKUP_Z) continue;
      const d = depth(guitar, p);
      if (d > (worst[s.part] ?? 0)) worst[s.part] = d;
    }
    return worst;
  };
}

const HAND = /^(finger(\d)-\d|wrist|metacarpal\d)\.([LR])$/;
const FINGER = ["", "thumb", "index", "middle", "ring", "pinky"];
/** The skin of both hands, by finger: "index.R" and so on, "palm.R" for the rest of a hand. */
export function hands({ human, guitar }: Pick<Rig, "human" | "guitar">) {
  const mesh = human.meshes.skin!,
    { skinIndex, skinWeight, position } = mesh.geometry.attributes,
    parts: Record<string, number[]> = {};
  for (let i = 0; i < position!.count; i++) {
    let best = 0;
    for (let c = 1; c < 4; c++) if (skinWeight!.getComponent(i, c) > skinWeight!.getComponent(i, best)) best = c;
    const found = HAND.exec(mesh.skeleton.bones[skinIndex!.getComponent(i, best)]!.name);
    if (found) (parts[`${FINGER[Number(found[2] ?? 0)] || "palm"}.${found[3]}`] ??= []).push(i);
  }
  /** Every point of one part in the pose he is in now, in guitar units. */
  const skin = (part: string) => {
    const into = guitar.group.matrixWorld.clone().invert();
    return parts[part]!.map((i) => mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld).applyMatrix4(into));
  };
  return {
    /** How far a part of the fretting hand reaches through the strings, metres: through any of them, or through `string` alone. */
    through(part: string, string?: number): number {
      let deep = 0;
      for (const p of skin(part + ".R"))
        if (
          p.x > NUT_X + 0.05 &&
          p.x < BRIDGE_X - 0.2 &&
          p.z > 0.2 &&
          (string === undefined ? p.y > 3 && p.y < 3.83 : Math.abs(p.y - stringY(string)) < 0.035)
        )
          deep = Math.max(deep, STRING_Z - p.z);
      return deep * UNIT;
    },
    /** How near the two hands come to each other, metres. */
    apart(): number {
      const all = (side: string) => Object.keys(parts).filter((n) => n.endsWith(side)).flatMap(skin); // prettier-ignore
      const left = all("L").filter((_, i) => i % 2 === 0);
      let near = Infinity;
      for (const p of all("R").filter((_, i) => i % 2 === 0)) for (const q of left) near = Math.min(near, p.distanceToSquared(q));
      return Math.sqrt(near) * UNIT;
    },
  };
}

/** How far the fretting wrist is bent: between the line of the forearm and the line to the middle knuckle, degrees. */
export function wristBend(human: Human): number {
  const wrist = human.at("wrist.R");
  const fore = wrist.clone().sub(human.at("lowerarm01.R")),
    hand = human.at("finger3-1.R").sub(wrist);
  return (fore.angleTo(hand) * 180) / Math.PI;
}

/** Inside the desk's top (see room.ts), which has a bay cut out of its far edge for him; studio units. */
const inDesk = (p: THREE.Vector3) =>
  p.y < 0 && p.y > -0.4 && Math.abs(p.x) < 16 && p.z > -3.05 && p.z < 7.95 && !(p.x > -5.3 && p.x < 3.6 && p.z < 1.05);

/** How many points of him, and of the guitar, are inside the desk in the pose he is in now. */
export function onDesk({ human, guitar }: Pick<Rig, "human" | "guitar">): { him: number; guitar: number } {
  const p = new THREE.Vector3(),
    out = { him: 0, guitar: 0 };
  for (const name of ["skin", "shirt", "trousers"]) {
    const mesh = human.meshes[name]!;
    for (let i = 0; i < mesh.geometry.attributes.position!.count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).divideScalar(UNIT);
      if (inDesk(p)) out.him++;
    }
  }
  guitar.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const at = mesh.geometry.attributes.position!;
    for (let i = 0; i < at.count; i++) if (inDesk(p.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld).divideScalar(UNIT))) out.guitar++;
  });
  return out;
}
