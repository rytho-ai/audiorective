/**
 * A four-string electric bass at true size, and a small tube combo to stand beside it.
 *
 * Local frame of `group`, metres: the bridge saddles are at x = 0 and the nut at x = SCALE, x runs toward the headstock,
 * z comes out of the front, and +y is the thick E string's side, so that the frame is a rotation (not a mirror image) of a
 * right-handed bass held by a player facing +z: the E string on top, the G string underneath.
 */
import * as THREE from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export const SCALE = 0.864;
export const FRET_COUNT = 20;
export const PLUCK_X = 0.135;
const BOARD = 0.0165;
const FRET_TOP = 0.0179;
/** Distance of fret n from the saddles: equal temperament. Fractions are positions between frets (slides). */
export const fretX = (n: number) => SCALE * 2 ** (-n / 12);
const spacing = (x: number) => 0.019 - 0.0085 * THREE.MathUtils.clamp(x / SCALE, 0, 1);
export const stringY = (string: number, x: number) => (1.5 - string) * spacing(x);
export const stringZ = (x: number) => 0.0245 - 0.004 * (x / SCALE);
const RADII = [0.00135, 0.0011, 0.00088, 0.00068];
/** Visible vibration in Hz: far below the sound, so frames catch it; thick strings slower. */
const SHIVER = [13.3, 16.1, 19.7, 23.9];
const DECAY = [2.6, 2.3, 1.9, 1.5];
const SWING = [0.0052, 0.0044, 0.0036, 0.003];

/** Where the string is pressed for `fret`: just behind the fret wire. Fret 0 is the touch point of a resting finger. */
export function fretPoint(string: number, fret: number, out = new THREE.Vector3()): THREE.Vector3 {
  if (fret <= 0) {
    const x = fretX(1) + 0.012;
    return out.set(x, stringY(string, x), stringZ(x));
  }
  const x = fretX(fret) + Math.min(0.012, 0.35 * (fretX(fret - 1) - fretX(fret)));
  return out.set(x, stringY(string, x), FRET_TOP + 0.0006);
}
/** A point of the open string: u = 0 at the saddle, 1 at the nut. */
export function stringPoint(string: number, u: number, out = new THREE.Vector3()): THREE.Vector3 {
  const x = u * SCALE;
  return out.set(x, stringY(string, x), stringZ(x));
}
export const pluckPoint = (string: number, out = new THREE.Vector3()) => stringPoint(string, PLUCK_X / SCALE, out);

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d", { willReadFrequently: true })!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}
function noise(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

const chrome = () => new THREE.MeshStandardMaterial({ color: 0xdfe4ea, metalness: 1, roughness: 0.22 });
function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}
/** A cylinder whose axis is z. */
function post(parent: THREE.Object3D, r: number, h: number, mat: THREE.Material, x: number, y: number, z: number, r2 = r) {
  const m = add(parent, new THREE.CylinderGeometry(r2, r, h, 24), mat, x, y, z);
  m.rotation.x = Math.PI / 2;
  return m;
}
function extruded(shape: THREE.Shape, depth: number, bevel: number) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 5,
    curveSegments: 40,
  });
  // smooth the curved flanks, keep the real edges, and keep the two faces dead flat (their long thin triangles
  // would otherwise smear the bevel's normals across the whole top in streaks of glare)
  const out = toCreasedNormals(geo, Math.PI / 5);
  const position = out.attributes.position!,
    normal = out.attributes.normal!;
  const caps = out.groups.find((g) => g.materialIndex === 0);
  if (caps) for (let i = caps.start; i < caps.start + caps.count; i++) normal.setXYZ(i, 0, 0, position.getZ(i) > depth / 2 ? 1 : -1);
  return out;
}

/** The outline of the body in the bass's x, y; the wood spans z = -0.046 to 0. */
export function bodyShape() {
  const s = new THREE.Shape();
  s.moveTo(0.29, 0.038);
  s.bezierCurveTo(0.31, 0.07, 0.34, 0.11, 0.368, 0.112);
  s.bezierCurveTo(0.4, 0.112, 0.352, 0.148, 0.27, 0.13);
  s.bezierCurveTo(0.2, 0.112, 0.15, 0.092, 0.1, 0.122);
  s.bezierCurveTo(0.03, 0.172, -0.095, 0.18, -0.102, 0.035);
  s.bezierCurveTo(-0.112, -0.115, -0.07, -0.178, 0.015, -0.17);
  s.bezierCurveTo(0.09, -0.163, 0.095, -0.11, 0.155, -0.112);
  s.bezierCurveTo(0.21, -0.116, 0.25, -0.128, 0.29, -0.098);
  s.bezierCurveTo(0.318, -0.072, 0.295, -0.062, 0.268, -0.058);
  s.bezierCurveTo(0.235, -0.05, 0.255, -0.038, 0.29, -0.036);
  s.closePath();
  return s;
}

/** Amber heart, red-brown ring, near-black edge: painted from the outline itself so it follows every curve. */
function sunburst() {
  const x0 = -0.12,
    y0 = -0.2,
    w = 0.52,
    h = 0.4,
    k = 1024 / w;
  const t = canvasTexture(1024, Math.round(h * k), (c) => {
    const px = (x: number) => (x - x0) * k,
      py = (y: number) => (y0 + h - y) * k;
    const outline = () => {
      c.beginPath();
      bodyShape()
        .getPoints(48)
        .forEach((p, i) => (i ? c.lineTo(px(p.x), py(p.y)) : c.moveTo(px(p.x), py(p.y))));
      c.closePath();
    };
    const g = c.createRadialGradient(px(0.1), py(0), 10, px(0.1), py(0), 0.26 * k);
    g.addColorStop(0, "#d99a3c");
    g.addColorStop(0.45, "#b4621c");
    g.addColorStop(1, "#5a1d0c");
    c.fillStyle = g;
    c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    const rnd = noise(11);
    for (let i = 0; i < 520; i++) {
      // grain running the length of the body
      c.strokeStyle = `rgba(${rnd() < 0.5 ? "60,20,4" : "255,190,90"},${0.03 + 0.09 * rnd()})`;
      c.lineWidth = 0.5 + 2.5 * rnd();
      const y = rnd() * c.canvas.height;
      c.beginPath();
      c.moveTo(0, y);
      c.bezierCurveTo(300, y + 30 * (rnd() - 0.5), 700, y + 30 * (rnd() - 0.5), 1024, y + 20 * (rnd() - 0.5));
      c.stroke();
    }
    outline();
    c.clip();
    c.filter = "blur(22px)";
    c.strokeStyle = "rgba(22,6,4,0.96)";
    c.lineWidth = 0.062 * k;
    outline();
    c.stroke();
    c.filter = "blur(8px)";
    c.lineWidth = 0.022 * k;
    outline();
    c.stroke();
  });
  t.repeat.set(1 / w, 1 / h);
  t.offset.set(-x0 / w, -y0 / h);
  return t;
}

/** A string as a tube whose centreline can be rewritten every frame. */
class Cord {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly nor: Float32Array;
  constructor(
    private readonly count: number,
    private readonly radius: number,
    material: THREE.Material,
    private readonly sides = 6,
    private readonly flat = 1,
  ) {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(count * sides * 3);
    this.nor = new Float32Array(count * sides * 3);
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    const index: number[] = [];
    for (let i = 0; i < count - 1; i++)
      for (let j = 0; j < sides; j++) {
        const a = i * sides + j,
          b = i * sides + ((j + 1) % sides);
        index.push(a, b, a + sides, b, b + sides, a + sides);
      }
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
  }
  set(points: readonly THREE.Vector3[]) {
    const t = new THREE.Vector3(),
      u = new THREE.Vector3(),
      v = new THREE.Vector3(),
      z = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < this.count; i++) {
      const p = points[i]!;
      t.subVectors(points[Math.min(i + 1, this.count - 1)]!, points[Math.max(i - 1, 0)]!).normalize();
      u.crossVectors(z, t).normalize();
      v.crossVectors(t, u);
      for (let j = 0; j < this.sides; j++) {
        const a = (j / this.sides) * Math.PI * 2;
        const c = Math.cos(a),
          s = Math.sin(a) * this.flat;
        const o = (i * this.sides + j) * 3;
        this.pos[o] = p.x + (u.x * c + v.x * s) * this.radius;
        this.pos[o + 1] = p.y + (u.y * c + v.y * s) * this.radius;
        this.pos[o + 2] = p.z + (u.z * c + v.z * s) * this.radius;
        this.nor[o] = u.x * c + v.x * s;
        this.nor[o + 1] = u.y * c + v.y * s;
        this.nor[o + 2] = u.z * c + v.z * s;
      }
    }
    this.mesh.geometry.attributes.position!.needsUpdate = true;
    this.mesh.geometry.attributes.normal!.needsUpdate = true;
  }
}

const SPAN = 28;
const HEAD_POSTS = [0, 1, 2, 3].map((i) => new THREE.Vector3(SCALE + 0.046 + 0.037 * i, 0.024 - 0.0062 * i, 0.0215));

export interface BassString {
  readonly index: number;
  /** The stopped fret (0 open; fractions during a slide). */
  fret: number;
  /** Current swing of the middle of the string, metres. */
  amplitude: number;
}

export function createBass() {
  const group = new THREE.Group();
  group.name = "bass";

  // ---------- body ----------
  const lacquer = new THREE.MeshPhysicalMaterial({ map: sunburst(), roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const side = new THREE.MeshPhysicalMaterial({ color: 0x1d0a06, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const body = extruded(bodyShape(), 0.03, 0.008);
  body.translate(0, 0, -0.038);
  add(group, body, [lacquer, side]);

  const tortoise = new THREE.MeshPhysicalMaterial({
    map: canvasTexture(
      256,
      256,
      (c) => {
        c.fillStyle = "#1c0b07";
        c.fillRect(0, 0, 256, 256);
        const rnd = noise(3);
        c.filter = "blur(2px)";
        for (let i = 0; i < 700; i++) {
          c.fillStyle = `rgba(${90 + 90 * rnd()},${30 + 40 * rnd()},8,${0.08 + 0.22 * rnd()})`;
          c.beginPath();
          c.ellipse(rnd() * 256, rnd() * 256, 3 + 14 * rnd(), 2 + 5 * rnd(), 0.5 + rnd(), 0, 7);
          c.fill();
        }
      },
      [9, 9],
    ),
    roughness: 0.25,
    clearcoat: 1,
  });
  const guard = new THREE.Shape();
  guard.moveTo(0.285, -0.035);
  guard.bezierCurveTo(0.25, -0.038, 0.225, -0.048, 0.235, -0.066);
  guard.bezierCurveTo(0.245, -0.098, 0.2, -0.1, 0.15, -0.092);
  guard.bezierCurveTo(0.11, -0.088, 0.1, -0.07, 0.105, -0.045);
  guard.lineTo(0.11, 0.07);
  guard.bezierCurveTo(0.13, 0.092, 0.2, 0.095, 0.27, 0.104);
  guard.bezierCurveTo(0.3, 0.108, 0.3, 0.085, 0.285, 0.072);
  guard.bezierCurveTo(0.27, 0.06, 0.268, 0.045, 0.285, 0.036);
  guard.closePath();
  add(group, extruded(guard, 0.0022, 0.0004), tortoise, 0, 0, 0.0003);

  // ---------- neck, board, frets ----------
  const maple = new THREE.MeshPhysicalMaterial({ color: 0xc89258, roughness: 0.38, clearcoat: 0.6 });
  const rosewood = new THREE.MeshStandardMaterial({
    map: canvasTexture(1024, 128, (c) => {
      c.fillStyle = "#3a1f16";
      c.fillRect(0, 0, 1024, 128);
      const rnd = noise(29);
      for (let i = 0; i < 700; i++) {
        c.strokeStyle = `rgba(${rnd() < 0.55 ? "10,4,2" : "120,70,45"},${0.15 + 0.3 * rnd()})`;
        c.lineWidth = 0.5 + 1.5 * rnd();
        const x = rnd() * 1024,
          y = rnd() * 128;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + 30 + 120 * rnd(), y + 3 * (rnd() - 0.5));
        c.stroke();
      }
    }),
    roughness: 0.55,
  });
  const HEEL = 0.252;
  const width = (x: number) => THREE.MathUtils.lerp(0.064, 0.042, THREE.MathUtils.clamp((x - fretX(20)) / (SCALE - fretX(20)), 0, 1));
  /** A lofted bar along x: `ring(x)` gives the closed cross-section in (y, z). */
  const loft = (x0: number, x1: number, steps: number, ring: (x: number) => [number, number][]) => {
    const points: number[] = [],
      uv: number[] = [],
      index: number[] = [];
    let n = 0;
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps,
        r = ring(x);
      n = r.length;
      r.forEach(([y, z], j) => {
        points.push(x, y, z);
        uv.push(i / steps, j / n);
      });
    }
    for (let i = 0; i < steps; i++)
      for (let j = 0; j < n; j++) {
        const a = i * n + j,
          b = i * n + ((j + 1) % n);
        index.push(a, a + n, b, b, a + n, b + n);
      }
    for (let j = 1; j < n - 1; j++) {
      index.push(0, j, j + 1);
      const e = steps * n;
      index.push(e, e + j + 1, e + j);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    return flat;
  };
  const back = loft(HEEL, SCALE + 0.012, 40, (x) => {
    const w = width(x) / 2;
    const ring: [number, number][] = [];
    for (let i = 0; i <= 14; i++) {
      const a = Math.PI + (Math.PI * i) / 14;
      ring.push([-w * Math.cos(a), 0.0125 + 0.023 * Math.sin(a)]);
    }
    return ring.reverse();
  });
  add(group, back, maple);
  const board = loft(HEEL, SCALE, 40, (x) => {
    const w = width(x) / 2 + 0.0002;
    return [
      [-w, 0.0125],
      [w, 0.0125],
      [w, BOARD - 0.0006],
      [w * 0.5, BOARD],
      [-w * 0.5, BOARD],
      [-w, BOARD - 0.0006],
    ];
  });
  add(group, board, rosewood);
  const wire = chrome();
  const frets: number[] = [];
  for (let n = 1; n <= FRET_COUNT; n++) {
    const x = fretX(n);
    frets.push(x);
    add(group, new THREE.CylinderGeometry(0.0012, 0.0012, width(x), 10), wire, x, 0, FRET_TOP - 0.0012);
  }
  const pearl = new THREE.MeshPhysicalMaterial({ color: 0xf1ead8, roughness: 0.2, clearcoat: 1 });
  for (const n of [3, 5, 7, 9, 12, 15, 17, 19]) {
    const x = (fretX(n) + fretX(n - 1)) / 2;
    for (const y of n === 12 ? [-0.011, 0.011] : [0]) post(group, 0.0038, 0.0006, pearl, x, y, BOARD + 0.0001);
  }
  const bone = new THREE.MeshStandardMaterial({ color: 0xeadfc4, roughness: 0.5 });
  add(group, new THREE.BoxGeometry(0.005, width(SCALE), 0.009), bone, SCALE + 0.0025, 0, 0.0155);

  // ---------- headstock and four open tuners ----------
  const head = new THREE.Shape();
  const L = SCALE + 0.004;
  head.moveTo(L, 0.021);
  head.bezierCurveTo(L + 0.025, 0.022, L + 0.028, 0.042, L + 0.055, 0.043);
  head.lineTo(L + 0.158, 0.037);
  head.bezierCurveTo(L + 0.182, 0.052, L + 0.208, 0.035, L + 0.19, 0.008);
  head.bezierCurveTo(L + 0.176, -0.016, L + 0.15, -0.024, L + 0.12, -0.02);
  head.bezierCurveTo(L + 0.08, -0.014, L + 0.04, -0.018, L, -0.021);
  head.closePath();
  add(group, extruded(head, 0.01, 0.002), maple, 0, 0, -0.002);
  const steel = chrome();
  const dull = new THREE.MeshStandardMaterial({ color: 0xaab0b8, metalness: 1, roughness: 0.4 });
  HEAD_POSTS.forEach((p) => {
    post(group, 0.0075, 0.002, dull, p.x, p.y, 0.011); // bushing
    post(group, 0.0038, 0.02, steel, p.x, p.y, 0.019); // string post
    post(group, 0.0052, 0.0025, steel, p.x, p.y, 0.029);
    post(group, 0.01, 0.006, dull, p.x, p.y, -0.006); // open gear plate behind
    add(group, new THREE.TorusGeometry(0.0075, 0.0022, 8, 20), steel, p.x + 0.004, p.y + 0.004, -0.011);
    const shaft = add(group, new THREE.CylinderGeometry(0.0032, 0.0032, 0.062, 12), steel, p.x, p.y + 0.038, -0.01);
    shaft.name = "shaft";
    // the cloverleaf button, flat toward the player
    const key = new THREE.Shape();
    key.absellipse(0, 0, 0.0155, 0.0135, 0, Math.PI * 2);
    add(group, extruded(key, 0.003, 0.0014), steel, p.x, p.y + 0.078, -0.0115);
  });

  // ---------- bridge, pickups, controls ----------
  add(group, new THREE.BoxGeometry(0.062, 0.088, 0.004), steel, -0.022, 0, 0.002);
  add(group, new THREE.BoxGeometry(0.008, 0.086, 0.014), steel, -0.048, 0, 0.008);
  for (let i = 0; i < 4; i++) {
    const y = stringY(i, 0);
    add(group, new THREE.BoxGeometry(0.02, 0.015, 0.008), dull, -0.004, y, 0.008);
    add(group, new THREE.CylinderGeometry(0.0048, 0.0048, 0.015, 16), steel, 0, y, stringZ(0) - RADII[i]! - 0.0048);
    for (const s of [-1, 1]) post(group, 0.0016, 0.012, steel, 0, y + s * 0.0055, 0.012);
    const screw = add(group, new THREE.CylinderGeometry(0.0022, 0.0022, 0.034, 8), dull, -0.03, y, 0.009);
    screw.rotation.z = Math.PI / 2;
  }
  const bobbin = new THREE.MeshPhysicalMaterial({ color: 0x101113, roughness: 0.32, clearcoat: 0.6 });
  const pickup = (x: number, y: number, w: number, h: number, poles: number[]) => {
    const s = new THREE.Shape();
    const a = w / 2,
      b = h / 2,
      r = 0.008;
    s.moveTo(-a + r, -b);
    s.lineTo(a - r, -b);
    s.quadraticCurveTo(a, -b, a, -b + r);
    s.lineTo(a, b - r);
    s.quadraticCurveTo(a, b, a - r, b);
    s.lineTo(-a + r, b);
    s.quadraticCurveTo(-a, b, -a, b - r);
    s.lineTo(-a, -b + r);
    s.quadraticCurveTo(-a, -b, -a + r, -b);
    add(group, extruded(s, 0.013, 0.0015), bobbin, x, y, 0.002);
    for (const i of poles) for (const d of [-0.0042, 0.0042]) post(group, 0.0026, 0.001, dull, x, stringY(i, x) + d, 0.0168);
  };
  pickup(0.2, 0.019, 0.03, 0.05, [0, 1]); // split neck pickup, offset halves
  pickup(0.168, -0.019, 0.03, 0.05, [2, 3]);
  pickup(0.075, 0, 0.022, 0.094, [0, 1, 2, 3]);
  const plate = new THREE.Shape();
  plate.moveTo(-0.075, -0.09);
  plate.bezierCurveTo(-0.07, -0.075, 0.0, -0.075, 0.045, -0.085);
  plate.bezierCurveTo(0.085, -0.095, 0.09, -0.125, 0.06, -0.135);
  plate.bezierCurveTo(0.02, -0.15, -0.075, -0.13, -0.075, -0.09);
  add(group, extruded(plate, 0.0016, 0.0005), steel, 0, 0, 0.0008);
  const knobs: THREE.Object3D[] = [];
  for (const [x, y] of [
    [0.048, -0.11],
    [0.006, -0.11],
    [-0.038, -0.108],
  ] as const) {
    const knob = new THREE.Group();
    knob.position.set(x, y, 0.004);
    post(knob, 0.0125, 0.015, steel, 0, 0, 0.0085, 0.0112);
    post(knob, 0.0098, 0.0015, dull, 0, 0, 0.0167);
    add(knob, new THREE.BoxGeometry(0.0016, 0.008, 0.0012), bobbin, 0, 0.0052, 0.0176);
    group.add(knob);
    knobs.push(knob);
  }
  post(group, 0.009, 0.006, steel, -0.072, -0.125, 0.001);
  const strapButtons = [new THREE.Vector3(0.372, 0.128, -0.022), new THREE.Vector3(-0.113, 0.01, -0.022)];
  for (const b of strapButtons) {
    post(group, 0.008, 0.008, steel, b.x, b.y, b.z);
    add(group, new THREE.SphereGeometry(0.0085, 16, 10), steel, b.x, b.y, b.z);
  }

  // ---------- strings ----------
  const wound = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 1, roughness: 0.3 });
  const haze = new THREE.MeshBasicMaterial({ color: 0xfff0d0, transparent: true, opacity: 0.3, depthWrite: false });
  const strings: BassString[] = [];
  const cords = RADII.map((r, i) => {
    const main = new Cord(SPAN + 5, r, wound);
    const blur = [new Cord(SPAN + 5, r * 0.8, haze, 4), new Cord(SPAN + 5, r * 0.8, haze, 4)];
    group.add(main.mesh, blur[0]!.mesh, blur[1]!.mesh);
    strings.push({ index: i, fret: 0, amplitude: 0 });
    return { main, blur };
  });
  const line = Array.from({ length: SPAN + 5 }, () => new THREE.Vector3());
  const stop = new THREE.Vector3();
  function shape(i: number, offset: number, second: number) {
    const fret = strings[i]!.fret;
    const x1 = fret > 0.01 ? fretX(fret) : SCALE;
    stop.set(x1, stringY(i, x1), fret > 0.01 ? FRET_TOP + RADII[i]! * 0.5 : stringZ(SCALE));
    line[0]!.set(-0.047, stringY(i, 0), 0.009);
    for (let k = 0; k <= SPAN; k++) {
      const u = k / SPAN;
      const p = line[k + 1]!.set(x1 * u, stringY(i, x1 * u), THREE.MathUtils.lerp(stringZ(0), stop.z, u));
      const bend = offset * Math.sin(Math.PI * u) + second * Math.sin(2 * Math.PI * u);
      p.y += bend;
      p.z += bend * 0.35;
    }
    line[SPAN + 2]!.set(SCALE, stringY(i, SCALE), stringZ(SCALE));
    line[SPAN + 3]!.set(SCALE + 0.006, stringY(i, SCALE), stringZ(SCALE) - 0.001);
    line[SPAN + 4]!.copy(HEAD_POSTS[i]!);
    return line;
  }
  /** Draw string i stopped at `fret`, swinging `amplitude` metres at `phase` radians. */
  function setString(i: number, fret: number, amplitude: number, phase: number) {
    const s = strings[i]!;
    s.fret = fret;
    s.amplitude = amplitude;
    const c = cords[i]!;
    const swingNow = amplitude * Math.sin(phase);
    c.main.set(shape(i, swingNow, amplitude * 0.22 * Math.sin(2.02 * phase)));
    const seen = amplitude > 0.0004;
    c.blur.forEach((b, k) => {
      b.mesh.visible = seen;
      if (seen) b.set(shape(i, amplitude * (k ? -0.85 : 0.85), 0));
    });
  }
  const swingOf = (string: number, velocity: number, age: number, held: number) =>
    SWING[string]! *
    Math.min(1, velocity * 1.15) *
    Math.exp(-Math.max(0, age) / (velocity < 0.2 ? 0.05 : DECAY[string]!)) *
    Math.exp(-Math.max(0, age - held) / 0.04);
  const phaseOf = (string: number, age: number) => Math.PI / 2 + age * SHIVER[string]! * Math.PI * 2;

  // strings played by hand: each remembers its last pluck
  const live = RADII.map(() => ({ age: 99, velocity: 0, held: Infinity }));
  for (let i = 0; i < 4; i++) setString(i, 0, 0, 0);

  return {
    group,
    strings,
    frets,
    knobs,
    strapButtons,
    /** Where a plucking thumb rests: the top of the neck pickup by the E string. */
    thumbRest: new THREE.Vector3(0.205, 0.046, 0.017),
    fretPoint,
    stringPoint,
    pluckPoint,
    setString,
    swingOf,
    phaseOf,
    pluck(string: number, velocity: number, fret = strings[string]!.fret) {
      live[string] = { age: 0, velocity, held: Infinity };
      strings[string]!.fret = fret;
    },
    /** Change the stopped fret of a ringing string. */
    fret(string: number, fret: number) {
      strings[string]!.fret = fret;
    },
    release(string: number) {
      const l = live[string]!;
      l.held = Math.min(l.held, l.age);
    },
    update(dt: number) {
      for (let i = 0; i < 4; i++) {
        const l = live[i]!;
        if (l.age > 8) continue;
        l.age += dt;
        const amp = swingOf(i, l.velocity, l.age, l.held);
        setString(i, strings[i]!.fret, amp < 0.0002 ? 0 : amp, phaseOf(i, l.age));
        if (amp < 0.0002) l.age = 99;
      }
    },
  };
}
export type Bass = ReturnType<typeof createBass>;

/** A small tube combo, standing on y = 0 and facing +z: about 0.46 wide, 0.47 tall. */
export function createAmp() {
  const g = new THREE.Group();
  g.name = "amp";
  const grain = (seed: number, base: string, a: string, b: string, n: number) =>
    canvasTexture(
      256,
      256,
      (c) => {
        c.fillStyle = base;
        c.fillRect(0, 0, 256, 256);
        const rnd = noise(seed);
        for (let i = 0; i < n; i++) {
          c.fillStyle = rnd() < 0.5 ? a : b;
          c.fillRect(rnd() * 256, rnd() * 256, 2, 2);
        }
      },
      [3, 3],
    );
  const tolex = new THREE.MeshStandardMaterial({ map: grain(5, "#1b1a1d", "#09090a", "#34323a", 9000), roughness: 0.7 });
  const cloth = new THREE.MeshStandardMaterial({
    map: canvasTexture(
      64,
      64,
      (c) => {
        c.fillStyle = "#4b3a28";
        c.fillRect(0, 0, 64, 64);
        c.fillStyle = "#a58a5c";
        for (let y = 0; y < 64; y += 8) for (let x = (y / 8) % 2 ? 4 : 0; x < 64; x += 8) c.fillRect(x, y, 4, 6);
      },
      [12, 8],
    ),
    roughness: 0.9,
  });
  const cream = new THREE.MeshStandardMaterial({ color: 0xe6d8b2, roughness: 0.55 });
  const steel = chrome();
  const rounded = (w: number, h: number, d: number, r: number) => {
    const s = new THREE.Shape();
    const a = w / 2 - r,
      b = h / 2 - r;
    s.absarc(a, b, r, 0, Math.PI / 2);
    s.absarc(-a, b, r, Math.PI / 2, Math.PI);
    s.absarc(-a, -b, r, Math.PI, Math.PI * 1.5);
    s.absarc(a, -b, r, Math.PI * 1.5, Math.PI * 2);
    return extruded(s, d, 0.006);
  };
  add(g, rounded(0.46, 0.44, 0.22, 0.03), tolex, 0, 0.245, -0.12);
  add(g, rounded(0.405, 0.285, 0.006, 0.02), cream, 0, 0.195, 0.1);
  add(g, rounded(0.39, 0.27, 0.008, 0.016), cloth, 0, 0.195, 0.104);
  add(g, new THREE.BoxGeometry(0.41, 0.075, 0.012), steel, 0, 0.405, 0.108);
  const black = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    post(g, 0.017, 0.022, black, -0.16 + i * 0.056, 0.405, 0.124);
    add(g, new THREE.BoxGeometry(0.003, 0.014, 0.002), cream, -0.16 + i * 0.056, 0.413, 0.136);
  }
  // the window where the valves glow
  add(g, new THREE.BoxGeometry(0.13, 0.055, 0.004), new THREE.MeshStandardMaterial({ color: 0x170a04, roughness: 0.6 }), 0.125, 0.405, 0.115);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffb257 });
  const bulb = new THREE.MeshPhysicalMaterial({ color: 0xbfd4e0, transparent: true, opacity: 0.35, roughness: 0.05 });
  const lamps: THREE.Mesh[] = [];
  for (const x of [0.092, 0.125, 0.158]) {
    lamps.push(add(g, new THREE.CapsuleGeometry(0.0032, 0.018, 4, 8), glow, x, 0.402, 0.12));
    add(g, new THREE.CapsuleGeometry(0.01, 0.026, 6, 14), bulb, x, 0.404, 0.122);
  }
  add(g, new THREE.SphereGeometry(0.007, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5a3a }), 0.038, 0.405, 0.119);
  const handle = add(g, new THREE.TorusGeometry(0.07, 0.009, 10, 32, Math.PI), black, 0, 0.47, -0.02);
  handle.scale.y = 0.45;
  for (const x of [-0.19, 0.19]) for (const z of [-0.09, 0.06]) add(g, new THREE.CylinderGeometry(0.014, 0.012, 0.022, 12), black, x, 0.012, z);
  return g;
}
