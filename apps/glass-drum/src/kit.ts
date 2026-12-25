// The kit in three dimensions, in metres, for a player about 1.75 m tall who sits on the throne at the origin and faces +z.
// The player's right is -x. What moves is a function of the strikes and a time, so any instant of a song can be drawn on its own.
import * as THREE from "three";
import type { Hit, PieceName } from "./pieces";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));

export interface PiecePlace {
  /** Where the stick tip (or the beater, or for the side stick the shaft) meets the piece. */
  point: THREE.Vector3;
  /** Out of the struck surface. */
  normal: THREE.Vector3;
  radius: number;
  /** Centre of the head, cymbal or plate. */
  centre: THREE.Vector3;
}

export interface Pedal {
  heel: THREE.Vector3;
  /** Moves as the plate tilts. */
  toe: THREE.Vector3;
  /** Tilt of the foot plate above the floor in radians; `pressed` is 0 (up) to 1 (down). */
  angle(pressed: number): number;
  set(pressed: number): void;
  pressed: number;
}

export interface Kit {
  group: THREE.Group;
  pieces: Record<PieceName, PiecePlace>;
  /** Where the tip of the laid stick rests on the snare head for a side stick. */
  sidestickRest: THREE.Vector3;
  pedals: { kick: Pedal; hat: Pedal };
  /** Centre of the kick beater's head, as the pedal has it now. */
  beater: THREE.Vector3;
  /** A stroke played now: the skin gives, the cymbal swings. */
  strike(piece: PieceName, velocity: number, spot?: number, point?: THREE.Vector3): void;
  /** The strokes of the song on show, in song seconds. */
  score(hits: readonly Hit[]): void;
  /** Which instant of the song to draw; null draws no song. */
  at(songSeconds: number | null): void;
  /** Advances the live clock and draws. */
  update(dt: number): void;
  /** Hi-hat opening, 0 pressed shut to 1; moves the top cymbal and the left pedal. */
  setHatOpen(openness: number): void;
  /** Which piece a ray from the camera touches first, and where. */
  pick(raycaster: THREE.Raycaster): { piece: PieceName; spot: number; point: THREE.Vector3 } | null;
}

function noiseTexture(size: number, f: (x: number, y: number) => number, repeat = 1): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = clamp(f(x, y), 0, 255),
        i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function createKit(): Kit {
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // lathe grooves: rings at constant radius, which on a lathe's texture coordinates are rows
  const rows = Array.from({ length: 256 }, () => rnd());
  const grooves = noiseTexture(256, (x, y) => 120 + rows[y]! * 110 + Math.sin(x * 0.19 + rows[y]! * 9) * 9);
  const coat = noiseTexture(128, () => 205 + rnd() * 50, 3);

  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe5ee, metalness: 1, roughness: 0.16 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x99a2af, metalness: 1, roughness: 0.34 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.85 });
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x4a0f17, roughness: 0.3, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
  const headSkin = () => new THREE.MeshStandardMaterial({ color: 0xc9c1ae, roughness: 0.72, map: coat, side: THREE.DoubleSide });
  const darkHead = new THREE.MeshStandardMaterial({ color: 0x16141a, roughness: 0.42, metalness: 0.1 });
  const bronze = new THREE.MeshStandardMaterial({
    color: 0xbd9450,
    metalness: 1,
    roughness: 0.62,
    envMapIntensity: 1.05,
    roughnessMap: grooves,
    bumpMap: grooves,
    bumpScale: 0.6,
    side: THREE.DoubleSide,
  });
  const leather = new THREE.MeshStandardMaterial({ color: 0x17141a, roughness: 0.55 });

  const group = new THREE.Group();
  const pickable: THREE.Mesh[] = [];

  const add = <T extends THREE.Object3D>(object: T, parent: THREE.Object3D = group): T => {
    parent.add(object);
    return object;
  };
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, material: THREE.Material = chrome, parent: THREE.Object3D = group) => {
    const length = a.distanceTo(b);
    const mesh = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, length, 10), material), parent);
    mesh.position.lerpVectors(a, b, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
    return mesh;
  };
  const tripod = (top: THREE.Vector3, spread: number, turn = 0) => {
    const foot = V(top.x, 0, top.z),
      hub = V(top.x, Math.min(0.26, top.y * 0.45), top.z);
    rod(hub.clone().setY(0.02), V(top.x, Math.min(top.y, 0.52), top.z), 0.012);
    if (top.y > 0.52) {
      rod(V(top.x, 0.52, top.z), top, 0.008);
      rod(V(top.x, 0.5, top.z), V(top.x, 0.54, top.z), 0.018, steel);
    }
    for (let i = 0; i < 3; i++) {
      const a = turn + (i * Math.PI * 2) / 3,
        end = foot.clone().add(V(Math.cos(a) * spread, 0.012, Math.sin(a) * spread));
      rod(hub, end, 0.007);
      rod(end.clone().setY(0.0), end.clone().setY(0.024), 0.014, rubber);
      rod(V(top.x, 0.1, top.z), hub.clone().lerp(end, 0.55), 0.004, steel);
    }
  };

  // ---------- drums ----------
  interface Head {
    mesh: THREE.Mesh;
    base: Float32Array;
    radius: number;
    moving: boolean;
    give: number;
  }
  const heads: Partial<Record<PieceName, Head>> = {};
  const headGeometry = (radius: number) => {
    const rings = 12,
      segments = 56,
      position: number[] = [0, 0, 0],
      uv: number[] = [0.5, 0.5],
      index: number[] = [];
    for (let i = 1; i <= rings; i++)
      for (let j = 0; j < segments; j++) {
        const r = (radius * i) / rings,
          a = (j / segments) * Math.PI * 2;
        position.push(r * Math.cos(a), 0, r * Math.sin(a));
        uv.push(0.5 + (r * Math.cos(a)) / radius / 2, 0.5 + (r * Math.sin(a)) / radius / 2);
      }
    const at = (i: number, j: number) => (i === 0 ? 0 : 1 + (i - 1) * segments + (j % segments));
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < segments; j++) {
        index.push(at(i, j), at(i + 1, j + 1), at(i + 1, j));
        if (i > 0) index.push(at(i, j), at(i, j + 1), at(i + 1, j + 1));
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  /** A drum whose batter head lies at local y = 0, facing local +y. */
  const drum = (piece: PieceName, centre: THREE.Vector3, radius: number, depth: number, turn: THREE.Quaternion, lugs: number, kick = false) => {
    const body = add(new THREE.Group());
    body.position.copy(centre);
    body.quaternion.copy(turn);
    const shell = add(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 64, 1, true), lacquer), body);
    shell.position.y = -depth / 2;
    for (const y of [0.004, -depth - 0.004]) {
      const hoop = add(new THREE.Mesh(new THREE.TorusGeometry(radius + 0.004, kick ? 0.011 : 0.007, 10, 72), kick ? lacquer : chrome), body);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = y;
    }
    for (let i = 0; i < lugs; i++) {
      const a = (i / lugs) * Math.PI * 2 + 0.2,
        out = V(Math.cos(a), 0, Math.sin(a));
      for (const side of [0, 1]) {
        const y = side ? -depth * 0.74 : -depth * 0.26,
          edge = side ? -depth : 0;
        const lug = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.008, Math.min(0.05, depth * 0.22), 3, 8), chrome), body);
        lug.position
          .copy(out)
          .multiplyScalar(radius + 0.007)
          .setY(y);
        rod(
          out
            .clone()
            .multiplyScalar(radius + 0.011)
            .setY(y),
          out
            .clone()
            .multiplyScalar(radius + 0.011)
            .setY(edge),
          0.003,
          steel,
          body,
        );
        const claw = add(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.014), chrome), body);
        claw.position
          .copy(out)
          .multiplyScalar(radius + 0.012)
          .setY(edge);
      }
    }
    const batter = add(new THREE.Mesh(headGeometry(radius), headSkin()), body);
    batter.userData = { piece, radius };
    pickable.push(batter);
    heads[piece] = {
      mesh: batter,
      base: Float32Array.from(batter.geometry.attributes.position!.array),
      radius,
      moving: false,
      give: piece === "kick" ? 0.006 : piece === "snare" ? 0.005 : 0.008,
    };
    const bottom = add(new THREE.Mesh(new THREE.CircleGeometry(radius, 64), darkHead), body);
    bottom.rotation.x = Math.PI / 2;
    bottom.position.y = -depth;
    if (kick) {
      // the head the house sees: dark, with a port and two warm rings
      const ring = new THREE.MeshStandardMaterial({ color: 0xb78a45, metalness: 1, roughness: 0.35 });
      for (const [r, w] of [
        [radius * 0.82, 0.003],
        [radius * 0.77, 0.0015],
      ] as const) {
        const line = add(new THREE.Mesh(new THREE.TorusGeometry(r, w, 8, 96), ring), body);
        line.rotation.x = Math.PI / 2;
        line.position.y = -depth - 0.002;
      }
      const port = add(new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.006, 8, 40), chrome), body);
      port.rotation.x = Math.PI / 2;
      port.position.set(0.11, -depth - 0.003, 0.11);
      const hole = add(new THREE.Mesh(new THREE.CircleGeometry(0.06, 32), new THREE.MeshBasicMaterial({ color: 0x020204 })), body);
      hole.rotation.x = Math.PI / 2;
      hole.position.set(0.11, -depth - 0.002, 0.11);
    }
    return body;
  };
  const tilt = (x: number, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, z));

  const snareC = V(0.09, 0.645, 0.4),
    snareQ = tilt(-0.09),
    kickC = V(-0.14, 0.295, 0.66),
    kickQ = tilt(-Math.PI / 2),
    hiC = V(0.06, 0.845, 0.73),
    hiQ = tilt(-0.33),
    loC = V(-0.25, 0.835, 0.75),
    loQ = tilt(-0.33, -0.08),
    floorC = V(-0.5, 0.625, 0.3),
    floorQ = tilt(-0.03, -0.06);
  drum("snare", snareC, 0.178, 0.14, snareQ, 10);
  drum("kick", kickC, 0.279, 0.4, kickQ, 10, true);
  drum("tomHi", hiC, 0.127, 0.19, hiQ, 6);
  drum("tomLo", loC, 0.152, 0.21, loQ, 6);
  drum("floor", floorC, 0.203, 0.37, floorQ, 8);

  // snare stand with its basket
  tripod(V(snareC.x, 0.45, snareC.z + 0.015), 0.25, 0.5);
  for (let i = 0; i < 3; i++) {
    const a = 0.5 + (i * Math.PI * 2) / 3,
      under = V(Math.cos(a) * 0.14, -0.155, Math.sin(a) * 0.14)
        .applyQuaternion(snareQ)
        .add(snareC);
    rod(V(snareC.x, 0.45, snareC.z + 0.015), under, 0.006);
    rod(
      under,
      V(Math.cos(a) * 0.19, -0.11, Math.sin(a) * 0.19)
        .applyQuaternion(snareQ)
        .add(snareC),
      0.006,
      rubber,
    );
  }
  // tom mounts on the kick, floor tom legs, kick spurs
  const post = V(-0.11, 0.66, 0.85);
  rod(V(post.x, 0.56, post.z), post, 0.016);
  rod(post, V(0, -0.1, -0.12).applyQuaternion(hiQ).add(hiC).setZ(0.76), 0.01);
  rod(post, V(-0.02, -0.11, 0.0).applyQuaternion(loQ).add(loC), 0.01);
  for (const a of [0.5, 2.6, 4.6]) {
    const on = V(Math.cos(a) * 0.212, -0.18, Math.sin(a) * 0.212)
        .applyQuaternion(floorQ)
        .add(floorC),
      end = V(floorC.x + Math.cos(a) * 0.27, 0.012, floorC.z + Math.sin(a) * 0.27);
    rod(on, V(end.x, 0.3, end.z), 0.007);
    rod(V(end.x, 0.3, end.z), end, 0.007);
    rod(end.clone().setY(0), end.clone().setY(0.025), 0.015, rubber);
  }
  for (const side of [-1, 1]) {
    rod(V(kickC.x + side * 0.24, 0.2, 0.88), V(kickC.x + side * 0.4, 0.01, 0.95), 0.009);
    rod(V(kickC.x + side * 0.4, 0, 0.95), V(kickC.x + side * 0.4, 0.025, 0.95), 0.016, rubber);
  }

  // ---------- cymbals ----------
  interface Cymbal {
    swing: THREE.Group;
    mesh: THREE.Mesh;
    base: Float32Array;
    radius: number;
    swingBy: number;
    moving: boolean;
    turn: THREE.Quaternion;
    centre: THREE.Vector3;
  }
  const profile = (r: number, radius: number) => {
    const bell = radius * 0.23;
    const b = r < bell ? 1 - (r / bell) ** 2 : 0;
    return -0.13 * radius * (r / radius) ** 2 + 0.026 * radius * 4 * Math.pow(b, 0.8);
  };
  const cymbal = (piece: PieceName, centre: THREE.Vector3, radius: number, turn: THREE.Quaternion, swingBy: number, upside = false): Cymbal => {
    const holder = add(new THREE.Group());
    holder.position.copy(centre);
    holder.quaternion.copy(turn);
    const swing = add(new THREE.Group(), holder);
    const points = Array.from({ length: 41 }, (_, i) => {
      const r = 0.006 + ((radius - 0.006) * i) / 40;
      return new THREE.Vector2(r, (upside ? -1 : 1) * profile(r, radius));
    });
    const mesh = add(new THREE.Mesh(new THREE.LatheGeometry(points, 80), bronze), swing);
    mesh.userData = { piece, radius };
    pickable.push(mesh);
    return { swing, mesh, base: Float32Array.from(mesh.geometry.attributes.position!.array), radius, swingBy, moving: false, turn, centre };
  };
  const hatC = V(0.47, 0.905, 0.4),
    crashC = V(0.47, 1.17, 0.7),
    rideC = V(-0.54, 0.955, 0.66);
  const hatTop = cymbal("hat", hatC, 0.178, tilt(0), 0.025);
  cymbal("hat", hatC.clone().setY(hatC.y - 0.012), 0.178, tilt(0), 0, true);
  const crash = cymbal("crash", crashC, 0.21, tilt(-0.28, 0.2), 0.17);
  const ride = cymbal("ride", rideC, 0.255, tilt(-0.24, -0.16), 0.045);
  for (const c of [crash, ride]) {
    const cap = add(new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.028, 12), chrome));
    cap.position.copy(c.centre).add(V(0, 0.032, 0).applyQuaternion(c.turn));
    rod(c.centre.clone().add(V(0, -0.01, 0).applyQuaternion(c.turn)), c.centre.clone().add(V(0, 0.04, 0).applyQuaternion(c.turn)), 0.004, steel);
  }
  // boom stands: the pole stands outside the kit and the arm reaches in
  for (const [c, foot, turn] of [
    [crash, V(0.68, 0.98, 0.92), 0.3],
    [ride, V(-0.78, 0.8, 0.86), 2.4],
  ] as const) {
    tripod(foot, 0.24, turn);
    rod(foot, c.centre.clone().add(V(0, -0.012, 0).applyQuaternion(c.turn)), 0.007);
  }
  tripod(V(hatC.x, 0.72, hatC.z), 0.2, 1.7);
  rod(V(hatC.x, 0.7, hatC.z), V(hatC.x, hatC.y - 0.02, hatC.z), 0.009);
  const clutch = add(new THREE.Group());
  rod(V(hatC.x, hatC.y - 0.02, hatC.z), V(hatC.x, hatC.y + 0.085, hatC.z), 0.003, steel);
  const nut = add(new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 12), chrome), clutch);
  nut.position.set(hatC.x, hatC.y + 0.038, hatC.z);

  // ---------- throne ----------
  const seat = add(new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.155, 0.075, 48), leather));
  seat.position.set(0, 0.49, -0.07);
  const piping = add(new THREE.Mesh(new THREE.TorusGeometry(0.162, 0.006, 8, 64), steel));
  piping.rotation.x = Math.PI / 2;
  piping.position.set(0, 0.522, -0.07);
  tripod(V(0, 0.455, -0.07), 0.26, 2.0);

  // ---------- pedals ----------
  const beater = V();
  const pedal = (heel: THREE.Vector3, toward: THREE.Vector3, up: number, down: number, moved?: (pressed: number) => void): Pedal => {
    const length = Math.hypot(toward.x - heel.x, toward.z - heel.z);
    const way = V(toward.x - heel.x, 0, toward.z - heel.z).normalize();
    const plate = add(new THREE.Group());
    plate.position.copy(heel);
    const board = add(new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.012, length), steel), plate);
    board.position.set(0, -0.007, length / 2);
    for (let i = 1; i < 7; i++) {
      const grip = add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.004, 0.008), rubber), plate);
      grip.position.set(0, -0.001, (length * i) / 7.5);
    }
    const base = add(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, length + 0.08), rubber));
    base.position.set((heel.x + toward.x) / 2, 0.006, (heel.z + toward.z) / 2);
    base.rotation.y = Math.atan2(way.x, way.z);
    const p: Pedal = {
      heel,
      toe: V(),
      pressed: 0,
      angle: (pressed) => up + (down - up) * pressed,
      set(pressed) {
        p.pressed = pressed;
        const a = p.angle(pressed);
        plate.rotation.set(-a, Math.atan2(way.x, way.z), 0, "YXZ");
        p.toe
          .copy(heel)
          .addScaledVector(way, length * Math.cos(a))
          .setY(heel.y + length * Math.sin(a));
        moved?.(pressed);
      },
    };
    return p;
  };
  // the beater swings about an axle in front of the head and reaches it when the plate is down
  const axle = V(kickC.x, 0.108, kickC.z - 0.065),
    contact = V(kickC.x, 0.303, kickC.z - 0.03),
    reach = contact.clone().sub(axle),
    armLength = reach.length(),
    headAngle = Math.atan2(reach.z, reach.y);
  const arm = add(new THREE.Group());
  arm.position.copy(axle);
  rod(V(), V(0, armLength, 0), 0.006, chrome, arm);
  const felt = add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 24, 16), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.9 })), arm);
  felt.position.y = armLength;
  felt.scale.z = 0.95;
  const kickPedal = pedal(V(kickC.x - 0.025, 0.028, 0.35), V(kickC.x, 0, 0.565), 0.36, 0.07, (pressed) => {
    const a = -0.9 + (headAngle + 0.9) * pressed;
    arm.rotation.x = a;
    beater.set(0, Math.cos(a) * armLength, Math.sin(a) * armLength).add(axle);
  });
  for (const side of [-1, 1]) rod(V(kickC.x + side * 0.055, 0.01, axle.z), V(kickC.x + side * 0.055, 0.14, axle.z), 0.008);
  rod(V(kickC.x - 0.06, axle.y, axle.z), V(kickC.x + 0.06, axle.y, axle.z), 0.007, steel);
  const hatPedal = pedal(V(0.385, 0.028, 0.2), V(0.455, 0, 0.385), 0.31, 0.08);
  rod(V(0.455, 0.03, 0.385), V(hatC.x, 0.25, hatC.z), 0.005, steel);
  kickPedal.set(0.45);

  // ---------- where the sticks meet it ----------
  const onDrum = (c: THREE.Vector3, q: THREE.Quaternion, local: THREE.Vector3, radius: number): PiecePlace => ({
    point: local.clone().applyQuaternion(q).add(c),
    normal: V(0, 1, 0).applyQuaternion(q),
    radius,
    centre: c.clone(),
  });
  const onCymbal = (c: Cymbal, x: number, z: number, lift = 0): PiecePlace => {
    const r = Math.hypot(x, z);
    const point = V(x, profile(r, c.radius) + lift, z)
      .applyQuaternion(c.turn)
      .add(c.centre);
    const slope = (profile(r + 1e-4, c.radius) - profile(r - 1e-4, c.radius)) / 2e-4;
    const normal = V((-slope * x) / (r || 1), 1, (-slope * z) / (r || 1))
      .normalize()
      .applyQuaternion(c.turn);
    return { point, normal, radius: c.radius, centre: c.centre.clone() };
  };
  const OPEN_LIFT = 0.026;
  const pieces: Record<PieceName, PiecePlace> = {
    kick: { point: contact.clone(), normal: V(0, 0, -1), radius: 0.279, centre: kickC.clone() },
    snare: onDrum(snareC, snareQ, V(0.01, 0, -0.01), 0.178),
    // the hoop on the left hand's side, a little above the head
    sidestick: onDrum(snareC, snareQ, V(0.155, 0.014, -0.087), 0.178),
    tomHi: onDrum(hiC, hiQ, V(0, 0, -0.025), 0.127),
    tomLo: onDrum(loC, loQ, V(0, 0, -0.03), 0.152),
    floor: onDrum(floorC, floorQ, V(0.03, 0, 0.0), 0.203),
    hat: onCymbal(hatTop, -0.085, -0.06),
    open: onCymbal(hatTop, -0.085, -0.06, OPEN_LIFT),
    pedal: { point: V(0.44, 0.06, 0.34), normal: UP.clone(), radius: 0.06, centre: V(0.42, 0.04, 0.29) },
    crash: onCymbal(crash, -0.085, -0.165),
    ride: onCymbal(ride, 0.1, -0.11),
    bell: onCymbal(ride, 0.015, -0.028),
    sticks: { point: V(0.07, 1.02, 0.42), normal: UP.clone(), radius: 0.02, centre: V(0.07, 1.02, 0.42) },
  };
  const sidestickRest = onDrum(snareC, snareQ, V(-0.02, 0.008, -0.005), 0.178).point;

  // ---------- motion after a stroke ----------
  type Struck = Hit & { local?: THREE.Vector3 };
  let songHitsList: readonly Struck[] = [];
  let live: Struck[] = [];
  let now = 0;
  let songTime: number | null = null;
  const cymbalOf = (piece: PieceName) =>
    piece === "crash" ? crash : piece === "ride" || piece === "bell" ? ride : piece === "hat" || piece === "open" ? hatTop : null;
  const localStrike = (s: Struck, head: THREE.Mesh) => {
    const world = s.local ?? pieces[s.piece === "sidestick" ? "snare" : s.piece].point;
    head.parent!.updateWorldMatrix(true, false);
    return head.parent!.worldToLocal(world.clone());
  };
  function pose() {
    const recent: { s: Struck; age: number }[] = [];
    const collect = (list: readonly Struck[], t: number) => {
      for (const s of list) if (t >= s.at && t - s.at < 2.5) recent.push({ s, age: t - s.at });
    };
    if (songTime !== null) collect(songHitsList, songTime);
    collect(live, now);
    for (const [name, head] of Object.entries(heads) as [PieceName, Head][]) {
      const on = recent.filter(({ s, age }) => age < 0.3 && (s.piece === name || (name === "snare" && s.piece === "sidestick")));
      if (!on.length && !head.moving) continue;
      head.moving = on.length > 0;
      const strokes = on.map(({ s, age }) => ({
        age,
        where: localStrike(s, head.mesh),
        amount: head.give * s.velocity * (s.piece === "sidestick" ? 0.15 : 1),
      }));
      const p = head.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = head.base[i * 3]!,
          z = head.base[i * 3 + 2]!,
          rho2 = (x * x + z * z) / (head.radius * head.radius);
        let y = 0;
        for (const { age, where, amount } of strokes) {
          const near = Math.exp(-((x - where.x) ** 2 + (z - where.z) ** 2) / (0.35 * head.radius) ** 2);
          const ring = Math.exp(-age / 0.075) * Math.cos(age * 2 * Math.PI * 23);
          y -= amount * (1 - rho2) * (0.6 * ring + 1.1 * near * Math.exp(-age / 0.028));
        }
        p.setY(i, y);
      }
      p.needsUpdate = true;
      head.mesh.geometry.computeVertexNormals();
    }
    for (const c of [crash, ride, hatTop]) {
      const on = recent.filter(({ s }) => cymbalOf(s.piece) === c);
      if (!on.length && !c.moving) continue;
      c.moving = on.length > 0;
      let ax = 0,
        az = 0,
        shimmer = 0,
        phase = 0;
      for (const { s, age } of on) {
        const world = s.local ?? pieces[s.piece].point;
        const d = world.clone().sub(c.centre).applyQuaternion(c.turn.clone().invert());
        const length = Math.hypot(d.x, d.z) || 1;
        // the struck side goes down, and it swings back and forth from there
        const angle = c.swingBy * s.velocity * Math.exp(-age / 0.85) * Math.sin(age * 2 * Math.PI * 1.35);
        ax += (angle * d.z) / length;
        az -= (angle * d.x) / length;
        const amount = s.velocity * Math.exp(-age / (s.piece === "crash" ? 0.6 : 0.25)) * clamp(age / 0.02);
        shimmer += amount * (s.piece === "crash" ? 0.0045 : s.piece === "hat" ? 0.0006 : 0.0018);
        phase = age;
      }
      c.swing.rotation.set(ax, 0, az);
      const p = c.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = c.base[i * 3]!,
          y = c.base[i * 3 + 1]!,
          z = c.base[i * 3 + 2]!,
          rho = Math.hypot(x, z) / c.radius;
        p.setY(i, y + shimmer * rho * rho * Math.sin(3 * Math.atan2(z, x) + phase * 2 * Math.PI * 19));
      }
      p.needsUpdate = true;
      c.mesh.geometry.computeVertexNormals();
    }
  }

  const setHatOpen = (openness: number) => {
    const o = clamp(openness);
    hatTop.swing.position.y = OPEN_LIFT * o;
    clutch.position.y = OPEN_LIFT * o;
    hatPedal.set(1 - o);
  };
  setHatOpen(0);

  return {
    group,
    pieces,
    sidestickRest,
    pedals: { kick: kickPedal, hat: hatPedal },
    beater,
    strike(piece, velocity, spot, point) {
      live.push({ at: now, piece, velocity, spot, local: point?.clone() });
      pose();
    },
    score(hits) {
      songHitsList = hits;
    },
    at(t) {
      songTime = t;
      pose();
    },
    update(dt) {
      now += dt;
      if (live.length) live = live.filter((s) => now - s.at < 2.6);
      pose();
    },
    setHatOpen,
    pick(raycaster) {
      const found = raycaster.intersectObjects(pickable, false)[0];
      if (!found) {
        // the foot plates and the hoop are thin: take them by closeness to the ray
        for (const [piece, place, within] of [
          ["kick", pieces.kick.centre, 0.3],
          ["pedal", pieces.pedal.centre, 0.12],
        ] as const)
          if (raycaster.ray.distanceToPoint(place) < within) return { piece, spot: 0.1, point: place.clone() };
        return null;
      }
      let piece = found.object.userData.piece as PieceName;
      const radius = found.object.userData.radius as number;
      const local = found.object.worldToLocal(found.point.clone());
      let spot = clamp(Math.hypot(local.x, local.z) / radius);
      if (piece === "snare" && spot > 0.86 && local.x > 0) piece = "sidestick";
      if (piece === "ride" && spot < 0.23) piece = "bell";
      if (piece === "kick") spot = clamp(spot);
      return { piece, spot, point: found.point.clone() };
    },
  };
}
