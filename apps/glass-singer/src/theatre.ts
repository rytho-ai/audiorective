/** A small old theatre: a red curtain, a worn wooden floor, footlights and one microphone for two. Metres, y up, the audience at +z. */
import * as THREE from "three";
import { Stage, type View } from "../../glass-kit/src/stage";

export const MIC = new THREE.Vector3(0, 1.42, 0.36);
export const VIEWS = {
  Wide: { from: [0.2, 1.25, 5.7], to: [0, 0.875, 0], fov: 24.5, tall: { from: [0.1, 1.3, 6.4], to: [0, 0.95, 0], fov: 27 } },
  Duet: { from: [-0.35, 1.5, 2.75], to: [0, 1.38, 0.05], fov: 26, tall: { from: [-0.1, 1.5, 3.6], to: [0, 1.36, 0.05], fov: 26 } },
  Him: { from: [0.32, 1.62, 1.7], to: [-0.4, 1.56, 0.02], fov: 25, tall: { from: [0.2, 1.6, 2.1], to: [-0.42, 1.55, 0.02], fov: 26 } },
  Her: { from: [-0.3, 1.52, 1.7], to: [0.42, 1.46, 0.02], fov: 25, tall: { from: [-0.2, 1.52, 2.1], to: [0.42, 1.46, 0.02], fov: 26 } },
  Breath: { from: [0.1, 1.34, 2.2], to: [0, 1.32, 0], fov: 30, tall: { from: [0.1, 1.34, 3.4], to: [0, 1.32, 0], fov: 30 } },
} satisfies Record<string, View>;
export type ViewName = keyof typeof VIEWS;

const paint = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d", { willReadFrequently: true })!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Dims a lit surface away from a middle, so that the room falls into the dark. */
function pool(m: THREE.Material, axes: string, shade: string): void {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vPool;").replace("#include <begin_vertex>", `#include <begin_vertex>\nvPool = ${axes};`); // prettier-ignore
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vPool;").replace("#include <opaque_fragment>", `outgoingLight *= ${shade};\n#include <opaque_fragment>`); // prettier-ignore
  };
}

function curtain(): THREE.Object3D {
  const group = new THREE.Group();
  const drape = (width: number, height: number, folds: number, deep: number, bottom: (x: number) => number) => {
    const nx = 900, ny = 36, g = new THREE.PlaneGeometry(width, height, nx, ny), at = g.attributes.position!; // prettier-ignore
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i),
        v = 0.5 - at.getY(i) / height; // 0 at the top
      const phase = x * folds + 1.3 * Math.sin(x * 1.7) + 0.35 * Math.sin(x * 5.3 + v * 1.4);
      const wave = Math.sin(phase) * 0.72 + Math.sin(phase * 2.1 + 0.8) * 0.2 + Math.sin(phase * 0.47) * 0.35;
      at.setZ(i, wave * deep * (0.55 + 0.45 * v));
      at.setX(i, x + Math.cos(phase) * deep * 0.35 * v);
      at.setY(i, height / 2 - v * (height - bottom(x)));
    }
    g.computeVertexNormals();
    return g;
  };
  const velvet = new THREE.MeshPhysicalMaterial({ color: "#650c1a", roughness: 0.82, sheen: 1, sheenColor: new THREE.Color("#ff5145"), sheenRoughness: 0.42, envMapIntensity: 0.25, side: THREE.DoubleSide }); // prettier-ignore
  pool(
    velvet,
    "position.xy",
    "mix(0.045, 1.0, exp(-dot(vPool * vec2(0.30, 0.40) + vec2(0.0, 0.10), vPool * vec2(0.30, 0.40) + vec2(0.0, 0.10)) * 1.55))",
  );
  const back = new THREE.Mesh(
    drape(11, 4.6, 13, 0.11, () => 0),
    velvet,
  );
  back.position.set(0, 2.3, -1.9);
  back.receiveShadow = true;
  // the short curtain above, in swags, with a gold fringe
  const swag = (x: number) => 0.34 * Math.abs(Math.sin((x * Math.PI) / 1.5)) ** 0.7;
  const top = velvet.clone();
  pool(top, "position.xy", "mix(0.05, 0.8, exp(-vPool.x * vPool.x * 0.22))");
  const pelmet = new THREE.Mesh(drape(11, 0.95, 21, 0.05, swag), top);
  pelmet.position.set(0, 3.42, -1.25);
  const gold = new THREE.MeshStandardMaterial({ color: "#c98f35", roughness: 0.45, metalness: 0.65 });
  pool(gold, "position.xy", "mix(0.05, 0.9, exp(-vPool.x * vPool.x * 0.22))");
  const line = Array.from({ length: 400 }, (_, i) => { const x = -5.5 + (i / 399) * 11; return new THREE.Vector3(x, -0.475 + swag(x) - 0.01, 0.035 + 0.02 * Math.sin(x * 21)); }); // prettier-ignore
  const fringe = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), 900, 0.014, 6), gold);
  pelmet.add(fringe);
  group.add(back, pelmet);
  return group;
}

function floor(): THREE.Object3D {
  const boards = paint(1024, 1024, (g) => {
    for (let k = 0; k < 14; k++) {
      const x = (k * 1024) / 14, l = 17 + random() * 7; // prettier-ignore
      g.fillStyle = `hsl(${18 + random() * 7} ${48 + random() * 10}% ${l}%)`;
      g.fillRect(x, 0, 1024 / 14 + 1, 1024);
      for (let i = 0; i < 90; i++) {
        g.strokeStyle = random() > 0.5 ? "#00000018" : "#ffb77a0c";
        g.lineWidth = 0.6 + random() * 1.8;
        const a = x + random() * 73, w = random() * 5; // prettier-ignore
        g.beginPath();
        g.moveTo(a, 0);
        g.bezierCurveTo(a + w, 340, a - w, 680, a, 1024);
        g.stroke();
      }
      g.fillStyle = "#080302";
      g.fillRect(x, 0, 2.5, 1024);
      g.fillRect(x, random() * 1024, 73, 2);
    }
  });
  boards.wrapS = boards.wrapT = THREE.RepeatWrapping;
  boards.repeat.set(5, 2.4);
  const wood = new THREE.MeshStandardMaterial({ map: boards, roughness: 0.42, metalness: 0, envMapIntensity: 0.5 });
  pool(wood, "position.xz", "mix(0.02, 1.15, exp(-dot(vPool * vec2(0.36, 0.42), vPool * vec2(0.36, 0.42)) * 1.6))");
  const m = new THREE.Mesh(new THREE.PlaneGeometry(11, 5).rotateX(-Math.PI / 2), wood);
  m.receiveShadow = true;
  m.position.z = 0.3;
  const group = new THREE.Group();
  group.add(m);
  // the dark house in front of the stage's edge
  const pit = new THREE.Mesh(new THREE.PlaneGeometry(30, 12), new THREE.MeshBasicMaterial({ color: "#070203" }));
  pit.position.set(0, -6, 2.79);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(11, 0.09, 0.05), new THREE.MeshStandardMaterial({ color: "#3a1a0c", roughness: 0.5 }));
  lip.position.set(0, -0.045, 2.8);
  group.add(pit, lip);
  return group;
}

function footlights(): THREE.Object3D {
  const group = new THREE.Group(), brass = new THREE.MeshStandardMaterial({ color: "#c79a4b", roughness: 0.28, metalness: 1, side: THREE.DoubleSide }); // prettier-ignore
  const shell = new THREE.SphereGeometry(0.095, 28, 14, 0, Math.PI, 0, Math.PI * 0.5);
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffc37a").multiplyScalar(2.2) });
  for (let i = -3; i <= 3; i++) {
    const lamp = new THREE.Group(), back = new THREE.Mesh(shell, brass), bulb = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 10), glow); // prettier-ignore
    bulb.position.set(0, 0.035, -0.012);
    lamp.add(back, bulb);
    lamp.position.set(i * 0.56, 0, 0.98);
    group.add(lamp);
  }
  return group;
}

/** A ribbon microphone of the old kind, on a stand with a heavy round foot. */
function microphone(): THREE.Object3D {
  const group = new THREE.Group();
  const chrome = new THREE.MeshStandardMaterial({ color: "#e9e4da", roughness: 0.16, metalness: 1, envMapIntensity: 1.3 });
  const brass = new THREE.MeshStandardMaterial({ color: "#d0a050", roughness: 0.24, metalness: 1, envMapIntensity: 1.2 });
  const dark = new THREE.MeshStandardMaterial({ color: "#1d1512", roughness: 0.5, metalness: 0.4 });
  const cast = (m: THREE.Mesh) => ((m.castShadow = true), m);
  const rod = (r: number, h: number, y: number, m: THREE.Material) => { const o = cast(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), m)); o.position.y = y; group.add(o); return o; }; // prettier-ignore
  const foot = cast(new THREE.Mesh(new THREE.LatheGeometry([[0, 0.034], [0.03, 0.034], [0.05, 0.028], [0.12, 0.02], [0.145, 0.012], [0.15, 0.004], [0.148, 0]].map(([r, y]) => new THREE.Vector2(r, y)), 64), dark)); // prettier-ignore
  group.add(foot);
  rod(0.0105, 0.78, 0.42, chrome);
  rod(0.0072, 0.5, 1.05, chrome);
  rod(0.0155, 0.055, 0.815, brass);
  const top = MIC.y - 0.105;
  rod(0.013, 0.03, top - 0.012, brass);
  const yoke = cast(new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.0052, 12, 48, Math.PI), brass));
  yoke.rotation.z = Math.PI;
  yoke.position.y = top + 0.068;
  yoke.scale.set(1, 1.02, 1);
  group.add(yoke);
  const mesh = paint(256, 256, (g) => {
    g.fillStyle = "#6f675c";
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) for (let x = 0; x < 256; x += 16) { g.fillStyle = "#0d0a09"; g.beginPath(); g.arc(x + 8, y + 8, 5.6, 0, 7); g.fill(); } // prettier-ignore
  });
  mesh.wrapS = mesh.wrapT = THREE.RepeatWrapping;
  mesh.repeat.set(26, 26);
  const outline = (w: number, h: number, r: number) => { const s = new THREE.Shape(); s.moveTo(-w + r, -h).lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h).lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r).lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h); return s; }; // prettier-ignore
  const body = cast(new THREE.Mesh(new THREE.ExtrudeGeometry(outline(0.042, 0.078, 0.028), { depth: 0.036, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 5, curveSegments: 20 }), new THREE.MeshStandardMaterial({ map: mesh, metalness: 0.85, roughness: 0.42 }))); // prettier-ignore
  body.position.set(0, MIC.y, MIC.z * 0 - 0.018);
  const frame = outline(0.0515, 0.0875, 0.034);
  frame.holes.push(new THREE.Path(outline(0.043, 0.079, 0.029).getPoints(20)));
  const band = new THREE.ExtrudeGeometry(frame, { depth: 0.028, bevelSize: 0.0025, bevelThickness: 0.0025, bevelSegments: 4, curveSegments: 24 });
  const rim = cast(new THREE.Mesh(band, chrome));
  rim.position.set(0, MIC.y, -0.014);
  group.add(body, rim);
  for (const y of [-0.05, -0.025, 0, 0.025, 0.05]) for (const z of [0.0265, -0.0265]) { const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.086, 10).rotateZ(Math.PI / 2), chrome); bar.position.set(0, MIC.y + y, z); group.add(bar); } // prettier-ignore
  group.position.set(MIC.x, 0, MIC.z);
  return group;
}

export function createTheatre(canvas: HTMLCanvasElement): Stage {
  const stage = new Stage(canvas, VIEWS, { room: false, key: "#ffe6c4", rim: "#ffb37a", studio: ["#fff3e2", "#ffd9a8", "#ff9a6a", "#ffe9cf"] });
  const { scene } = stage;
  const dark = new THREE.Mesh(new THREE.SphereGeometry(30, 24, 16), new THREE.MeshBasicMaterial({ color: "#070203", side: THREE.BackSide }));
  // light from the curtain's foot, and a cool breath from the side so that the red does not swallow the glass
  const side = new THREE.DirectionalLight("#cfe6e4", 0.7);
  side.position.set(4, 2, 1.5);
  scene.add(dark, curtain(), floor(), footlights(), microphone(), side);
  return stage;
}
