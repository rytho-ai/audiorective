import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

// Equipment is modeled relative to the studio's shared tabletop, in the studio's units (see neck.ts).
/** How far the amplifier and its microphone stand to the right of where they first were, leaving the player room. */
export const AMP_SHIFT = 3.9;
const metal = (color: THREE.ColorRepresentation, roughness = 0.4, metalness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const brass = metal("#bd9860", 0.3, 0.78);
const chrome = metal("#c8ced0", 0.22, 0.9);
const black = metal("#161716", 0.72, 0.15);
const cream = metal("#e7d4aa", 0.43, 0.22);
const amber = "#ffad48";

function mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function box(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, radius = 0.04) {
  return mesh(parent, new RoundedBoxGeometry(w, h, d, 3, radius), mat, x, y, z);
}
function cyl(parent: THREE.Object3D, r: number, depth: number, mat: THREE.Material, x = 0, y = 0, z = 0, axis: "y" | "z" = "z") {
  const m = mesh(parent, new THREE.CylinderGeometry(r, r, depth, 32), mat, x, y, z);
  if (axis === "z") m.rotation.x = Math.PI / 2;
  return m;
}
function textLabel(
  parent: THREE.Object3D,
  text: string,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  color = "#e8dcc3",
  font = "600",
) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 160;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = color;
  ctx.font = `${font} 110px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "black";
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 7;
  ctx.fillText(text, 512, 85, 990);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = mesh(
    parent,
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    x,
    y,
    z,
  );
  m.castShadow = false;
  return m;
}
function screw(parent: THREE.Object3D, x: number, y: number, z: number) {
  cyl(parent, 0.035, 0.025, chrome, x, y, z);
  box(parent, 0.044, 0.008, 0.006, black, x, y, z + 0.016, 0.001);
}
function cable(parent: THREE.Object3D, points: number[][], material: THREE.Material, radius = 0.035) {
  return mesh(
    parent,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2]))), 40, radius, 8, false),
    material,
  );
}
function clothTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#29241c";
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 4)
    for (let x = 0; x < 256; x += 4) {
      ctx.fillStyle = (x + y) % 8 === 0 ? "#93724f" : "#513b2c";
      ctx.fillRect(x, y, 2, 3);
      ctx.fillStyle = "#151411";
      ctx.fillRect(x + 2, y + 2, 2, 1);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 1);
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function leatherTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#34261f";
  ctx.fillRect(0, 0, 128, 128);
  // A deterministic pebble pattern gives the tolex a fine physical grain.
  for (let i = 0; i < 1500; i++) {
    const x = (i * 53) % 128,
      y = (i * 97 + Math.floor(i / 128) * 17) % 128;
    ctx.fillStyle = i % 2 ? "#403026" : "#281d18";
    ctx.fillRect(x, y, 2, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 5);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
type Knob = { pointer: THREE.Group; key: string };
function knob(parent: THREE.Object3D, x: number, y: number, z: number, key: string, knobs: Knob[], light = false, size = 0.15) {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  parent.add(root);
  root.userData.action = key.startsWith("amp:") ? key : `knob:${key}`;
  cyl(root, size * 1.16, 0.035, brass, 0, 0, 0);
  const body = cyl(root, size, 0.14, light ? cream : black, 0, 0, 0.07);
  body.userData.action = root.userData.action;
  for (let j = 0; j < 11; j++) {
    const a = (j / 10 - 0.5) * 4.6;
    box(
      root,
      0.013,
      j % 5 === 0 ? 0.052 : 0.029,
      0.008,
      light ? black : cream,
      Math.sin(a) * size * 1.36,
      Math.cos(a) * size * 1.36,
      0.012,
      0.001,
    ).rotation.z = -a;
  }
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    cyl(root, 0.009, 0.12, light ? brass : metal("#3a3e3d"), Math.sin(a) * size, Math.cos(a) * size, 0.07);
  }
  const pointer = new THREE.Group();
  root.add(pointer);
  box(pointer, 0.018, size * 0.63, 0.012, light ? black : cream, 0, size * 0.46, 0.146, 0.004);
  knobs.push({ pointer, key });
  return root;
}

export function createGear() {
  const group = new THREE.Group();
  group.name = "Physical signal path";
  const knobs: Knob[] = [];
  const shell = metal("#34251c", 0.85, 0.05);
  shell.map = leatherTexture();
  const amp = new THREE.Group();
  group.add(amp);
  amp.position.set(5.74 + AMP_SHIFT, 0, -0.14);
  amp.rotation.y = -0.1;
  amp.scale.y = 1.055;
  amp.userData.action = "amp";
  // Separate enclosure walls allow the glass mode to expose the actual chassis.
  const walls = [
    box(amp, 0.2, 5.5, 1.65, shell, -2.35, 2.95, -0.7),
    box(amp, 0.2, 5.5, 1.65, shell, 2.35, 2.95, -0.7),
    box(amp, 4.9, 0.23, 1.65, shell, 0, 5.6, -0.7),
    box(amp, 4.9, 0.23, 1.65, shell, 0, 0.25, -0.7),
    box(amp, 4.55, 5.15, 0.16, shell, 0, 2.9, -1.47),
  ];
  walls.forEach((w) => {
    w.userData.action = "amp";
  });
  for (const x of [-2.05, 2.05]) for (const z of [-1.15, -0.2]) box(amp, 0.42, 0.18, 0.4, black, x, 0.09, z);
  const grilleMat = metal("#b4a18a", 0.95, 0.05);
  grilleMat.map = clothTexture();
  const fabric = grilleMat.map.image as HTMLCanvasElement;
  const weave = fabric.getContext("2d")!;
  const coneShadow = weave.createRadialGradient(128, 128, 36, 128, 128, 116);
  coneShadow.addColorStop(0, "#0804028c");
  coneShadow.addColorStop(0.61, "#070501b3");
  coneShadow.addColorStop(0.88, "#03020185");
  coneShadow.addColorStop(1, "transparent");
  weave.fillStyle = coneShadow;
  weave.fillRect(0, 0, 256, 256);
  grilleMat.bumpMap = grilleMat.map;
  grilleMat.bumpScale = 0.025;
  const grille = box(amp, 4.48, 3.55, 0.075, grilleMat, 0, 2.12, 0.11);
  grille.userData.action = "amp";
  const cone = new THREE.Group();
  amp.add(cone);
  cone.position.set(0, 2.15, -0.3);
  const surround = cyl(cone, 1.55, 0.08, metal("#171817", 0.97, 0));
  surround.userData.action = "amp";
  const paper = mesh(cone, new THREE.ConeGeometry(1.37, 0.3, 64, 1, true), metal("#37352e", 0.95, 0));
  paper.rotation.x = Math.PI / 2;
  paper.position.z = -0.05;
  cyl(cone, 0.47, 0.15, black, 0, 0, 0.12);
  for (const x of [-2.27, 2.27]) box(amp, 0.035, 5.05, 0.045, brass, x, 2.87, 0.18, 0.01);
  for (const y of [0.39, 3.93, 5.38]) box(amp, 4.56, 0.035, 0.045, brass, 0, y, 0.18, 0.01);
  const face = box(amp, 4.46, 0.82, 0.13, brass, 0, 4.39, 0.12);
  face.userData.action = "amp";
  const ampParams = ["gain", "bass", "middle", "treble", "presence", "master"];
  ampParams.forEach((p, i) => {
    const x = -1.75 + i * 0.59;
    knob(amp, x, 4.53, 0.25, `amp:${p}`, knobs, true, 0.14);
    textLabel(amp, p.toUpperCase(), x, 4.15, 0.205, 0.55, 0.14, "#30271c");
  });
  const jewelMat = new THREE.MeshStandardMaterial({ color: "#ff9a23", emissive: "#ff7810", emissiveIntensity: 2, roughness: 0.24 });
  cyl(amp, 0.105, 0.1, chrome, 1.99, 4.53, 0.25);
  cyl(amp, 0.07, 0.12, jewelMat, 1.99, 4.53, 0.29);
  textLabel(amp, "VALVE / 30", 0, 3.61, 0.18, 1.5, 0.28, "#e6c48c", "italic 700");
  textLabel(amp, "CLASS A  •  HANDWIRED", 0, 0.65, 0.18, 1.56, 0.12, "#bfa77d");
  const modeIndicator = box(amp, 0.07, 0.055, 0.025, cream, -0.6, 3.95, 0.24, 0.01);
  ["CLEAN", "CRUNCH", "HIGH"].forEach((name, i) => {
    const target = box(amp, 0.54, 0.16, 0.025, black, (i - 1) * 0.6, 3.82, 0.23, 0.025);
    target.userData.action = "channel:" + i;
    textLabel(amp, name, (i - 1) * 0.6, 3.82, 0.248, 0.51, 0.145, "#d5c3a3").userData.action = "channel:" + i;
  });
  // Open upper valve bay, with retaining collars and illuminated filaments.
  box(amp, 4.4, 0.08, 1.25, metal("#4c4740", 0.33, 0.8), 0, 4.93, -0.65);
  const tubes: THREE.MeshStandardMaterial[] = [];
  const embers: THREE.Sprite[] = [];
  const flame = document.createElement("canvas");
  flame.width = flame.height = 128;
  const brush = flame.getContext("2d")!;
  const light = brush.createRadialGradient(64, 64, 0, 64, 64, 64);
  light.addColorStop(0, "#ffe1ab");
  light.addColorStop(0.17, "#ff821780");
  light.addColorStop(1, "#ed400000");
  brush.fillStyle = light;
  brush.fillRect(0, 0, 128, 128);
  const halo = new THREE.CanvasTexture(flame);
  const jewel = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  jewel.position.set(1.99, 4.53, 0.38);
  jewel.scale.setScalar(0.65);
  amp.add(jewel);
  const tubeGlass = new THREE.MeshPhysicalMaterial({
    color: "#f4dbc1",
    roughness: 0.05,
    transmission: 0.88,
    thickness: 0.08,
    transparent: true,
    opacity: 0.5,
  });
  for (const x of [-0.48, 0.48]) {
    cyl(amp, 0.23, 0.1, chrome, x, 4.99, -0.63, "y");
    mesh(amp, new THREE.CapsuleGeometry(0.198, 0.38, 8, 16), tubeGlass, x, 5.29, -0.63);
    const filament = new THREE.MeshStandardMaterial({ color: amber, emissive: "#ff740a", emissiveIntensity: 1.5 });
    tubes.push(filament);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.position.set(x, 5.18, 0.05);
    amp.add(glow);
    embers.push(glow);
    cyl(amp, 0.055, 0.37, filament, x, 5.25, -0.63, "y");
    for (const dx of [-0.09, 0.09]) cyl(amp, 0.012, 0.43, brass, x + dx, 5.25, -0.63, "y");
  }
  // Leather handle, rivets and protective brass cabinet corners.
  cable(
    amp,
    [
      [-0.78, 5.75, -0.7],
      [-0.57, 5.94, -0.7],
      [0.57, 5.94, -0.7],
      [0.78, 5.75, -0.7],
    ],
    black,
    0.075,
  );
  for (const x of [-0.83, 0.83]) box(amp, 0.35, 0.05, 0.3, chrome, x, 5.75, -0.7);
  for (const x of [-2.3, 2.3])
    for (const y of [0.38, 5.43]) {
      box(amp, 0.29, 0.28, 0.14, metal("#756345", 0.4, 0.7), x, y, 0.15);
      screw(amp, x, y, 0.24);
    }
  // A small movable dynamic microphone, with a weighted table stand.
  const mic = new THREE.Group();
  mic.userData.action = "mic";
  group.add(mic);
  cyl(mic, 0.46, 0.12, black, 0, 0.09, 0.15, "y");
  cyl(mic, 0.34, 0.035, chrome, 0, 0.16, 0.15, "y");
  cyl(mic, 0.045, 1.95, chrome, 0, 1.12, 0.15, "y");
  cyl(mic, 0.075, 0.17, black, 0, 1.12, 0.15, "y");
  const micHead = new THREE.Group();
  micHead.position.set(0, 2.16, 0.1);
  micHead.rotation.x = 0.48;
  micHead.scale.setScalar(1.58);
  mic.add(micHead);
  micHead.userData.action = "mic";
  const micBody = cyl(micHead, 0.12, 0.7, black, 0, 0, 0.08);
  micBody.userData.action = "mic";
  cyl(micHead, 0.15, 0.07, chrome, 0, 0, -0.25);
  const basket = mesh(micHead, new THREE.SphereGeometry(0.2, 28, 20), metal("#999e9b", 0.55, 0.8), 0, 0, -0.4);
  basket.scale.z = 1.3;
  const wire = new THREE.Mesh(
    new THREE.SphereGeometry(0.203, 20, 12),
    new THREE.MeshStandardMaterial({ color: "#363936", wireframe: true, roughness: 0.6, metalness: 0.6 }),
  );
  wire.scale.z = 1.3;
  wire.position.z = -0.4;
  micHead.add(wire);
  textLabel(micHead, "DYNAMIC", 0, 0.075, 0.26, 0.19, 0.035, "#b6bdbb");
  cable(
    mic,
    [
      [0, 2.16, 0.48],
      [0.18, 1.6, 0.7],
      [0.4, 0.17, 0.55],
      [0.9, 0.06, 0.2],
    ],
    black,
    0.027,
  );
  const axisMat = new THREE.MeshBasicMaterial({ color: "#d7af70", transparent: true, opacity: 0.3 });
  const axis = cyl(micHead, 0.009, 0.7, axisMat, 0, 0, -0.94);
  axis.userData.action = "mic";
  // Pedal deck: a single row with the labels and controls facing the player.
  const deck = new THREE.Group();
  deck.position.set(-0.5, 0.66, 4.35);
  deck.scale.set(0.91, 1, 1);
  deck.rotation.x = -1.245;
  group.add(deck);
  box(deck, 12.15, 2.75, 0.2, metal("#302820", 0.8, 0.1), 0, 0, -0.28, 0.1);
  box(deck, 11.9, 2.55, 0.09, metal("#171b19", 0.92, 0.05), 0, 0, -0.13, 0.06);
  for (const x of [-5.86, 5.86]) for (const y of [-1.16, 1.16]) screw(deck, x, y, -0.055);
  const defs = [
    { id: "overdrive", title: "OVERDRIVE", sub: "WARM CIRCUIT", color: "#c78a21", params: ["drive", "tone", "level"] },
    { id: "distortion", title: "DISTORTION", sub: "HARD CLIP", color: "#921e0d", params: ["gain", "filter", "volume"] },
    { id: "chorus", title: "CHORUS", sub: "ANALOG MOTION", color: "#0c6860", params: ["rate", "depth", "mix"] },
    { id: "phaser", title: "PHASER", sub: "PHASE SHIFT", color: "#122f58", params: ["speed", "feedback", "mix"] },
    { id: "delay", title: "DELAY", sub: "TAPE ECHO", color: "#2c501c", params: ["time", "feedback", "mix"] },
    { id: "reverb", title: "REVERB", sub: "ROOM / HALL", color: "#d5af73", params: ["decay", "tone", "mix"] },
  ];
  const pedals: Record<string, { root: THREE.Group; led: THREE.MeshStandardMaterial; signal: THREE.MeshStandardMaterial; foot: THREE.Mesh }> = {};
  for (const [index, def] of defs.entries()) {
    const p = new THREE.Group();
    p.position.x = (index - 2.5) * 1.94;
    p.userData.action = `pedal:${def.id}`;
    deck.add(p);
    p.scale.x = 0.785;
    const finish = metal(def.color, 0.31, 0.36);
    box(p, 1.57, 2.12, 0.36, finish, 0, 0, 0.14, 0.1).userData.action = `pedal:${def.id}`;
    cyl(p, 0.21, 0.035, brass, 0, -0.67, 0.34).userData.action = "switch:" + def.id;
    for (const x of [-0.64, 0.64]) for (const y of [-0.9, 0.9]) screw(p, x, y, 0.34);
    def.params.forEach((param, i) => {
      const x = (i - 1) * 0.48;
      knob(p, x, 0.61, 0.35, `${def.id}:${param}`, knobs, false, 0.15);
      textLabel(p, param.toUpperCase(), x, 0.31, 0.335, 0.49, 0.145, "#f4e6c7");
    });
    textLabel(p, def.title, 0, 0.07, 0.335, 1.56, 0.31, index % 5 === 0 ? "#180d06" : "#fae6bf", "italic 900");
    textLabel(p, def.sub, 0, -0.19, 0.335, 1.1, 0.075, "#e0d3ba");
    cyl(p, 0.15, 0.06, chrome, 0, -0.67, 0.4).userData.action = "switch:" + def.id;
    const foot = cyl(p, 0.12, 0.21, chrome, 0, -0.67, 0.48);
    foot.userData.action = `switch:${def.id}`;
    const led = new THREE.MeshStandardMaterial({ color: "#91c9bc", emissive: "#8ee4c4", emissiveIntensity: 0, roughness: 0.2 });
    cyl(p, 0.075, 0.04, chrome, 0, -0.265, 0.36);
    cyl(p, 0.063, 0.065, led, 0, -0.265, 0.39);
    const signal = new THREE.MeshStandardMaterial({ color: "#9a723f", emissive: "#ffac42", emissiveIntensity: 0, roughness: 0.4 });
    for (const side of [-1, 1]) {
      const jack = cyl(p, 0.1, 0.17, chrome, side * 0.85, -0.25, 0.1);
      jack.rotation.set(0, 0, Math.PI / 2);
      const plug = cyl(p, 0.075, 0.22, black, side * 0.99, -0.25, 0.1);
      plug.rotation.set(0, 0, Math.PI / 2);
    }
    pedals[def.id] = { root: p, led, signal, foot };
  }
  const wires = new THREE.Group();
  deck.add(wires);
  function buildCables(order: string[]) {
    for (const child of [...wires.children]) {
      wires.remove(child);
      const m = child as THREE.Mesh;
      m.geometry.dispose();
    }
    for (let i = 0; i < order.length - 1; i++) {
      const a = pedals[order[i]],
        b = pedals[order[i + 1]];
      if (!a || !b) continue;
      const x = (i - 2.5) * 1.94;
      const cord = [
        [x + 0.74, -0.25, 0.12],
        [x + 0.82, -0.34, 0.17],
        [x + 0.86, -0.98, 0.17],
        [x + 0.97, -1.1, 0.16],
        [x + 1.08, -0.98, 0.17],
        [x + 1.12, -0.34, 0.17],
        [x + 1.2, -0.25, 0.12],
      ];
      cable(wires, cord, black, 0.057);
      cable(
        wires,
        cord.map(([x, y, z]) => [x, y, z + 0.05]),
        a.signal,
        0.013,
      );
    }
  }
  let priorOrder = "";
  let glass = false;
  cable(
    group,
    [
      [-5.6, 0.91, 4.67],
      [-6.5, 0.08, 3.1],
      [-6.6, 0.06, 1.9],
      [-5.7, 0.08, 0.8],
    ],
    black,
    0.045,
  );
  cable(
    group,
    [
      [4.56, 0.91, 4.67],
      [6.5, 0.07, 3],
      [7.5 + AMP_SHIFT, 0.05, 1.9],
      [7.3 + AMP_SHIFT, 0.2, 0.5],
      [7.8 + AMP_SHIFT, 4.36, 0.21],
    ],
    black,
    0.045,
  );
  return {
    group,
    update(
      t: number,
      values: Record<string, number>,
      order: string[],
      on: Record<string, boolean>,
      levels: Record<string, number>,
      transparent: boolean,
      /** Everything where it belongs at once, for a picture that is held. */
      settled = false,
    ) {
      const sequence = [...order.filter((id) => pedals[id]), ...defs.map((d) => d.id).filter((id) => !order.includes(id))].slice(0, 6);
      if (priorOrder !== sequence.join(",")) {
        sequence.forEach((id, i) => (pedals[id].root.position.x = (i - 2.5) * 1.94));
        buildCables(sequence);
        priorOrder = sequence.join(",");
      }
      for (const { pointer, key } of knobs) pointer.rotation.z = (0.5 - (values[key] ?? 0.5)) * Math.PI * 1.5;
      for (const [id, p] of Object.entries(pedals)) {
        const enabled = on[id] ?? false;
        const level = Math.max(0, Math.min(1, levels[id] ?? 0));
        p.led.emissiveIntensity = enabled ? 1.8 + level * 6 : 0;
        p.led.color.set(enabled ? "#8cdbc1" : "#23302b");
        p.signal.emissiveIntensity = level * 3;
        p.foot.position.z += ((enabled ? 0.455 : 0.48) - p.foot.position.z) * (settled ? 1 : 0.22);
      }
      const ampLevel = Math.max(0, Math.min(1, levels.amp ?? 0));
      embers.forEach((sprite) => (sprite.material.opacity = 0.67 + ampLevel * 2));
      tubes.forEach((mat) => (mat.emissiveIntensity = 0.7 + ampLevel * 4));
      jewelMat.emissiveIntensity = 1.3 + ampLevel;
      modeIndicator.position.x = (Math.round((values.mode ?? 0) * 2) - 1) * 0.6;
      cone.position.z = -0.3 + Math.sin(t * 115) * Math.min(1, levels.speaker ?? 0) * 0.035;
      if (glass !== transparent) {
        glass = transparent;
        shell.transparent = transparent;
        shell.opacity = transparent ? 0.13 : 1;
        shell.depthWrite = !transparent;
        grilleMat.transparent = transparent;
        grilleMat.opacity = transparent ? 0.15 : 1;
        grilleMat.depthWrite = !transparent;
        shell.needsUpdate = true;
        grilleMat.needsUpdate = true;
      }
      mic.position.set(4.5 + AMP_SHIFT + (values.micX ?? 0.5) * 2.9, 0, 1.16 + (values.distance ?? 0.3) * 1.35);
      micHead.rotation.y = (values.angle ?? 0.5) * 1.45;
      axisMat.opacity = 0.15 + Math.min(1, levels.mic ?? 0) * 0.45;
    },
  };
}
