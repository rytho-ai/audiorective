/** A playable corner of the gallery. Keep the visitor as the listener's parent even during a jump. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { initialMix, layers, type Layer, type Mix } from "../remix";
import { glowTexture } from "./textures";

export const pads = {
  drums: { name: "鼓組", color: "#ff9161", x: -2.48, z: 1.96, height: 0.26 },
  bass: { name: "貝斯", color: "#a89afe", x: -0.92, z: 0.62, height: 0.44 },
  keys: { name: "合成器", color: "#68ebcb", x: 0.92, z: 0.62, height: 0.44 },
  voice: { name: "人聲", color: "#ffcf66", x: 2.48, z: 1.96, height: 0.26 },
};
const radius = 0.79;
const enamel = (color: string) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.12, emissive: color, emissiveIntensity: 0.22 });
const ink = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false });

function piece(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function headphones() {
  const body = new THREE.Group();
  const shell = enamel("#fff0cc"),
    rubber = enamel("#272231"),
    gold = enamel("#ff9437"),
    visor = enamel("#111421");
  const round = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 3, r);
  const head = new THREE.Group();
  body.add(head);
  head.position.y = 0.95;
  piece(head, round(0.69, 0.57, 0.55, 0.21), shell);
  piece(head, round(0.54, 0.33, 0.12, 0.1), visor, 0, 0, 0.238);
  for (const s of [-1, 1]) {
    piece(head, new THREE.CapsuleGeometry(0.026, 0.065, 4, 12), ink("#c0ffed"), s * 0.104, 0.005, 0.303);
    piece(head, new THREE.CylinderGeometry(0.15, 0.15, 0.13, 28), rubber, s * 0.35, 0).rotation.z = Math.PI / 2;
    piece(head, new THREE.CylinderGeometry(0.108, 0.108, 0.025, 28), gold, s * 0.42, 0).rotation.z = Math.PI / 2;
  }
  piece(head, new THREE.TorusGeometry(0.36, 0.037, 10, 40, Math.PI), rubber);
  piece(body, round(0.45, 0.47, 0.38, 0.15), gold, 0, 0.47);
  piece(body, round(0.33, 0.32, 0.16, 0.08), rubber, 0, 0.47, -0.21);
  piece(body, round(0.18, 0.042, 0.02, 0.01), ink("#a4ffe1"), 0, 0.5, -0.293);
  const limbs = [-1, 1].map((s) => {
    const leg = new THREE.Group(),
      arm = new THREE.Group();
    body.add(leg, arm);
    leg.position.set(s * 0.13, 0.32, 0);
    arm.position.set(s * 0.25, 0.61, 0);
    piece(leg, new THREE.CapsuleGeometry(0.072, 0.12, 4, 10), rubber, 0, -0.12);
    piece(leg, round(0.19, 0.15, 0.29, 0.07), shell, 0, -0.245, 0.028);
    piece(arm, new THREE.CapsuleGeometry(0.078, 0.15, 4, 10), gold, 0, -0.09);
    piece(arm, new THREE.SphereGeometry(0.087, 12, 8), shell, 0, -0.24);
    return { leg, arm, s };
  });
  let stride = 0;
  function pose(dx: number, dz: number, air: boolean, dt: number, t: number, impact: number) {
    const speed = Math.hypot(dx, dz);
    if (speed > 0.001) {
      const angle = Math.atan2(dx, dz) - body.rotation.y;
      body.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 15));
    }
    stride += speed * 5;
    const walk = Math.sin(stride) * Math.min(1, speed / Math.max(0.001, dt * 2));
    for (const { leg, arm, s } of limbs) {
      leg.rotation.x = s * (air ? 0.65 : walk * 0.68);
      arm.rotation.x = -s * walk * 0.68;
      arm.rotation.z = s * (air ? 1.22 : 0.18);
    }
    head.position.y = 0.95 + Math.sin(t * 3) * 0.014;
    body.scale.y = 1 - impact * 0.15;
    body.scale.x = 1 + impact * 0.09;
  }
  return { body, pose };
}

function record(key: Layer, stage: THREE.Group) {
  const { height, color, x, z } = pads[key];
  const disc = new THREE.Group();
  disc.position.set(x, 0, z);
  stage.add(disc);
  const vinyl = enamel("#262128"),
    label = ink(color);
  const top = piece(disc, new THREE.CylinderGeometry(radius, radius + 0.02, height, 64), vinyl, 0, height / 2);
  const ring = (r: number, w: number, y: number, mat: THREE.Material) =>
    piece(disc, new THREE.RingGeometry(r - w, r, 64).rotateX(-Math.PI / 2), mat, 0, y);
  const groove = ink("#514652");
  for (let i = 0; i < 5; i++) ring(0.37 + i * 0.065, 0.008, height + 0.004, groove);
  ring(0.77, 0.04, height + 0.005, label);
  ring(0.3, 0.024, height + 0.006, label);
  ring(0.25, 0.25, height + 0.004, label);
  ring(0.04, 0.04, height + 0.008, vinyl);
  piece(disc, new THREE.CylinderGeometry(radius + 0.01, radius + 0.02, 0.042, 64), label, 0, 0.085);
  const halo = new THREE.MeshBasicMaterial({ map: glowTexture(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  piece(disc, new THREE.PlaneGeometry(3.25, 3.25).rotateX(-Math.PI / 2), halo, 0, 0.015);
  const ripple = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false });
  const wave = ring(0.75, 0.02, height + 0.012, ripple);
  let age = 1;
  return {
    top,
    hit() {
      age = 0;
    },
    update(dt: number, on: boolean) {
      age = Math.min(1, age + dt * 1.6);
      label.color.set(color).multiplyScalar(on ? 1 : 0.21);
      halo.opacity = on ? 0.86 : 0.1;
      wave.scale.setScalar(1 + age * 0.92);
      ripple.opacity = 1 - age;
    },
  };
}

export function buildRemix(visitor: THREE.Group, change: (mix: Mix) => void) {
  const stage = new THREE.Group();
  const { body, pose } = headphones();
  visitor.add(body);
  stage.add(new THREE.HemisphereLight("#fff5ed", "#b499e8", 1.4));
  const discs = layers.map((key) => record(key, stage));
  const shadow = piece(
    stage,
    new THREE.CircleGeometry(0.32, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#100e17", transparent: true, opacity: 0.65, depthWrite: false }),
  );
  let mix = initialMix();
  const pos = visitor.position;
  let flight: { start: THREE.Vector3; key: Layer; elapsed: number; duration: number } | null = null;
  let airborne = false,
    vy = 0,
    impact = 0;
  function reset() {
    pos.set(0, 0, 2.48);
    visitor.rotation.y = 0;
    body.rotation.y = 0;
    flight = null;
    airborne = false;
    vy = impact = 0;
    mix = initialMix();
    change(mix);
  }
  function jump(key?: Layer) {
    if (airborne) return;
    airborne = true;
    if (key) {
      const dest = pads[key];
      flight = { start: pos.clone(), key, elapsed: 0, duration: 0.6 + Math.hypot(pos.x - dest.x, pos.z - dest.z) * 0.068 };
    } else vy = 5.65;
  }
  function hit(ray: THREE.Raycaster) {
    const index = discs.findIndex((d) => ray.intersectObject(d.top, false).length > 0);
    return layers[index];
  }
  function step(dt: number, t: number, velocity: THREE.Vector2) {
    const x = pos.x,
      z = pos.z;
    let landed = false;
    if (flight) {
      const { key, start, duration } = flight;
      const dest = pads[key];
      const u = Math.min(1, (flight.elapsed += dt) / duration);
      pos.set(
        THREE.MathUtils.lerp(start.x, dest.x, u),
        THREE.MathUtils.lerp(start.y, dest.height, u) + 4.8 * u * (1 - u),
        THREE.MathUtils.lerp(start.z, dest.z, u),
      );
      if (u === 1) {
        flight = null;
        landed = true;
      }
    } else {
      pos.x = THREE.MathUtils.clamp(pos.x + velocity.x * dt, -3.48, 3.48);
      pos.z = THREE.MathUtils.clamp(pos.z + velocity.y * dt, -0.18, 2.95);
    }
    const key = layers.find((k) => Math.hypot(pos.x - pads[k].x, pos.z - pads[k].z) <= radius);
    const h = key ? pads[key].height : 0;
    if (!flight && !landed) {
      if (airborne) {
        const lastY = pos.y;
        pos.y += vy * dt - 7 * dt * dt;
        vy -= 14 * dt;
        const floor = lastY >= h - 0.01 ? h : 0;
        if (pos.y <= floor && vy <= 0) {
          pos.y = floor;
          landed = true;
        }
      } else pos.y = THREE.MathUtils.damp(pos.y, h, 24, dt);
    }
    if (landed) {
      airborne = false;
      vy = 0;
      impact = 1;
      if (key && pos.y > 0) {
        mix = { ...mix, [key]: !mix[key] };
        discs[layers.indexOf(key)].hit();
        change(mix);
      }
    }
    shadow.position.set(pos.x, h + 0.014, pos.z);
    shadow.scale.setScalar(1 - Math.max(0, pos.y - h) * 0.23);
    impact *= Math.exp(-dt * 8);
    pose(pos.x - x, pos.z - z, airborne, dt, t, impact);
    discs.forEach((d, i) => d.update(dt, mix[layers[i]]));
  }
  function visible(on: boolean) {
    stage.visible = body.visible = on;
  }
  visible(false);
  return { stage, reset, jump, step, hit, visible };
}
