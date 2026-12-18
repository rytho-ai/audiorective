import * as THREE from "three";
import { floorTexture, glowTexture, woodTexture, plasterTexture, sleeveTexture } from "./textures";
import { LAYOUT } from "./types";

const H = LAYOUT.halfRoom;
const C = LAYOUT.ceiling;

const beamMat = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color("#f4e6c4") }, uOpacity: { value: 0.34 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying float vT;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vT = clamp(0.5 - position.y / ${C.toFixed(2)}, 0.0, 1.0); // 0 at the lamp, 1 at the floor
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity;
      varying vec3 vN; varying vec3 vV; varying float vT;
      void main() {
        float f = abs(dot(normalize(vN), normalize(vV)));
        float a = uOpacity * pow(f, 1.8) * smoothstep(0.0, 0.18, vT) * (1.0 - 0.55 * vT);
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });

export interface RoomParts {
  room: THREE.Group;
  update(t: number): void;
}

export function buildRoom(aniso: number): RoomParts {
  const room = new THREE.Group();
  room.name = "room";

  // floor
  const ft = floorTexture(aniso);
  ft.repeat.set(3, 3);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(H * 2, H * 2).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: ft, roughness: 0.57, metalness: 0.02 }),
  );
  floor.receiveShadow = true;
  room.add(floor);

  // walls: single-sided, facing inward, so the camera outside a wall sees through it
  const slats = woodTexture(aniso);
  slats.center.set(0.5, 0.5);
  slats.rotation = Math.PI / 2;
  slats.repeat.set(2, 8);
  const brass = new THREE.MeshStandardMaterial({ color: "#deaa66", emissive: "#91592b", emissiveIntensity: 0.26, metalness: 0.46, roughness: 0.36 });
  const strip = new THREE.MeshBasicMaterial({ color: "#ffcf8c" });
  const panelMat = new THREE.MeshStandardMaterial({ map: slats, color: "#aa9380", roughness: 0.68 });
  const trimMat = new THREE.MeshStandardMaterial({ color: "#452b23", roughness: 0.52 });
  const edge = new THREE.PlaneGeometry(H * 2, 0.64).rotateX(-Math.PI / 2);
  const shades = new THREE.BufferAttribute(new Float32Array([0.28, 0.28, 0.28, 0.28, 0.28, 0.28, 1, 1, 1, 1, 1, 1]), 3);
  edge.setAttribute("color", shades);
  const shade = new THREE.MeshBasicMaterial({
    vertexColors: true,
    blending: THREE.MultiplyBlending,
    premultipliedAlpha: true,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
  });
  const walls: { pos: [number, number]; ry: number }[] = [
    { pos: [0, -H], ry: 0 }, // north, faces +Z
    { pos: [0, H], ry: Math.PI }, // south
    { pos: [-H, 0], ry: Math.PI / 2 }, // west, faces +X
    { pos: [H, 0], ry: -Math.PI / 2 }, // east
  ];
  for (const w of walls) {
    const side = walls.indexOf(w);
    const wallMat = new THREE.MeshBasicMaterial({ map: plasterTexture(aniso, side === 0 ? [-2.3, 0, 2.5] : [-1.7, 1.7]) });
    const g = new THREE.Group();
    g.position.set(w.pos[0], 0, w.pos[1]);
    g.rotation.y = w.ry;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, C), wallMat);
    plane.position.y = C / 2;
    plane.receiveShadow = true;
    g.add(plane);
    const wain = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, 0.95), trimMat);
    wain.position.set(0, 0.475, 0.004);
    wain.receiveShadow = true;
    g.add(wain);
    const shadow = new THREE.Mesh(edge, shade);
    shadow.position.set(0, 0.004, 0.32);
    g.add(shadow);
    const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.058, 0.83, 0.046), panelMat, 80);
    for (let i = 0; i < 80; i++) ribs.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-H + 0.05 + i * 0.1, 0.54, 0.026));
    g.add(ribs);
    const cove = new THREE.Mesh(new THREE.BoxGeometry(H * 2, 0.015, 0.045), strip);
    cove.position.set(0, 1.002, 0.024);
    g.add(cove);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(H * 2, 0.05, 0.12), brass);
    rail.position.set(0, 0.97, 0.025);
    g.add(rail);
    const base = new THREE.Mesh(new THREE.BoxGeometry(H * 2, 0.14, 0.04), trimMat);
    base.position.set(0, 0.07, 0.02);
    g.add(base);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(H * 2, 0.1, 0.08), trimMat);
    cornice.position.set(0, C - 0.05, 0.04);
    g.add(cornice);
    g.name = `wall${walls.indexOf(w)}`;
    room.add(g);
  }

  // Framed prints (x along the wall, facing into the room)
  const frames: { wall: number; x: number; y: number; w: number; h: number }[] = [
    { wall: 0, x: -2.3, y: 1.95, w: 1.0, h: 1.35 },
    { wall: 0, x: 0.0, y: 1.74, w: 1.7, h: 0.84 },
    { wall: 0, x: 2.5, y: 1.95, w: 0.9, h: 1.2 },
    { wall: 2, x: -1.4, y: 1.9, w: 1.3, h: 0.95 },
    { wall: 2, x: 1.8, y: 1.9, w: 0.9, h: 1.25 },
    { wall: 3, x: -1.6, y: 1.9, w: 1.1, h: 1.4 },
    { wall: 3, x: 1.5, y: 1.95, w: 1.5, h: 0.95 },
    { wall: 1, x: -2.0, y: 1.9, w: 1.0, h: 1.3 },
    { wall: 1, x: 2.0, y: 1.9, w: 1.2, h: 0.9 },
  ];

  for (const f of frames) {
    const host = room.children[1 + f.wall] as THREE.Group; // children[0] is the floor
    const fr = new THREE.Group();
    fr.position.set(f.x, f.y, 0.03);
    const bw = 0.032;
    const mk = (w: number, h: number, x: number, y: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), brass);
      m.position.set(x, y, 0.01);
      m.castShadow = true;
      fr.add(m);
    };
    mk(f.w + bw * 2, bw, 0, f.h / 2 + bw / 2);
    mk(f.w + bw * 2, bw, 0, -f.h / 2 - bw / 2);
    mk(bw, f.h, -f.w / 2 - bw / 2, 0);
    mk(bw, f.h, f.w / 2 + bw / 2, 0);
    const print = new THREE.MeshBasicMaterial({ map: sleeveTexture(aniso, frames.indexOf(f), f.w / f.h) });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(f.w, f.h), print);
    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(f.w * 0.72, 0.045, 0.09), brass);
    lightBar.position.set(0, f.h / 2 + 0.15, 0.1);
    fr.add(lightBar);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(f.w * 0.66, 0.014, 0.045), strip);
    bulb.position.set(0, f.h / 2 + 0.127, 0.125);
    fr.add(bulb);
    panel.receiveShadow = true;
    fr.add(panel);
    host.add(fr);
  }

  // spotlights and beams
  const glow = glowTexture();
  const spotAt = (x: number, z: number, intensity: number, angle: number) => {
    const lamp = new THREE.Group();
    lamp.position.set(x, C, z);
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.11, 0.16, 20),
      new THREE.MeshStandardMaterial({ color: "#14110e", roughness: 0.5, metalness: 0.4 }),
    );
    housing.position.y = -0.08;
    lamp.add(housing);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.075, 20).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#fff1cf", toneMapped: false }),
    );
    lens.position.y = -0.165;
    lamp.add(lens);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color: "#ffe9bd",
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    halo.scale.setScalar(0.9);
    halo.position.y = -0.22;
    lamp.add(halo);

    const s = new THREE.SpotLight("#ffe9c8", intensity, 0, angle, 0.75, 2);
    s.position.set(0, -0.1, 0);
    s.castShadow = true;
    s.shadow.mapSize.set(1024, 1024);
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.02;
    s.shadow.radius = 5;
    s.shadow.camera.near = 1;
    s.shadow.camera.far = C + 1;
    lamp.add(s);
    const target = new THREE.Object3D();
    target.position.set(0, -C, 0);
    lamp.add(target);
    s.target = target;

    const ang = angle * 0.82;
    const beamH = C - 0.2;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.1, Math.tan(ang) * beamH, beamH, 48, 1, true), beamMat());
    cone.position.y = -0.2 - beamH / 2;
    cone.renderOrder = 2;
    lamp.add(cone);
    room.add(lamp);
    return lamp;
  };
  spotAt(LAYOUT.turntable.x, LAYOUT.turntable.z, 70, 0.46);
  spotAt(LAYOUT.fountain.x, LAYOUT.fountain.z, 70, 0.5);
  spotAt(LAYOUT.table.x, LAYOUT.table.z, 40, 0.42);

  // Ground the two circular plinths even outside the spotlight cones.
  const contact = new THREE.MeshBasicMaterial({ map: glow, color: "#1c0f12", transparent: true, opacity: 0.94, depthWrite: false });
  for (const { x, z } of [LAYOUT.fountain, LAYOUT.turntable]) {
    const base = new THREE.Mesh(new THREE.PlaneGeometry(3.55, 3.55).rotateX(-Math.PI / 2), contact);
    base.position.set(x, 0.008, z);
    room.add(base);
  }
  // soft fill so the room is never pitch black
  room.add(new THREE.HemisphereLight("#88796f", "#4d3844", 1.4));
  room.add(new THREE.AmbientLight("#3a322a", 0.9));

  // dust in the beams
  const N = 140;
  const seeds = new Float32Array(N * 4);
  const pos = new Float32Array(N * 3);
  const spots = [LAYOUT.turntable, LAYOUT.fountain, LAYOUT.table];
  for (let i = 0; i < N; i++) {
    const s = spots[i % 3]!;
    seeds[i * 4] = s.x;
    seeds[i * 4 + 1] = s.z;
    seeds[i * 4 + 2] = Math.random() * 6.28;
    seeds[i * 4 + 3] = Math.random();
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(
    dg,
    new THREE.PointsMaterial({
      color: "#f4e6c4",
      size: 0.03,
      map: glow,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  dust.frustumCulled = false;
  room.add(dust);

  return {
    room,
    update(t) {
      for (let i = 0; i < N; i++) {
        const a = seeds[i * 4 + 2]! + t * (0.05 + seeds[i * 4 + 3]! * 0.08);
        const rr = 0.2 + seeds[i * 4 + 3]! * 1.2;
        pos[i * 3] = seeds[i * 4]! + Math.cos(a) * rr;
        pos[i * 3 + 2] = seeds[i * 4 + 1]! + Math.sin(a * 1.3) * rr;
        pos[i * 3 + 1] = 0.4 + ((seeds[i * 4 + 3]! * 3 + t * 0.04 * (1 + seeds[i * 4 + 3]!)) % 1) * 2.8;
      }
      dg.attributes.position!.needsUpdate = true;
    },
  };
}
