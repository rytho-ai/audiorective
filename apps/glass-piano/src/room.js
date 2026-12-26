// The grand piano around the keyboard, the bench and the floor: what the view of the pianist shows. Metres. The keyboard itself, with its
// fallboard and the name on it, is main.js's; its own case runs from x -0.611 to 0.705, and here it is taken into the arms of a grand of
// about 1.85 m: curved rim, lid on its stick over the treble side, plate and strings, music desk, legs, lyre and three pedals.
import * as THREE from "three";
import { DECK } from "./motion.js";
import { HIP, PEDAL, SEAT } from "./pianist.js";
import { ellipse, LEFT, offset, outline, reach, RIGHT, roundedRect, sideways, solid, TAIL, trebleSide } from "./shape.js";
import { drawSheet } from "./sheet.js";

/** The top of the rim and the underside of the case. */
const TOP = DECK + 0.222,
  BOTTOM = DECK - 0.11;
/** Away from the player: the front of the case behind the keys, where the lid is folded, where the open inside begins. */
const FRONT = 0.238,
  FOLD = 0.47,
  INSIDE = 0.43;
/** How far the lid stands open, radians. */
const OPEN = 0.52;
/** How long the pedals are, from the box they come out of to their round front. */
const LEVER = 0.114;
const HINGE = [LEFT + 0.004, TOP + 0.004];

/** The stick that holds the lid: its foot on the rim, its head under the lid, both [x, y, d]. */
export function stick() {
  const d = 0.66,
    side = trebleSide(outline(0, FRONT), d),
    // from the hinge to a place a hand's breadth inside the lid's edge
    along = side - LEFT - 0.05;
  return { foot: [side - 0.024, TOP, d], head: [HINGE[0] + along * Math.cos(OPEN), HINGE[1] + along * Math.sin(OPEN), d], along };
}

function canvasTexture(w, h, paint) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d", { willReadFrequently: true }), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** What the lacquer under the lid mirrors of the plate and the strings below it. */
function mirrored() {
  return canvasTexture(512, 512, (g, w, h) => {
    const fade = g.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0, "#120d09");
    fade.addColorStop(0.4, "#3a2c19");
    fade.addColorStop(0.75, "#17130f");
    fade.addColorStop(1, "#08080a");
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    g.filter = "blur(1.2px)";
    for (let i = 0; i < 74; i++) {
      g.strokeStyle = i % 3 ? "#d8b77a10" : "#f2d9a81a";
      g.lineWidth = i % 5 ? 1.2 : 2.2;
      g.beginPath();
      g.moveTo(i * 7, 0);
      g.lineTo(i * 7 - 40, h);
      g.stroke();
    }
    g.filter = "none";
  });
}

/** Thin round bars from `a` to `b`, all in one draw. */
function rods(pairs, radius, material, sides = 6) {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, sides), material, pairs.length),
    m = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0);
  pairs.forEach(([a, b], i) => {
    const way = b.clone().sub(a),
      length = way.length();
    q.setFromUnitVectors(up, way.normalize());
    mesh.setMatrixAt(i, m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(radius, length, radius)));
  });
  return mesh;
}

/** Blocks given as [middle, size], in one draw. */
function blocks(list, material) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, list.length),
    m = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  list.forEach(([[x, y, d], size], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, -d), q, new THREE.Vector3(...size))));
  return mesh;
}

/** What the polished black mirrors: tall soft lights round the room and the floor's glow, so that a curve carries lines of light. */
function polishLights() {
  const t = canvasTexture(1024, 512, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    for (const [at, color] of [[0, "#39434f"], [0.3, "#0b0e13"], [0.5, "#090c12"], [0.66, "#1b2730"], [0.75, "#2a2420"], [1, "#0a0807"]]) sky.addColorStop(at, color); // prettier-ignore
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    g.filter = "blur(9px)";
    // (azimuth 0 is +z, a quarter of the width further is +x)
    for (const [x, y, width, height, color] of [
      [0.56, 0.3, 0.035, 0.45, "#fff0d8"],
      [0.71, 0.32, 0.018, 0.42, "#ffe2bd"],
      [0.83, 0.26, 0.05, 0.45, "#8fb8e6"],
      [0.38, 0.33, 0.012, 0.4, "#cfe4ff"],
      [0.1, 0.28, 0.06, 0.4, "#7390b0"],
      [0.93, 0.34, 0.012, 0.36, "#ffd2a0"],
    ]) {
      g.fillStyle = color;
      g.fillRect(x * w, y * h, width * w, height * h);
    }
    g.fillStyle = "#e8f2ff";
    g.fillRect(0.3 * w, 0.06 * h, 0.4 * w, 0.07 * h);
  });
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}

/** `studio` is what brass mirrors: the soft boxes the glass mirrors too. */
export function createRoom(studio) {
  const polish = polishLights();
  const V = (x, y, d) => new THREE.Vector3(x, y, -d);
  // black polish: hardly any colour of its own, the studio lights run along its curves
  const lacquer = new THREE.MeshPhysicalMaterial({
    color: 0x05060a,
    roughness: 0.22,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    envMap: polish,
    envMapIntensity: 1.5,
  });
  const metal = (color, metalness, roughness, envMapIntensity, emissive = 0) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, envMap: studio, envMapIntensity, emissive });
  const gold = metal(0xb08640, 0.9, 0.36, 1.9, 0x2a1a06),
    brass = metal(0xb48f55, 0.95, 0.34, 1.3),
    steel = metal(0xc9ced6, 0.9, 0.3, 2, 0x1c2026),
    copper = metal(0xb5713f, 0.9, 0.35, 2, 0x1f1005),
    wood = metal(0x8a5a2c, 0, 0.55, 0.6),
    // the inner side of the rim is veneer, not lacquer
    veneer = metal(0x4a2413, 0, 0.6, 0.35);
  const felt = new THREE.MeshStandardMaterial({ color: 0x14151b, roughness: 0.9 });
  const white = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.95 });
  const red = new THREE.MeshStandardMaterial({ color: 0x74101e, roughness: 0.85 });

  const group = new THREE.Group();
  const add = (...meshes) => (group.add(...meshes), meshes[0]);
  const box = new THREE.BoxGeometry();
  const block = (x0, x1, y0, y1, z0, z1, material = lacquer) => {
    const m = new THREE.Mesh(box, material);
    m.scale.set(x1 - x0, y1 - y0, z1 - z0);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return add(m);
  };

  const cut = (geometry, material) => add(new THREE.Mesh(geometry, material));

  // ---------- the case ----------
  // (its front corners stand back: they are inside the arms)
  const [, , ...round] = outline(0, FRONT),
    rim = [[LEFT, 0.292], [LEFT, 0.29], [LEFT + 0.1, 0.29], [LEFT + 0.1, FRONT], [RIGHT - 0.1, FRONT], [RIGHT - 0.1, 0.29], [RIGHT, 0.29], [RIGHT, 0.292], ...round]; // prettier-ignore
  cut(solid(rim, BOTTOM, TOP, { round: 0.008, holes: [outline(0.045, INSIDE).toReversed()], open: ([, d]) => d === 0.29 }), [lacquer, veneer]);
  cut(solid(outline(0.02, FRONT + 0.01), BOTTOM + 0.004, BOTTOM + 0.04), lacquer);
  // the arms at the ends of the keys: low beside the keys, then up to the rim in one curve, and on into it, face on face
  // and without an edge at the end, so that no seam shows
  const curve = new THREE.Path();
  curve.moveTo(0.15, DECK + 0.043);
  curve.bezierCurveTo(0.21, DECK + 0.046, 0.185, TOP, 0.26, TOP);
  const arm = [[-0.112, BOTTOM], [0.318, BOTTOM], [0.32, BOTTOM], [0.32, TOP], [0.318, TOP], ...curve.getSpacedPoints(48).map((p) => [p.x, p.y]).toReversed(), ...roundedRect(-0.112, 0.1, BOTTOM, DECK + 0.043, 0.016).slice(14, 21)]; // prettier-ignore
  for (const [x0, x1] of [
    [LEFT, -0.557],
    [0.65, RIGHT],
  ])
    cut(sideways(solid(arm, x0, x1, { round: 0.008, open: ([d]) => d > 0.319 })), lacquer);
  // key bed and key slip
  block(LEFT + 0.01, RIGHT - 0.01, BOTTOM, DECK - 0.068, -FRONT, 0.092);
  cut(solid(roundedRect(-0.56, 0.653, -0.113, -0.1, 0.004), BOTTOM + 0.004, DECK - 0.019, { round: 0.003 }), lacquer);

  // ---------- inside: soundboard, plate, strings, dampers ----------
  cut(solid(outline(0.035, INSIDE - 0.01), TOP - 0.16, TOP - 0.14, { round: 0 }), wood);
  const PLATE = TOP - 0.072,
    plate = outline(0.06, INSIDE + 0.005);
  const windows = [[-0.3, 0.86, 0.12, 0.2], [0.0, 0.84, 0.11, 0.18], [0.33, 0.7, 0.13, 0.12], [-0.33, 1.34, 0.12, 0.17], [-0.04, 1.32, 0.08, 0.15]].map((w) => ellipse(...w)); // prettier-ignore
  cut(solid(plate, TOP - 0.095, PLATE, { round: 0.004, holes: windows }), gold);
  // the ribs of the plate, from its front to its far side: cast with it, so their ends run down into it
  for (const [x, to] of [
    [-0.45, -0.44],
    [-0.14, -0.2],
    [0.17, 0.09],
    [0.47, 0.42],
  ]) {
    const way = [to - x, 1],
      long = Math.hypot(...way),
      length = reach(plate, [x, INSIDE], [way[0] / long, way[1] / long]) - 0.012,
      rib = solid([[0.008, -0.006], [length, -0.006], [length - 0.07, 0.028], [0.05, 0.028]], -0.009, 0.009, { round: 0.004 }); // prettier-ignore
    cut(sideways(rib), gold);
    const mesh = group.children.at(-1);
    mesh.position.set(x, PLATE, -INSIDE);
    mesh.rotation.y = -Math.atan2(way[0], way[1]);
  }
  // every string ends a little inside the plate
  const ends = offset(plate, 0.018),
    string = (x, to, y0, y1) => {
      const from = [x, INSIDE + 0.02],
        way = [to[0] - x, to[1] - from[1]],
        t = Math.min(1, reach(ends, from, way));
      return [V(x, y0, from[1]), V(x + way[0] * t, y1, from[1] + way[1] * t)];
    };
  const plain = [],
    wound = [],
    pins = [];
  for (let i = 0; i < 70; i++) {
    const x = -0.24 + (i / 69) * 0.93;
    plain.push(string(x, [x - 0.16 * (1 - i / 69), TAIL], TOP - 0.05, TOP - 0.054));
  }
  // the bass crosses over them
  for (let i = 0; i < 26; i++) wound.push(string(-0.61 + i * 0.0148, [-0.53 + (i / 25) * 0.56, 1.72 - 0.1 * (i / 25)], TOP - 0.032, TOP - 0.036));
  add(rods(plain, 0.0011, steel), rods(wound, 0.0022, copper));
  add(
    rods(
      [...plain, ...wound].map(([, end]) => [end.clone().setY(PLATE - 0.002), end.clone().setY(end.y + 0.004)]),
      0.0024,
      steel,
    ),
  );
  for (let i = 0; i < 96; i++) {
    const x = -0.6 + (i / 95) * 1.27;
    for (const [dx, d] of [
      [0, INSIDE + 0.014],
      [0.006, INSIDE + 0.034],
    ])
      pins.push([V(x + dx, PLATE - 0.003, d), V(x + dx, TOP - 0.038, d)]);
  }
  add(rods(pins, 0.0028, steel));
  block(-0.6, 0.67, TOP - 0.066, TOP - 0.056, -INSIDE - 0.075, -INSIDE - 0.062, red);
  // the dampers: one small black head on white felt for each note, long in the bass and short toward the treble, none at the very top
  const heads = [],
    felts = [];
  for (let i = 0; i < 64; i++) {
    const u = i / 63,
      x = -0.605 + u * 1.08,
      long = 0.052 - 0.03 * u,
      d = 0.585 + 0.014 * Math.sin(u * 2.6) + long / 2,
      over = x < -0.24 ? 0.014 : 0;
    heads.push([[x, TOP - 0.03 + over, d], [0.008, 0.009, long]]); // prettier-ignore
    felts.push([[x, TOP - 0.042 + over, d], [0.0065, 0.014, long * 0.9]]); // prettier-ignore
  }
  add(blocks(heads, felt), blocks(felts, white));

  // ---------- the music desk, leaning back, with a page on it ----------
  const desk = new THREE.Group();
  desk.position.set(0.047, TOP, -0.33);
  desk.rotation.x = -0.36;
  const paper = document.createElement("canvas");
  paper.width = 2048;
  paper.height = 960;
  const music = new THREE.CanvasTexture(paper);
  music.colorSpace = THREE.SRGBColorSpace;
  music.anisotropy = 8;
  const page = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.206), new THREE.MeshBasicMaterial({ map: music, color: 0xe6e4de }));
  page.position.set(0, 0.127, 0.0018);
  desk.add(
    new THREE.Mesh(sideways(solid([[0.002, 0.016], [0.013, 0.016], [0.013, 0.196], [0.002, 0.196]], -0.4, 0.4, { round: 0.003 })), lacquer), // prettier-ignore
    new THREE.Mesh(solid(roundedRect(-0.42, 0.42, -0.036, 0.014, 0.008), 0.004, 0.02), lacquer),
    page,
  );
  add(desk);

  // ---------- the lid: hinged along the bass side and held open over the treble side ----------
  const lid = new THREE.Group();
  lid.position.set(...HINGE, 0);
  lid.rotation.z = OPEN;
  const under = lacquer.clone();
  Object.assign(under, { roughness: 0.16, envMapIntensity: 1, emissiveMap: mirrored(), emissiveIntensity: 0.13 });
  under.emissive.set(0xffffff);
  under.emissiveMap.repeat.set(1 / (RIGHT - LEFT), 1 / 1.35);
  under.emissiveMap.offset.set(-LEFT / (RIGHT - LEFT), 0);
  // its front part is folded back and lies on the rest
  const leaf = new THREE.Mesh(solid(outline(0, FOLD), 0, 0.02, { round: 0.006 }), under),
    flap = new THREE.Mesh(solid(roundedRect(LEFT, RIGHT, FOLD, 2 * FOLD - FRONT, 0.006), 0.022, 0.04, { round: 0.006 }), lacquer);
  leaf.position.x = flap.position.x = -LEFT;
  lid.add(leaf, flap, rods([[V(0.004, 0.021, FOLD + 0.001), V(RIGHT - LEFT - 0.004, 0.021, FOLD + 0.001)]], 0.0022, brass));
  add(lid);
  const { foot, head, along } = stick(),
    low = V(...foot),
    high = V(...head),
    cup = new THREE.Mesh(solid(roundedRect(along - 0.022, along + 0.022, foot[2] - 0.016, foot[2] + 0.016, 0.006), -0.008, 0.002), lacquer);
  lid.add(cup);
  add(
    rods([[low, high]], 0.0095, lacquer, 24),
    rods([[low, low.clone().lerp(high, 0.03)], [high.clone().lerp(low, 0.035), high]], 0.0115, brass, 24), // prettier-ignore
    rods([[low.clone().setY(TOP - 0.002), low.clone().setY(TOP + 0.005)]], 0.017, brass, 32),
  );

  // ---------- legs, lyre and pedals ----------
  const caster = new THREE.CylinderGeometry(0.028, 0.028, 0.026, 20).rotateZ(Math.PI / 2);
  for (const [x, z] of [
    [LEFT + 0.085, -0.25],
    [RIGHT - 0.085, -0.25],
    [-0.35, -1.55],
  ]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.034, BOTTOM - 0.085, 4, 1).rotateY(Math.PI / 4), lacquer);
    leg.position.set(x, 0.085 + (BOTTOM - 0.085) / 2, z);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.025, 0.035, 16), brass);
    collar.position.set(x, 0.068, z);
    const wheel = new THREE.Mesh(caster, brass);
    wheel.position.set(x, 0.028, z);
    add(leg, collar, wheel);
    block(x - 0.06, x + 0.06, BOTTOM - 0.035, BOTTOM + 0.004, z - 0.06, z + 0.06);
  }
  const mid = PEDAL.x - 0.055;
  for (const s of [-1, 1]) {
    const post = new THREE.CatmullRomCurve3([V(mid + s * 0.075, BOTTOM, 0.165), V(mid + s * 0.045, 0.4, 0.16), V(mid + s * 0.05, 0.2, 0.158), V(mid + s * 0.095, 0.06, 0.155)]); // prettier-ignore
    add(new THREE.Mesh(new THREE.TubeGeometry(post, 40, 0.014, 10), lacquer));
  }
  add(rods([[V(mid - 0.015, BOTTOM, 0.16), V(mid - 0.015, 0.06, 0.16)], [V(mid + 0.015, BOTTOM, 0.16), V(mid + 0.015, 0.06, 0.16)]], 0.0035, brass)); // prettier-ignore
  add(rods([[V(mid - 0.09, 0.05, 0.19), V(mid - 0.2, BOTTOM, 0.42)], [V(mid + 0.09, 0.05, 0.19), V(mid + 0.2, BOTTOM, 0.42)]], 0.007, lacquer)); // prettier-ignore
  cut(solid(roundedRect(mid - 0.125, mid + 0.125, 0.13, 0.205, 0.012), 0.004, 0.08, { round: 0.008 }), lacquer);
  const pedals = [-2, -1, 0].map((i) => {
    const pivot = new THREE.Group();
    pivot.position.set(PEDAL.x + i * 0.055, PEDAL.up - 0.005, PEDAL.z - LEVER);
    const plate = new THREE.Mesh(box, brass);
    plate.scale.set(0.022, 0.01, 0.1);
    plate.position.z = 0.05;
    const toe = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.01, 20), brass);
    toe.position.z = LEVER - 0.015;
    pivot.add(plate, toe);
    add(pivot);
    return pivot;
  });

  // ---------- the bench ----------
  const leather = new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.62, envMap: polish, envMapIntensity: 0.5 });
  const z = HIP.z + 0.035;
  cut(solid(roundedRect(-0.34, 0.34, -z - 0.17, -z + 0.17, 0.035), SEAT - 0.045, SEAT, { round: 0.018, steps: 6 }), leather);
  block(-0.33, 0.33, SEAT - 0.1, SEAT - 0.044, z - 0.16, z + 0.16);
  for (const x of [-0.295, 0.295])
    for (const dz of [-0.125, 0.125]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.018, SEAT - 0.09, 4, 1).rotateY(Math.PI / 4), lacquer);
      leg.position.set(x, (SEAT - 0.09) / 2, z + dz);
      add(leg);
    }

  // ---------- a polished floor with a pool of light, and the shade under what stands on it ----------
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(5, 64).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: "varying vec2 p; void main() { p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: /* glsl */ `varying vec2 p;
        float shade(vec2 at, vec2 r) { vec2 d = (p - at) / r; return 1.0 - 0.7 * exp(-dot(d, d)); }
        void main() {
          vec2 q = p - vec2(0.15, -0.35);
          float light = exp(-dot(q, q) * 0.55);
          vec3 c = mix(vec3(0.009, 0.014, 0.022), vec3(0.085, 0.068, 0.052), light);
          c *= shade(vec2(0.04, -0.75), vec2(0.62, 0.85)) * shade(vec2(0.0, 0.57), vec2(0.34, 0.19));
          c *= shade(vec2(-0.59, -0.25), vec2(0.08)) * shade(vec2(0.69, -0.25), vec2(0.08)) * shade(vec2(-0.35, -1.55), vec2(0.09)) * shade(vec2(0.03, -0.14), vec2(0.17, 0.1));
          // where the shoes stand: the whole left one, the heel of the right one
          c *= shade(vec2(-0.155, 0.045), vec2(0.06, 0.14)) * shade(vec2(0.098, 0.125), vec2(0.05, 0.06)) * shade(vec2(0.1, 0.02), vec2(0.075, 0.13));
          gl_FragColor = vec4(c, 1.0 - smoothstep(1.8, 4.6, length(p)));
        }`,
    }),
  );
  floor.renderOrder = -1;
  add(floor);

  return {
    group,
    /** The page on the desk shows the piece that is played. */
    page(score, title, sharp) {
      drawSheet(paper, score, title, sharp);
      music.needsUpdate = true;
    },
    /** The sustain pedal is the right one; `down` 0 to 1. */
    pedal(down) {
      pedals[2].rotation.x = Math.asin(((PEDAL.up - PEDAL.down) * down) / LEVER);
    },
  };
}
