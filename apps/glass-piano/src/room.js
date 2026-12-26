// The rest of the piano and the bench, in the same dark lacquer: what the view of the pianist shows beyond the keyboard. Metres.
import * as THREE from "three";
import { HIP, PEDAL, SEAT } from "./pianist.js";

/** `cabinet` is the lacquer of the keyboard, `sheen` a painted soft light for the lid, `studio` what the brass mirrors. */
export function createRoom(cabinet, sheen, studio) {
  // broad and flat, these would catch the lamps as one brown patch
  const lacquer = cabinet.clone();
  lacquer.roughness = 0.55;
  sheen.repeat.set(1 / 1.4, 1 / 1.45);
  sheen.offset.set(0.62 / 1.4, -0.23 / 1.45);
  const top = new THREE.MeshBasicMaterial({ map: sheen });
  const group = new THREE.Group();
  const box = new THREE.BoxGeometry();
  const block = (x0, x1, y0, y1, z0, z1, material = lacquer) => {
    const m = new THREE.Mesh(box, material);
    m.scale.set(x1 - x0, y1 - y0, z1 - z0);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    group.add(m);
    return m;
  };
  const leg = (x, z, top, r0, r1) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, top, 20), lacquer);
    m.position.set(x, top / 2, z);
    group.add(m);
  };

  // the case of a grand: straight on the bass side, curved on the treble side
  const left = -0.611,
    right = 0.705,
    back = -0.238;
  const shape = new THREE.Shape();
  // (drawn in x and -z, then laid flat)
  shape.moveTo(left, -back);
  shape.lineTo(left, 1.42);
  shape.bezierCurveTo(left, 1.68, -0.02, 1.68, 0.1, 1.38);
  shape.bezierCurveTo(0.24, 1.0, 0.705, 1.02, right, 0.62);
  shape.lineTo(right, -back);
  const body = (depth, y, material) => {
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
      curveSegments: 40,
    });
    const m = new THREE.Mesh(g.rotateX(-Math.PI / 2), material);
    m.position.y = y;
    group.add(m);
  };
  body(0.158, 0.618, lacquer);
  body(0.01, 0.787, top);
  // key blocks and key bed
  block(left, -0.556, 0.64, 0.757, back, 0.1);
  block(0.649, right, 0.64, 0.757, back, 0.1);
  block(left, right, 0.622, 0.652, back, 0.092);
  leg(-0.555, -0.14, 0.62, 0.045, 0.028);
  leg(0.65, -0.14, 0.62, 0.045, 0.028);
  leg(-0.3, -1.35, 0.62, 0.05, 0.03);

  // the pedals
  const brass = new THREE.MeshStandardMaterial({ color: 0xb9925c, metalness: 0.85, roughness: 0.3, envMap: studio, envMapIntensity: 1.6 });
  const mid = PEDAL.x - 0.055;
  for (const x of [mid - 0.07, mid + 0.07]) block(x - 0.008, x + 0.008, 0.06, 0.62, -0.17, -0.154);
  block(mid - 0.1, mid + 0.1, 0.004, 0.066, -0.185, -0.128);
  const pedals = [-2, -1, 0].map((i) => {
    const pivot = new THREE.Group();
    pivot.position.set(PEDAL.x + i * 0.055, PEDAL.up - 0.005, -0.13);
    const plate = new THREE.Mesh(box, brass);
    plate.scale.set(0.022, 0.01, 0.09);
    plate.position.z = 0.045;
    pivot.add(plate);
    group.add(pivot);
    return pivot;
  });

  // the bench
  const leather = new THREE.MeshStandardMaterial({ color: 0x151821, roughness: 0.6, metalness: 0.05 });
  const z = HIP.z + 0.035;
  block(-0.34, 0.34, SEAT - 0.04, SEAT, z - 0.17, z + 0.17, leather);
  block(-0.33, 0.33, SEAT - 0.09, SEAT - 0.04, z - 0.16, z + 0.16);
  for (const x of [-0.3, 0.3]) for (const dz of [-0.13, 0.13]) leg(x, z + dz, SEAT - 0.08, 0.024, 0.016);

  // a floor that fades into the dark
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(3.2, 64).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: "varying vec2 p; void main() { p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader:
        "varying vec2 p; void main() { float light = exp(-dot(p, p) * 1.3); gl_FragColor = vec4(mix(vec3(0.006, 0.008, 0.015), vec3(0.028, 0.035, 0.055), light), 1.0 - smoothstep(1.2, 3.2, length(p))); }",
    }),
  );
  floor.renderOrder = -1;
  group.add(floor);

  return {
    group,
    /** The sustain pedal is the right one; `down` 0 to 1. */
    pedal(down) {
      pedals[2].rotation.x = Math.asin(((PEDAL.up - PEDAL.down) * down) / 0.045);
    },
  };
}
