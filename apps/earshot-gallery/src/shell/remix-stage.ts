/** A playable corner of the gallery. Keep the visitor as the listener's parent even during a jump. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { notes, initialMix, layers, type Layer, type Mix } from "../remix";
import { LAYOUT } from "./types";
import { glowTexture } from "./textures";

export const pads = {
  drums: { name: "Drums", color: "#ff9161", x: -2.48, z: 1.96, height: 0.26 },
  bass: { name: "Bass", color: "#a89afe", x: -0.92, z: 0.62, height: 0.44 },
  keys: { name: "Keys", color: "#68ebcb", x: 0.92, z: 0.62, height: 0.44 },
  voice: { name: "Vocals", color: "#ffcf66", x: 2.48, z: 1.96, height: 0.26 },
};
const radius = 0.79;
const characterScale = 0.82;
const enamel = (color: string) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.46, metalness: 0.12, emissive: color, emissiveIntensity: 0.22 });
const ink = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false });

function piece<M extends THREE.Material>(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: M, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function headphones() {
  const body = new THREE.Group();
  const shell = enamel("#fff4dc"),
    rubber = enamel("#39263b"),
    gold = enamel("#ff9348");
  const round = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 4, r);
  const head = new THREE.Group();
  body.add(head);
  head.scale.x = 0.94;
  const eyes: THREE.Mesh[] = [];
  piece(head, round(0.603, 0.47, 0.366, 0.18), shell);
  for (const s of [-1, 1]) {
    eyes.push(piece(head, new THREE.CapsuleGeometry(0.032, 0.029, 5, 12), ink("#302037"), s * 0.103, 0.018, 0.184));
    piece(head, new THREE.SphereGeometry(0.031, 14, 10), ink("#ff9285"), s * 0.161, -0.045, 0.178).scale.set(1.22, 0.59, 0.35);
    piece(head, new THREE.CylinderGeometry(0.114, 0.114, 0.081, 28), rubber, s * 0.308, 0).rotation.z = Math.PI / 2;
    piece(head, new THREE.CylinderGeometry(0.094, 0.094, 0.026, 28), gold, s * 0.359, 0).rotation.z = Math.PI / 2;
    piece(head, new THREE.CylinderGeometry(0.052, 0.052, 0.012, 24), shell, s * 0.374, 0).rotation.z = Math.PI / 2;
  }
  piece(head, new THREE.TorusGeometry(0.041, 0.011, 8, 18, Math.PI), ink("#502532"), 0, -0.015, 0.186).rotation.z = Math.PI;
  piece(head, new THREE.TorusGeometry(0.314, 0.018, 10, 40, Math.PI), rubber).scale.y = 0.92;
  piece(body, round(0.258, 0.345, 0.205, 0.1), gold, 0, 0.448);
  piece(body, round(0.19, 0.19, 0.053, 0.026), rubber, 0, 0.435, -0.102);
  piece(body, round(0.116, 0.025, 0.013, 0.006), ink("#a4ffe1"), 0, 0.445, -0.13);
  const limbs = [-1, 1].map((s) => {
    const leg = new THREE.Group(),
      arm = new THREE.Group();
    body.add(leg, arm);
    leg.position.set(s * 0.074, 0.32, 0);
    arm.position.set(s * 0.129, 0.547, 0);
    piece(leg, new THREE.CapsuleGeometry(0.036, 0.171, 4, 10), rubber, 0, -0.127);
    piece(leg, round(0.118, 0.11, 0.18, 0.054), shell, 0, -0.265, 0.028);
    piece(arm, new THREE.CapsuleGeometry(0.037, 0.145, 4, 10), gold, 0, -0.09);
    piece(arm, new THREE.SphereGeometry(0.053, 12, 8), shell, 0, -0.216);
    return { leg, arm, s };
  });
  let stride = 0,
    lift = 0;
  function pose(dx: number, dz: number, air: boolean, dt: number, t: number, impact: number, swim: boolean) {
    const speed = Math.hypot(dx, dz);
    lift = THREE.MathUtils.damp(lift, air ? 1 : 0, 18, dt);
    if (speed > 0.001) {
      const angle = Math.atan2(dx, dz) - body.rotation.y;
      body.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 15));
    }
    if (!air && speed < 0.001) body.rotation.y -= Math.atan2(Math.sin(body.rotation.y), Math.cos(body.rotation.y)) * (1 - Math.exp(-dt * 5));
    stride += speed * 5;
    const walk = Math.sin(stride) * Math.min(1, speed / Math.max(0.001, dt * 2));
    for (const { leg, arm, s } of limbs) {
      leg.rotation.x = s * (air ? 0.65 : walk * 0.68);
      arm.rotation.x = -s * walk * 0.68;
      arm.rotation.z = s * (0.24 + lift * 1.32);
    }
    if (swim) {
      for (const { leg, arm, s } of limbs) {
        const stroke = t * 6 + (s * Math.PI) / 2;
        leg.rotation.x = -0.85 + 0.28 * Math.cos(stroke);
        arm.rotation.z = s * (1.12 + 0.45 * Math.sin(stroke));
        arm.rotation.x = -0.56 + 0.85 * Math.cos(stroke);
      }
    }
    body.rotation.x = THREE.MathUtils.damp(body.rotation.x, swim ? 0.32 : 0, 15, dt);
    head.position.y = 0.84 + Math.sin(t * 3) * 0.009;
    head.rotation.x = -body.rotation.x - 0.39 - lift * 0.13 + impact * 0.15;
    head.rotation.z = 0.055 * Math.sin(t * 2) + 0.12 * lift;
    const blink = Math.min(1, Math.abs((t % 3.8) - 2) * 12);
    for (const eye of eyes) eye.scale.y = 0.14 + 0.86 * blink;
    body.scale.set(1 + impact * 0.09, 1 - impact * 0.15, 1).multiplyScalar(characterScale);
  }
  return { body, pose };
}

function record(key: Layer, stage: THREE.Group) {
  const { height, color, x, z } = pads[key];
  const disc = new THREE.Group();
  disc.position.set(x, 0, z);
  stage.add(disc);
  const vinyl = enamel("#26232d"),
    label = ink(color);
  const top = piece(disc, new THREE.CylinderGeometry(radius, radius + 0.02, height, 64), vinyl, 0, height / 2);
  const ring = (r: number, w: number, y: number, mat: THREE.Material) =>
    piece(disc, new THREE.RingGeometry(r - w, r, 64).rotateX(-Math.PI / 2), mat, 0, y);
  const brass = new THREE.MeshStandardMaterial({ color: "#dda268", metalness: 0.48, roughness: 0.32, emissive: "#8c552d", emissiveIntensity: 0.26 });
  for (const y of [0.04, height - 0.041]) piece(disc, new THREE.CylinderGeometry(radius + 0.022, radius + 0.022, 0.017, 64), brass, 0, y);
  const contact = new THREE.MeshBasicMaterial({ map: glowTexture(), color: "#180d10", transparent: true, depthWrite: false, opacity: 0.94 });
  piece(disc, new THREE.PlaneGeometry(2.94, 2.94).rotateX(-Math.PI / 2), contact, 0, 0.009);
  const groove = ink("#514652");
  const playRing = ring(0.406, 0.026, height + 0.01, label);
  let signal = 0;
  for (let i = 0; i < 5; i++) ring(0.37 + i * 0.065, 0.008, height + 0.004, groove);
  ring(0.77, 0.04, height + 0.005, label);
  ring(0.3, 0.024, height + 0.006, label);
  ring(0.25, 0.25, height + 0.004, label);
  ring(0.04, 0.04, height + 0.008, vinyl);
  piece(disc, new THREE.CylinderGeometry(radius + 0.01, radius + 0.02, 0.023, 64), label, 0, 0.085);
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
    update(dt: number, on: boolean, peak: number) {
      signal = THREE.MathUtils.damp(signal, on ? Math.min(1, Math.sqrt(peak * 2.8)) : 0, peak > signal ? 36 : 13, dt);
      playRing.visible = on;
      playRing.scale.setScalar(1 + signal * 0.68);
      age = Math.min(1, age + dt * 1.6);
      label.color.set(color).multiplyScalar(on ? 1 : 0.21);
      halo.opacity = on ? 0.41 + signal * 0.59 : 0.1;
      wave.scale.setScalar(1 + age * 0.92);
      ripple.opacity = 1 - age;
    },
  };
}

const bars = notes.map((_, i) => ({ x: (i - 2) * 0.68, z: 2.78, height: 0.077 }));
const pool = LAYOUT.fountain;
const deck = LAYOUT.turntable;
const stops = {
  pool: { x: pool.x, z: pool.z + 0.38, height: 0 },
  shore: { x: pool.x, z: pool.z + 1.54, height: 0 },
  radio: { x: deck.x - 0.32, z: deck.z + 0.12, height: deck.platterTop },
};
type Target = Layer | number | keyof typeof stops;
function point(key: Target) {
  if (typeof key === "number") return bars[key];
  return key === "pool" || key === "shore" || key === "radio" ? stops[key] : pads[key];
}
export function buildRemix(
  visitor: THREE.Group,
  change: (mix: Mix) => void,
  strike: (index: number) => void,
  onSwim: (swimming: boolean) => void,
  onRadio: () => void,
) {
  const stage = new THREE.Group();
  const { body, pose } = headphones();
  visitor.add(body);
  stage.add(new THREE.HemisphereLight("#fff5ed", "#b499e8", 1.4));
  const levels: Record<Layer, number> = { drums: 0, bass: 0, keys: 0, voice: 0 };
  const tape = new THREE.Group();
  stage.add(tape);
  tape.position.set(deck.x + 0.32, deck.platterTop + 0.28, deck.z - 0.08);
  tape.rotation.set(-0.32, -0.15, 0);
  const black = enamel("#261d26"),
    ivory = enamel("#fff0c5"),
    led = ink("#ffce76");
  piece(tape, new RoundedBoxGeometry(0.84, 0.54, 0.34, 4, 0.075), enamel("#f05432"));
  piece(tape, new RoundedBoxGeometry(0.76, 0.36, 0.045, 3, 0.045), black, 0, 0.044, 0.17);
  const reels = [-1, 1].map((side) => {
    const reel = piece(tape, new THREE.CircleGeometry(0.147, 32), ivory, side * 0.184, 0.045, 0.196);
    piece(reel, new THREE.CircleGeometry(0.033, 16), black, 0, 0, 0.003);
    for (let j = 0; j < 3; j++) {
      const angle = (j * 2 * Math.PI) / 3;
      piece(reel, new THREE.CircleGeometry(0.032, 12), black, 0.091 * Math.cos(angle), 0.091 * Math.sin(angle), 0.003);
    }
    return reel;
  });
  piece(tape, new THREE.CircleGeometry(0.036, 16), led, -0.298, -0.193, 0.172);
  for (let j = 0; j < 5; j++) piece(tape, new RoundedBoxGeometry(0.064, 0.048, 0.043, 2, 0.008), ivory, 0.012 + j * 0.073, -0.19, 0.17);
  function updateTape(t: number, recording: boolean, count: number) {
    led.color.set(recording ? "#ff2424" : count ? "#65ffb7" : "#ffcd72");
    if (recording || count) for (const reel of reels) reel.rotation.z = -t * 3;
    const cue = recording && !count ? 0.68 + 0.27 * Math.sin(t * 5) : 0;
    keys.forEach((k) => k.update(cue));
  }
  const discs = layers.map((key) => record(key, stage));
  const keyLights = notes.map(() => 0);
  const keys = bars.map(({ x, z }, i) => {
    const porcelain = enamel("#eed6ab");
    const base = piece(stage, new RoundedBoxGeometry(0.66, 0.05, 0.555, 3, 0.022), enamel("#502d23"), x, 0.025, z);
    base.receiveShadow = true;
    const key = piece(stage, new RoundedBoxGeometry(0.62, 0.072, 0.52, 3, 0.035), porcelain, x, 0.041, z);
    const lamp = ink("#815232");
    const glow = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      color: "#ffd385",
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    piece(stage, new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2), glow, x, 0.009, z);
    piece(key, new RoundedBoxGeometry(0.12 + i * 0.047, 0.008, 0.028, 2, 0.004), lamp, 0, 0.038, 0.161);
    for (const s of [-1, 1]) piece(key, new THREE.CylinderGeometry(0.017, 0.017, 0.014, 12), ink("#956838"), s * 0.244, 0.038, 0);
    return {
      key,
      update(cue: number) {
        const pulse = keyLights[i];
        glow.opacity = Math.max(pulse, cue);
        porcelain.emissiveIntensity = 0.15 + Math.max(pulse, cue) * 1.7;
        lamp.color.set(pulse > 0.06 ? "#fff9c9" : cue ? "#ff481f" : "#815232");
        key.position.y = 0.041 - pulse * 0.021;
      },
    };
  });
  const shadow = piece(
    stage,
    new THREE.CircleGeometry(0.2 * characterScale, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#100e17", transparent: true, opacity: 0.65, depthWrite: false }),
  );
  const ripples = Array.from({ length: 3 }, () =>
    piece(
      stage,
      new THREE.RingGeometry(0.96, 1, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#d1ffff", transparent: true, depthWrite: false }),
    ),
  );
  let swimming = false;
  let swimGoal: THREE.Vector2 | null = null;
  let wake = 0;
  function setSwimming(value: boolean) {
    if (swimming === value) return;
    swimming = value;
    swimGoal = null;
    wake = 0;
    onSwim(value);
  }
  function swimTo(x: number, z: number) {
    if (!swimming) {
      jump("pool");
      return;
    }
    swimGoal = new THREE.Vector2(x - pool.x, z - pool.z).clampLength(0, 0.78);
  }
  let mix = initialMix();
  const pos = visitor.position;
  let flight: { start: THREE.Vector3; key: Target; elapsed: number; duration: number } | null = null;
  let airborne = false,
    vy = 0,
    impact = 0;
  function reset() {
    setSwimming(false);
    pos.set(0, 0, 2.07);
    visitor.rotation.y = 0;
    body.rotation.y = 0;
    flight = null;
    airborne = false;
    vy = impact = 0;
    mix = initialMix();
    change(mix);
  }
  function jump(key?: Target) {
    if (airborne) return;
    if (swimming) {
      key ??= "shore";
      setSwimming(false);
    }
    airborne = true;
    if (key !== undefined) {
      const dest = point(key);
      flight = { start: pos.clone(), key, elapsed: 0, duration: 0.6 + Math.hypot(pos.x - dest.x, pos.z - dest.z) * 0.068 };
    } else vy = 5.65;
  }
  function hit(ray: THREE.Raycaster) {
    if (ray.intersectObject(tape, true).length) return "radio" as const;
    const index = discs.findIndex((d) => ray.intersectObject(d.top, false).length > 0);
    if (index >= 0) return layers[index];
    const bar = keys.findIndex((k) => ray.intersectObject(k.key, false).length > 0);
    return bar < 0 ? null : bar;
  }
  function step(dt: number, t: number, velocity: THREE.Vector2) {
    const x = pos.x,
      z = pos.z;
    let landed = false;
    let target: Target | undefined;
    if (flight) {
      const { key, start, duration } = flight;
      const dest = point(key);
      const u = Math.min(1, (flight.elapsed += dt) / duration);
      pos.set(
        THREE.MathUtils.lerp(start.x, dest.x, u),
        THREE.MathUtils.lerp(start.y, dest.height, u) + 4.8 * u * (1 - u),
        THREE.MathUtils.lerp(start.z, dest.z, u),
      );
      if (u === 1) {
        target = key;
        flight = null;
        landed = true;
      }
    } else if (swimming) {
      if (velocity.length() > 0.12) swimGoal = null;
      if (swimGoal) {
        const dx = pool.x + swimGoal.x - pos.x,
          dz = pool.z + swimGoal.y - pos.z;
        const f = Math.min(1, (dt * 1.3) / Math.max(0.001, Math.hypot(dx, dz)));
        pos.x += dx * f;
        pos.z += dz * f;
      } else {
        pos.x += velocity.x * dt * 0.38;
        pos.z += velocity.y * dt * 0.38;
      }
      const d = Math.hypot(pos.x - pool.x, pos.z - pool.z);
      if (d > 0.78) {
        pos.x = pool.x + ((pos.x - pool.x) * 0.78) / d;
        pos.z = pool.z + ((pos.z - pool.z) * 0.78) / d;
      }
    } else {
      pos.x = THREE.MathUtils.clamp(pos.x + velocity.x * dt, -3.48, 3.48);
      pos.z = THREE.MathUtils.clamp(pos.z + velocity.y * dt, -2.55, 2.95);
      const d = Math.hypot(pos.x - pool.x, pos.z - pool.z);
      if (!airborne && d < 1.38) {
        pos.x = pool.x + ((pos.x - pool.x) * 1.38) / d;
        pos.z = pool.z + ((pos.z - pool.z) * 1.38) / d;
      }
    }
    const key = layers.find((k) => Math.hypot(pos.x - pads[k].x, pos.z - pads[k].z) <= radius);
    const bar = bars.findIndex((b) => Math.abs(pos.x - b.x) <= 0.31 && Math.abs(pos.z - b.z) <= 0.26);
    const onDeck = Math.hypot(pos.x - deck.x, pos.z - deck.z) < deck.radius;
    const h = key ? pads[key].height : bar >= 0 ? bars[bar].height : onDeck ? deck.platterTop : 0;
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
      if (target === "pool" || Math.hypot(pos.x - pool.x, pos.z - pool.z) < 1.12) setSwimming(true);
      else if (target === "radio" || (onDeck && pos.y > 0)) onRadio();
      else if (key && pos.y > 0) {
        mix = { ...mix, [key]: !mix[key] };
        discs[layers.indexOf(key)].hit();
        change(mix);
      } else if (bar >= 0 && pos.y > 0) strike(bar);
    }
    if (swimming) pos.y = 0.03 + 0.028 * Math.sin(t * 4.5);
    shadow.visible = !swimming;
    wake += dt;
    ripples.forEach((ring, i) => {
      ring.visible = swimming;
      if (!swimming) return;
      const phase = ((wake + i * 0.4) % 1.2) / 1.2;
      const limit = 1.04 - Math.hypot(pos.x - pool.x, pos.z - pool.z);
      ring.scale.setScalar(Math.min(0.58, Math.max(0.24, limit)) * (0.38 + phase * 0.62));
      ring.position.set(pos.x, 0.445, pos.z);
      ring.material.opacity = (1 - phase) * 0.82;
    });
    shadow.position.set(pos.x, h + 0.014, pos.z);
    shadow.scale.setScalar(1 - Math.max(0, pos.y - h) * 0.23);
    impact *= Math.exp(-dt * 8);
    pose(pos.x - x, pos.z - z, airborne, dt, t, impact, swimming);
    discs.forEach((d, i) => d.update(dt, mix[layers[i]], levels[layers[i]]));
  }
  function visible(on: boolean) {
    stage.visible = body.visible = on;
  }
  visible(false);
  return { updateTape, swimTo, keyLights, levels, stage, reset, jump, step, hit, visible };
}
