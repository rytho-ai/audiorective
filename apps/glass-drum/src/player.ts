// The sticks and the movement of the pedals. The glass drummer (drummer.ts) hangs hands on `sticks` and feet on `feet`.
import * as THREE from "three";
import type { Kit } from "./kit";
import {
  GRIP_FROM_BUTT,
  GRIP_TO_TIP,
  STICK_LENGTH,
  handKey,
  handKeys,
  hatAt,
  hatCurve,
  kickAt,
  restKey,
  smooth,
  stickAt,
  strokeHeight,
  type HandKey,
  type StickPose,
} from "./motion";
import type { Hit, PieceName } from "./pieces";
import { assignLimbs, type Hand, type Limb, type Played } from "./sticking";

export interface Stick {
  /** Origin at the grip point, +z along the stick to the tip. Use its world matrix to place a hand. */
  object: THREE.Group;
  /** World position of the grip point, 0.12 m from the butt. */
  grip: THREE.Vector3;
  /** World position of the tip. */
  tip: THREE.Vector3;
  quaternion: THREE.Quaternion;
}
export interface Foot {
  /** 0 the plate is up, 1 it is down. */
  pressed: number;
  heel: THREE.Vector3;
  toe: THREE.Vector3;
  /** Tilt of the plate in radians. */
  angle: number;
}
export interface Contact {
  limb: Limb;
  piece: PieceName;
  /** Where the limb's next or current stroke lands. */
  point: [number, number, number];
  /** The tip, or for the right foot the beater head, or for the left foot the plate's contact point. */
  tip: [number, number, number];
  /** Metres from contact. */
  distance: number;
  touching: boolean;
}

export interface Player {
  group: THREE.Group;
  sticks: Record<Hand, Stick>;
  feet: { R: Foot; L: Foot };
  /** The piece of music the player knows. */
  load(hits: readonly Hit[]): Played[];
  /** Places sticks and pedals for this instant of the loaded piece (null: no piece is running), plus whatever is being played by hand. */
  perform(songSeconds: number | null): void;
  /** A stroke by hand, sounding now: a short quick gesture. `hatFoot` tells where the left foot holds the hi-hat. */
  play(hit: { piece: PieceName; velocity: number; point?: THREE.Vector3 }): void;
  /** Advances the clock of hand playing; `perform` then draws. */
  update(dt: number): void;
  /** Where the lifted or pressed left foot holds the hi-hat when no piece is running, 0..1. */
  hatFoot: number;
  contacts(songSeconds: number): Contact[];
  /** The loaded piece's strokes of each hand, and its kicks, in order of time. */
  readonly keys: Readonly<Record<Hand, readonly HandKey[]>>;
  readonly kicks: readonly { at: number; velocity: number }[];
  /** The last stroke this hand played live, and how long ago it sounded (null after a few seconds). */
  stroke(hand: Hand): { piece: PieceName; velocity: number; age: number } | null;
}

export function createPlayer(kit: Kit): Player {
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0xd9b47c, roughness: 0.42, metalness: 0.05 });
  const makeStick = (): Stick => {
    const object = new THREE.Group();
    const profile = [
      [0, -GRIP_FROM_BUTT],
      [0.0068, -GRIP_FROM_BUTT + 0.004],
      [0.0072, 0.02],
      [0.0068, 0.14],
      [0.0042, GRIP_TO_TIP - 0.03],
      [0.0032, GRIP_TO_TIP - 0.012],
      [0.0052, GRIP_TO_TIP - 0.004],
      [0, GRIP_TO_TIP],
    ].map(([r, y]) => new THREE.Vector2(r!, y!));
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(profile, 16), wood);
    mesh.rotation.x = Math.PI / 2;
    mesh.castShadow = true;
    object.add(mesh);
    group.add(object);
    return { object, grip: new THREE.Vector3(), tip: new THREE.Vector3(), quaternion: object.quaternion };
  };
  const sticks: Record<Hand, Stick> = { R: makeStick(), L: makeStick() };
  const foot = (): Foot => ({ pressed: 0, heel: new THREE.Vector3(), toe: new THREE.Vector3(), angle: 0 });
  const feet = { R: foot(), L: foot() };
  const rest: Record<Hand, HandKey> = { R: restKey(kit, "R"), L: restKey(kit, "L") };

  let played: Played[] = [];
  let keys: Record<Hand, HandKey[]> = { R: [], L: [] };
  let kicks: { at: number; velocity: number }[] = [];
  let curve = hatCurve([]);
  let song: number | null = null;
  let now = 0;
  type Gesture = { key: HandKey; from: StickPose };
  const gestures: Record<Hand, Gesture | null> = { R: null, L: null };
  let lastHand: Hand = "L";
  let liveKick = { at: -10, velocity: 0 };
  let livePedal = -10,
    liveOpen = -9;
  /** How long a hand takes to reach the drum after the sound has started. */
  const REACH = 0.03;

  function handPose(hand: Hand): StickPose {
    const base = stickAt(song === null ? [] : keys[hand], rest[hand], song ?? now);
    const g = gestures[hand];
    if (!g) return base;
    const d = now - g.key.at;
    if (d > 0.6) return base;
    let tip: THREE.Vector3, dir: THREE.Vector3;
    if (d < 0) {
      const u = 1 + d / REACH;
      tip = g.from.tip.clone().lerp(g.key.tip, u);
      tip.addScaledVector(g.key.normal, Math.sin(Math.PI * u) * 0.05);
      dir = g.from.dir.clone().lerp(g.key.dir, u).normalize();
    } else {
      const h = strokeHeight(g.key.velocity) * 0.6 * Math.sin((Math.PI / 2) * Math.min(1, d / 0.1));
      tip = g.key.tip.clone().addScaledVector(g.key.normal, h * g.key.lift);
      dir = g.key.dir
        .clone()
        .setY(g.key.dir.y + h * g.key.pitch)
        .normalize();
      const u = smooth((d - 0.22) / 0.36);
      tip.lerp(base.tip, u);
      dir.lerp(base.dir, u).normalize();
    }
    return { tip, dir, grip: tip.clone().addScaledVector(dir, -GRIP_TO_TIP), piece: g.key.piece };
  }

  function draw() {
    for (const hand of ["R", "L"] as const) {
      const pose = handPose(hand),
        stick = sticks[hand];
      stick.object.position.copy(pose.grip);
      stick.object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pose.dir);
      stick.object.updateMatrixWorld(true);
      stick.grip.copy(pose.grip);
      stick.tip.copy(pose.tip);
    }
    let kick = song === null ? 0.45 : kickAt(kicks, song);
    if (now - liveKick.at < 0.2) kick = now < liveKick.at ? 1 - 0.55 * ((liveKick.at - now) / REACH) : kickAt([liveKick], now);
    kit.pedals.kick.set(kick);
    let open = Math.max(player.hatFoot, song === null ? 0 : hatAt(curve, song));
    // an open hat struck by hand: the foot lets go for as long as it takes to see it
    if (now - liveOpen < 0.45 && now >= liveOpen) open = Math.max(open, 0.8 * (1 - (now - liveOpen) / 0.45));
    if (now - livePedal < 0.25) open = now < livePedal ? (0.5 * (livePedal - now)) / REACH : 0;
    kit.setHatOpen(open);
    for (const [f, pedal] of [
      [feet.R, kit.pedals.kick],
      [feet.L, kit.pedals.hat],
    ] as const) {
      f.pressed = pedal.pressed;
      f.angle = pedal.angle(pedal.pressed);
      f.heel.copy(pedal.heel);
      f.toe.copy(pedal.toe);
    }
  }

  const triple = (v: THREE.Vector3): [number, number, number] => [v.x, v.y, v.z];
  const player: Player = {
    group,
    sticks,
    feet,
    hatFoot: 0,
    get keys() {
      return keys;
    },
    get kicks() {
      return kicks;
    },
    stroke(hand) {
      const g = gestures[hand];
      return g && now - g.key.at < 2.5 ? { piece: g.key.piece, velocity: g.key.velocity, age: now - g.key.at } : null;
    },
    load(hits) {
      played = assignLimbs(hits);
      keys = { R: handKeys(kit, "R", played), L: handKeys(kit, "L", played) };
      kicks = played.filter((h) => h.limb === "RF");
      curve = hatCurve(played);
      return played;
    },
    perform(t) {
      song = t;
      draw();
    },
    play(hit) {
      if (hit.piece === "kick") liveKick = { at: now + REACH, velocity: hit.velocity };
      else if (hit.piece === "pedal") livePedal = now + REACH;
      else if (hit.piece === "open") liveOpen = now;
      else {
        const x = (hit.point ?? kit.pieces[hit.piece].point).x;
        let hand: Hand = ["hat", "open", "ride", "bell", "sticks"].includes(hit.piece) ? "R" : x > 0 ? "L" : "R";
        const busy = (h: Hand) => gestures[h] !== null && now - gestures[h]!.key.at < 0.11;
        if (busy(hand) && !busy(hand === "R" ? "L" : "R")) hand = hand === "R" ? "L" : "R";
        else if (hit.piece === "snare" && gestures[lastHand] && now - gestures[lastHand]!.key.at < 0.25) hand = lastHand === "R" ? "L" : "R";
        // the rim click is a left hand's stroke: the right one cannot lay its stick across the snare from the far side
        if (hit.piece === "sidestick") hand = "L";
        lastHand = hand;
        const from = handPose(hand);
        gestures[hand] = { key: handKey(kit, hand, { at: now + REACH, piece: hit.piece, velocity: hit.velocity }, hit.point), from };
      }
      draw();
    },
    update(dt) {
      now += dt;
    },
    contacts(t) {
      const out: Contact[] = [];
      const push = (limb: Limb, piece: PieceName, point: THREE.Vector3, tip: THREE.Vector3, distance = point.distanceTo(tip)) =>
        out.push({ limb, piece, point: triple(point), tip: triple(tip), distance, touching: distance <= 0.005 });
      for (const hand of ["R", "L"] as const) {
        // the stroke nearest in time on this side
        let near: Played | undefined;
        for (const h of played) if (h.limb === hand && (!near || Math.abs(h.at - t) < Math.abs(near.at - t))) near = h;
        if (!near) continue;
        const stick = sticks[hand],
          point = kit.pieces[near.piece].point;
        if (near.piece === "sidestick") {
          // the shaft meets the hoop; the tip stays on the head
          const butt = stick.tip.clone().addScaledVector(stick.tip.clone().sub(stick.grip).normalize(), -STICK_LENGTH);
          const closest = new THREE.Line3(butt, stick.tip).closestPointToPoint(point, true, new THREE.Vector3());
          push(hand, near.piece, point, closest);
        } else push(hand, near.piece, point, stick.tip);
      }
      for (const limb of ["RF", "LF"] as const) {
        let near: Played | undefined;
        for (const h of played) if (h.limb === limb && (!near || Math.abs(h.at - t) < Math.abs(near.at - t))) near = h;
        if (!near) continue;
        if (limb === "RF") push(limb, "kick", kit.pieces.kick.point, kit.beater);
        else {
          const gap = kit.pedals.hat.toe.distanceTo(
            kit.pedals.hat.toe
              .clone()
              .setY(kit.pedals.hat.heel.y + Math.sin(kit.pedals.hat.angle(1)) * kit.pedals.hat.heel.distanceTo(kit.pedals.hat.toe)),
          );
          push(limb, "pedal", kit.pieces.pedal.point, kit.pieces.pedal.point.clone().add(new THREE.Vector3(0, gap, 0)));
        }
      }
      return out;
    },
  };
  draw();
  return player;
}
