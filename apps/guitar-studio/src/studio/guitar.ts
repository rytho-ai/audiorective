import * as THREE from "three";
import {
  BOARD_END,
  BOARD_Z,
  BRIDGE_X,
  FRET_Z,
  FRETS,
  fretX,
  GUARD_Z,
  HEAD_Z,
  NECK_END,
  NECK_HIGH,
  NECK_LOW,
  NECK_MID,
  NECK_PICKUP,
  NECK_START,
  neckBack,
  NUT_X,
  PICKUP_WIDE,
  pickupX,
  SCALE_LENGTH,
  STRING_Z,
  stringRadius,
  stringY,
} from "./neck";

/**
 * No highlight brighter than white. The frosted shirt next to the guitar spreads what is behind it with a few wide samples, and one very
 * bright spot on a polished edge would show up in it as a cluster of squares.
 */
function calm<M extends THREE.Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      "outgoingLight *= min(1.0, 1.25 / max(1e-4, max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b))));\n#include <opaque_fragment>",
    );
  };
  return material;
}

/** A corner sharper than this many radians stays a corner. */
const CORNER = 0.6;
/**
 * A plate cut to `outline`, `depth` thick, with a round edge of `bevel` on both faces and outside the outline. Like an ExtrudeGeometry,
 * but its normals turn smoothly round the edge and along it: on polished lacquer flat facets break every highlight into blocks.
 */
export function roundedPlate(outline: readonly THREE.Vector2[], depth: number, bevel: number, steps = 7): THREE.BufferGeometry {
  let edge = outline.filter((p, i) => i === 0 || p.distanceTo(outline[i - 1]!) > 1e-5);
  if (edge[0]!.distanceTo(edge[edge.length - 1]!) < 1e-5) edge.pop();
  if (THREE.ShapeUtils.isClockWise(edge)) edge = edge.reverse();
  const n = edge.length,
    position: number[] = [],
    normal: number[] = [],
    index: number[] = [];
  const out = edge.map((p, i) => {
    const q = edge[(i + 1) % n]!;
    return new THREE.Vector2(q.y - p.y, p.x - q.x).normalize();
  });
  // one line of the edge for each point, two at a corner
  const lines: { p: THREE.Vector2; to: THREE.Vector2; n: THREE.Vector2 }[] = [];
  const joins: [number, number][] = [];
  let open = -1;
  edge.forEach((p, i) => {
    const a = out[(i + n - 1) % n]!,
      b = out[i]!,
      to = a.clone().add(b).normalize();
    // the edge moves outward by the bevel, so a corner moves further
    to.multiplyScalar(1 / Math.max(0.5, to.dot(a)));
    const sharp = a.dot(b) < Math.cos(CORNER);
    lines.push({ p, to, n: sharp ? a : to.clone().normalize() });
    if (open >= 0) joins.push([open, lines.length - 1]);
    if (sharp) lines.push({ p, to, n: b });
    open = lines.length - 1;
  });
  joins.push([open, 0]);
  const rings: [z: number, out: number, up: number][] = [];
  for (let k = 0; k <= steps; k++) {
    const a = (k / steps) * (Math.PI / 2);
    rings.push([depth + bevel * Math.cos(a), Math.sin(a), Math.cos(a)]);
  }
  for (let k = steps; k >= 0; k--) {
    const a = (k / steps) * (Math.PI / 2);
    rings.push([-bevel * Math.cos(a), Math.sin(a), -Math.cos(a)]);
  }
  for (const [z, w, up] of rings)
    for (const l of lines) {
      position.push(l.p.x + l.to.x * bevel * w, l.p.y + l.to.y * bevel * w, z);
      normal.push(l.n.x * w, l.n.y * w, up);
    }
  const m = lines.length;
  for (let r = 0; r + 1 < rings.length; r++)
    for (const [a, b] of joins) {
      const top = r * m,
        low = top + m;
      index.push(low + a, low + b, top + b, low + a, top + b, top + a);
    }
  const faces = THREE.ShapeUtils.triangulateShape(edge, []);
  for (const up of [1, -1]) {
    const first = position.length / 3;
    for (const p of edge) {
      position.push(p.x, p.y, up > 0 ? depth + bevel : -bevel);
      normal.push(0, 0, up);
    }
    for (const [a, b, c] of faces as [number, number, number][]) index.push(first + a, first + (up > 0 ? b : c), first + (up > 0 ? c : b));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setIndex(index);
  return g;
}

/** One string as a thin tube along x through points that are set anew for every picture. */
class Cord {
  readonly geometry = new THREE.BufferGeometry();
  private readonly at: THREE.BufferAttribute;
  constructor(
    private readonly count: number,
    private readonly radius: number,
    private readonly sides: number,
  ) {
    const normal: number[] = [],
      index: number[] = [];
    for (let i = 0; i < count; i++)
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        normal.push(0, Math.cos(a), Math.sin(a));
        if (i === count - 1) continue;
        const p = i * sides + k,
          q = i * sides + ((k + 1) % sides);
        index.push(p, q, p + sides, q, q + sides, p + sides);
      }
    this.at = new THREE.BufferAttribute(new Float32Array(count * sides * 3), 3);
    this.geometry.setAttribute("position", this.at);
    this.geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    this.geometry.setIndex(index);
    // it hardly moves: a ball round the whole string is right for every shape of it
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3((NUT_X + BRIDGE_X) / 2, NECK_MID, STRING_Z), 7);
  }
  /** `points` is x, y, z for every point; `wide` makes the tube so much wider across the strings there. */
  set(points: Float32Array, wide?: Float32Array): void {
    const { count, sides, radius } = this;
    for (let i = 0; i < count; i++)
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        this.at.setXYZ(
          i * sides + k,
          points[i * 3]!,
          points[i * 3 + 1]! + Math.cos(a) * (radius + (wide?.[i] ?? 0)),
          points[i * 3 + 2]! + Math.sin(a) * radius,
        );
      }
    this.at.needsUpdate = true;
  }
}

/** A finger on or near a string: where along it, and how high the string is left under it. */
export interface Pressed {
  string: number;
  x: number;
  z: number;
}

/** The instrument is built in studio coordinates: its polished face points toward +Z. */
export function createGuitar() {
  const group = new THREE.Group();
  group.name = "Teal offset electric guitar";
  group.userData.action = "guitar";
  group.rotation.z = -0.044;
  group.position.set(0.01, -0.22, 0);
  const teal = calm(new THREE.MeshPhysicalMaterial({ color: 0x005263, metalness: 0.62, roughness: 0.135, clearcoat: 1, clearcoatRoughness: 0.13 }));
  const cream = calm(new THREE.MeshPhysicalMaterial({ color: 0xe4c490, roughness: 0.3, clearcoat: 0.5, metalness: 0.08 }));
  const chrome = calm(new THREE.MeshStandardMaterial({ color: 0xc9caca, metalness: 0.96, roughness: 0.22 }));
  const dark = new THREE.MeshStandardMaterial({ color: 0x151b1b, metalness: 0.5, roughness: 0.35 });
  const rosewood = new THREE.MeshStandardMaterial({ color: 0x24130d, roughness: 0.53 });
  const maple = new THREE.MeshStandardMaterial({ color: 0x91603a, roughness: 0.47 });
  const pearl = calm(new THREE.MeshPhysicalMaterial({ color: 0xe8dfc5, roughness: 0.25, metalness: 0.2 }));
  const stringMat = calm(new THREE.MeshStandardMaterial({ color: 0xd6d0ba, metalness: 0.9, roughness: 0.25 }));
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const sphereGeo = new THREE.SphereGeometry(1, 14, 10);
  const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(boxGeo, material, parent);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  function ball(x: number, y: number, z: number, r: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(sphereGeo, material, parent);
    m.position.set(x, y, z);
    m.scale.setScalar(r);
    return m;
  }
  function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(cylinderGeo, material, parent);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.scale.set(r, a.distanceTo(b), r);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    return m;
  }
  function plate(shape: THREE.Shape, depth: number, bevel: number, material: THREE.Material, z: number) {
    const m = mesh(roundedPlate(shape.getPoints(40), depth, bevel), material);
    m.position.z = z;
    return m;
  }
  const outline = new THREE.Shape();
  outline.moveTo(-4.25, 5.45);
  outline.bezierCurveTo(-4.6, 6.15, -3.9, 6.28, -3.15, 5.85);
  outline.bezierCurveTo(-2.3, 5.3, -1.7, 5.26, -0.9, 5.8);
  outline.bezierCurveTo(0.12, 6.45, 1.25, 6.22, 1.85, 5.25);
  outline.bezierCurveTo(2.65, 4.15, 2.83, 2.1, 2.27, 1.05);
  outline.bezierCurveTo(1.84, 0.1, 0.6, 0.16, -0.35, 0.58);
  outline.bezierCurveTo(-1.5, 1.13, -2.15, 1.1, -3.02, 0.55);
  outline.bezierCurveTo(-3.77, 0.13, -4.55, 0.1, -4.45, 0.88);
  outline.bezierCurveTo(-4.3, 1.55, -3.55, 1.8, -3.48, 2.55);
  outline.bezierCurveTo(-3.27, 3.0, -3.6, 3.1, -3.95, 3.15);
  outline.lineTo(-3.95, 4.02);
  outline.bezierCurveTo(-3.35, 4.08, -3.38, 4.5, -3.65, 4.75);
  outline.bezierCurveTo(-3.83, 4.93, -4.05, 5.15, -4.25, 5.45);
  const body = plate(outline, 0.53, 0.15, teal, -0.48);
  body.userData.action = "guitar";
  const guardShape = new THREE.Shape();
  guardShape.moveTo(-3.12, 5.13);
  guardShape.bezierCurveTo(-3.3, 5.3, -3.52, 5.1, -3.45, 4.8);
  guardShape.lineTo(-3.05, 3.94);
  guardShape.lineTo(-3.05, 2.9);
  guardShape.bezierCurveTo(-3.1, 2.3, -3.68, 1.42, -3.32, 1.2);
  guardShape.bezierCurveTo(-2.95, 0.96, -2.23, 1.64, -1.45, 1.62);
  guardShape.bezierCurveTo(-0.15, 1.65, 0.4, 0.83, 1.2, 0.9);
  guardShape.bezierCurveTo(1.6, 0.98, 0.6, 2.0, 0.66, 2.7);
  guardShape.lineTo(0.73, 4.44);
  guardShape.bezierCurveTo(-0.5, 4.38, -1.4, 4.1, -3.12, 5.13);
  // its widest part is just inside the body, so that nothing of its lower edge shows
  const guard = plate(guardShape, 0.05, 0.045, cream, GUARD_Z - 0.095);
  guard.userData.action = "guitar";
  const screws = [
    [-3.28, 4.94],
    [-3.18, 1.39],
    [-2.88, 2.15],
    [-1.5, 1.78],
    [1.13, 1.08],
    [0.57, 4.25],
    [-2.86, 4.05],
  ];
  for (const [x, y] of screws) {
    const s = mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.024, 12), chrome);
    s.rotation.x = Math.PI / 2;
    s.position.set(x, y, 0.31);
    box(x, y, 0.325, 0.055, 0.008, 0.003, dark);
  }
  // The neck is round behind and goes into the body; the fingerboard on it runs on over the body to just past the last fret.
  const wide = NECK_HIGH - NECK_LOW,
    seam = 0.3,
    start = NECK_START;
  const section = new THREE.Shape([...neckBack.map(([y, z]) => new THREE.Vector2(y, z)), new THREE.Vector2(NECK_HIGH, seam), new THREE.Vector2(NECK_LOW, seam)]); // prettier-ignore
  const wood = mesh(roundedPlate(section.getPoints(), NECK_END - start, 0.0001, 1), maple);
  // the section's x, y are across the neck and out of its face; along it is x
  wood.geometry.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, start, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  const middle = (start + BOARD_END) / 2,
    long = BOARD_END - start,
    under = 0.2;
  box(middle, NECK_MID, (under + BOARD_Z) / 2, long, wide + 0.006, BOARD_Z - under, rosewood).userData.action = "fret";
  for (let i = 0; i < 18; i++) {
    const grain = box(middle, 3.02 + i * 0.046, BOARD_Z + 0.001, long - 0.04, 0.006, 0.002, i % 2 ? maple : dark);
    grain.userData.action = "fret";
    grain.material = new THREE.MeshStandardMaterial({ color: i % 2 ? 0x5b3420 : 0x100c09, roughness: 0.7, transparent: true, opacity: 0.26 });
  }
  const nutX = NUT_X,
    scaleLength = SCALE_LENGTH,
    bridgeX = BRIDGE_X;
  for (let n = 1; n <= FRETS; n++) {
    const x = fretX(n);
    // a low crown of wire, half in the board
    const wire = rod(new THREE.Vector3(x, NECK_LOW + 0.02, BOARD_Z), new THREE.Vector3(x, NECK_HIGH - 0.02, BOARD_Z), 0.022, chrome);
    wire.scale.z = FRET_Z - BOARD_Z;
    wire.userData.action = "fret";
    if ([3, 5, 7, 9, 12, 15, 17, 19, 21].includes(n)) {
      const px = (fretX(n) + fretX(n - 1)) * 0.5;
      for (const y of n === 12 ? [3.19, 3.66] : [3.42]) {
        const dot = mesh(new THREE.CircleGeometry(0.065, 16), pearl);
        dot.position.set(px, y, BOARD_Z + 0.003);
        dot.userData.action = "fret";
      }
    }
  }
  box(nutX - 0.03, NECK_MID, (0.3 + STRING_Z) / 2, 0.065, wide - 0.01, STRING_Z - 0.3, pearl);
  // A plain headstock with three tuners a side.
  const head = new THREE.Shape();
  head.moveTo(-10.38, 2.91);
  head.bezierCurveTo(-10.8, 2.88, -11.0, 2.62, -11.55, 2.6);
  head.bezierCurveTo(-12.15, 2.58, -12.42, 2.92, -12.42, 3.42);
  head.bezierCurveTo(-12.42, 3.92, -12.15, 4.26, -11.55, 4.24);
  head.bezierCurveTo(-11.0, 4.22, -10.8, 3.96, -10.38, 3.93);
  plate(head, 0.2, 0.04, maple, HEAD_Z - 0.24);
  for (let s = 0; s < 6; s++) {
    // the outer strings go to the nearest tuners, so that none crosses another
    const x = -10.85 - (s < 3 ? s : 5 - s) * 0.46,
      side = s < 3 ? 1 : -1,
      y = 3.42 + side * 0.66;
    ball(x, y, HEAD_Z + 0.03, 0.075, chrome).scale.z = 0.045;
    rod(new THREE.Vector3(x, y, HEAD_Z - 0.1), new THREE.Vector3(x, y + side * 0.34, HEAD_Z - 0.1), 0.035, chrome);
    box(x, y + side * 0.42, HEAD_Z - 0.1, 0.17, 0.2, 0.07, pearl);
    rod(new THREE.Vector3(x, y, HEAD_Z + 0.06), new THREE.Vector3(nutX - 0.03, stringY(s), STRING_Z), 0.007, stringMat);
  }
  // Chrome humbuckers, recessed surrounds, six adjustable pole pieces per coil.
  const pickupGroup = new THREE.Group();
  group.add(pickupGroup);
  function pickupAt(x: number, parent: THREE.Object3D) {
    box(x, NECK_MID, 0.26, PICKUP_WIDE, 1.62, 0.1, dark, parent);
    box(x, NECK_MID, 0.316, PICKUP_WIDE - 0.08, 1.53, 0.085, chrome, parent);
    for (const dx of [-0.145, 0.145]) {
      box(x + dx, NECK_MID, 0.37, 0.23, 1.33, 0.09, dark, parent);
      for (let s = 0; s < 6; s++) {
        const pole = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.036, 12), chrome, parent);
        pole.rotation.x = Math.PI / 2;
        pole.position.set(x + dx, 3.04 + s * 0.151, 0.428);
      }
    }
    // flat heads on the cover, clear of the bobbins
    for (const y of [2.705, 4.135]) ball(x, y, 0.3585, 0.034, chrome, parent).scale.z = 0.012;
  }
  pickupAt(NECK_PICKUP, group);
  pickupAt(0, pickupGroup);
  pickupGroup.userData.action = "pickup";
  pickupGroup.traverse((o) => (o.userData.action = "pickup"));
  box(bridgeX, 3.42, 0.33, 0.67, 1.53, 0.15, chrome);
  for (let s = 0; s < 6; s++) {
    const y = 3.04 + s * 0.151;
    // the string lies on the saddle, over the screw that sets it
    box(bridgeX - 0.04, y, 0.42, 0.38, 0.125, 0.1, chrome);
    rod(new THREE.Vector3(bridgeX, y - 0.055, 0.468), new THREE.Vector3(bridgeX, y + 0.055, 0.468), 0.016, chrome);
    ball(bridgeX + 0.24, y, 0.46, 0.037, chrome);
  }
  for (const [x, y] of [
    [-0.36, 1.76],
    [0.52, 1.61],
  ]) {
    const knob = mesh(new THREE.CylinderGeometry(0.195, 0.215, 0.15, 32), chrome);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(x, y, 0.39);
    const top = mesh(new THREE.CircleGeometry(0.16, 32), chrome);
    top.position.set(x, y, 0.472);
    for (let a = 0; a < 18; a++) {
      const angle = (a * Math.PI) / 9;
      box(x + Math.cos(angle) * 0.195, y + Math.sin(angle) * 0.195, 0.4, 0.014, 0.026, 0.14, dark).rotation.z = angle;
    }
    box(x, y + 0.095, 0.48, 0.018, 0.07, 0.005, dark);
  }
  ball(-2.92, 1.94, GUARD_Z, 0.11, chrome).scale.z = 0.045;
  rod(new THREE.Vector3(-2.92, 1.94, GUARD_Z), new THREE.Vector3(-2.8, 2.005, 0.46), 0.03, chrome);
  ball(-2.79, 2.01, 0.475, 0.055, cream);
  // Strap buttons and the output jack are part of the object rather than interface chrome.
  rod(new THREE.Vector3(-4.35, 5.65, -0.12), new THREE.Vector3(-4.65, 5.65, -0.12), 0.075, chrome);
  ball(2.5, 2.15, -0.13, 0.09, chrome);
  // Every string is drawn as it is: down on its fret under a finger, swinging between that fret and the bridge.
  const POINTS = 58,
    path = new Float32Array(POINTS * 3),
    spread = new Float32Array(POINTS);
  const haze = new THREE.MeshBasicMaterial({ color: 0xffe9c8, transparent: true, opacity: 0.13, depthWrite: false });
  const cords = Array.from({ length: 6 }, (_, s) => {
    const cord = new Cord(POINTS, stringRadius(s), 7),
      blur = new Cord(POINTS, stringRadius(s) * 0.7, 6);
    const string = mesh(cord.geometry, stringMat);
    string.userData.action = "fret";
    string.userData.string = s;
    const trail = mesh(blur.geometry, haze);
    trail.castShadow = trail.receiveShadow = false;
    trail.raycast = () => {};
    return { cord, blur, trail };
  });
  const strumTarget = box(
    (BOARD_END + 1) / 2,
    3.42,
    0.51,
    1 - BOARD_END,
    1.02,
    0.12,
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  strumTarget.userData.action = "strum";
  strumTarget.castShadow = false;
  const pickupTarget = box(
    0,
    3.42,
    0.63,
    0.64,
    1.43,
    0.08,
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    pickupGroup,
  );
  pickupTarget.userData.action = "pickup";
  pickupTarget.castShadow = false;
  function hit(point: THREE.Vector3) {
    const p = group.worldToLocal(point.clone());
    const string = THREE.MathUtils.clamp(Math.round((3.795 - p.y) / 0.151), 0, 5);
    const fret = THREE.MathUtils.clamp(Math.ceil(-12 * Math.log2(Math.max(0.01, 1 - (p.x - nutX) / scaleLength))), 0, 22);
    return { string, fret, position: THREE.MathUtils.clamp((p.x - nutX) / (bridgeX - nutX), 0, 1) };
  }
  /**
   * `levels` is how strongly each string sounds. A string is stopped where the finger in `pressed` nearest the bridge holds it down; one
   * that is still ringing with nobody on it swings in its whole length.
   */
  function update(t: number, pressed: readonly Pressed[], levels: Record<string, number>, pickup: number) {
    pickupGroup.position.x = pickupX(pickup);
    const end = bridgeX,
      last = POINTS - 1;
    for (let s = 0; s < 6; s++) {
      let x = nutX,
        z = STRING_Z;
      for (const p of pressed)
        if (p.string === s && p.x > x) {
          x = p.x;
          z = p.z;
        }
      const down = Math.max(0, STRING_Z - z);
      // the string leaves the wire on the bridge's side of the finger; before it is down it is only bent
      const fret = x > nutX ? Math.min(FRETS, Math.max(1, Math.ceil(-12 * Math.log2(1 - (x - nutX) / scaleLength) - 1e-6))) : 0,
        on = fret ? fretX(fret) : nutX,
        wire = Math.min(STRING_Z, Math.max(z, FRET_Z + stringRadius(s)));
      const level = Math.min(1, levels[`string${s}`] ?? 0),
        amp = down > 0 && z > wire - 0.001 && fret ? 0 : Math.min(0.035, 0.11 * level) * (1 - 0.1 * s);
      const put = (i: number, px: number, py: number, pz: number, w: number) => {
        path[i * 3] = px;
        path[i * 3 + 1] = py;
        path[i * 3 + 2] = pz;
        spread[i] = w;
      };
      const y = stringY(s);
      put(0, nutX - 0.03, y, STRING_Z, 0);
      for (let i = 1; i <= 8; i++) put(i, nutX + ((x - nutX) * i) / 8, y, STRING_Z - (down * i) / 8, 0);
      for (let i = 9; i < last; i++) {
        const u = (i - 9) / (last - 10),
          shape = amp * Math.sin(u * Math.PI),
          swing = shape * Math.sin(t * (100 + s * 31)) + 0.25 * amp * Math.sin(2 * u * Math.PI) * Math.sin(t * (163 + s * 47));
        put(i, on + (end - on) * u, y + swing, (fret ? wire : STRING_Z) * (1 - u) + STRING_Z * u + swing * 0.3, 1.1 * shape);
      }
      put(last, bridgeX + 0.24, y, 0.462, 0);
      const { cord, blur, trail } = cords[s]!;
      cord.set(path);
      trail.visible = amp > 0.002;
      if (trail.visible) {
        for (let i = 9; i < last; i++) path[i * 3 + 1] = y;
        blur.set(path, spread);
      }
    }
  }
  update(0, [], {}, 0.5);
  return { group, hit, update, ivory: cream, outline: outline.getPoints(40), guard: guardShape.getPoints(40) };
}
