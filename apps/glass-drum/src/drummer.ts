// The glass drummer. The sticks and pedals of player.ts are the source of truth: the hands are hung on the sticks and the feet
// stand on the plates. Everything else (the back, the head, the eyes) is read from the score as smooth curves, so that any instant
// of a piece can be drawn on its own. Without a piece the same curves are eased toward what is being played by hand.
import * as THREE from "three";
import type { Human, Side } from "../../glass-kit/src/human";
import type { Kit } from "./kit";
import type { HandKey } from "./motion";
import type { PieceName } from "./pieces";
import type { Foot, Player } from "./player";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x: number) => {
  const u = clamp(x);
  return u * u * (3 - 2 * u);
};
/** A smooth hill from -1 to 1, 1 at 0. */
const bump = (x: number) => (Math.abs(x) >= 1 ? 0 : Math.cos((x * Math.PI) / 2) ** 2);

/** Where the hip joints sit: the underside of a seated pelvis rests on the throne (top at y 0.53). */
export const HIP = V(0, 0.625, -0.12);
/** How the back answers each piece: turn to the drummer's left, lean forward, tip to the right (radians). */
const REACH: Record<PieceName, [number, number, number]> = {
  kick: [0, 0, 0],
  pedal: [0, 0, 0],
  snare: [0, 0, 0],
  sidestick: [0.03, 0, 0],
  hat: [0.1, 0, 0],
  open: [0.1, 0, 0],
  tomHi: [0.05, 0.1, 0],
  tomLo: [-0.13, 0.1, 0.02],
  floor: [-0.3, 0.07, 0.07],
  crash: [0.24, 0.05, -0.03],
  ride: [-0.24, 0.07, 0.04],
  bell: [-0.2, 0.08, 0.04],
  sticks: [0, -0.02, 0],
};
const ACCENTS = new Set<PieceName>(["crash", "ride", "bell", "floor", "tomHi", "tomLo", "open"]);
const AUDIENCE = V(0.9, 1.25, 3);
/** Where the eyes rest: over the snare, out along the kit. */
const HOME = V(0.04, 0.72, 0.6);

/** A value that steps at known times, read through a window `w` seconds wide on each side: smooth, and the same in any order. */
interface Track {
  at: number[];
  to: number[][];
  start: number[];
}
function read(track: Track, t: number, w: number): number[] {
  const { at, to, start } = track;
  let lo = 0,
    hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid]! <= t - w) lo = mid + 1;
    else hi = mid;
  }
  const out = [...(lo ? to[lo - 1]! : start)];
  for (let i = lo; i < at.length && at[i]! < t + w; i++) {
    const x = t - at[i]!,
      k = (x + w) / (2 * w) + Math.sin((Math.PI * x) / w) / (2 * Math.PI),
      from = i ? to[i - 1]! : start;
    for (let c = 0; c < out.length; c++) out[c]! += (to[i]![c]! - from[c]!) * k;
  }
  return out;
}

/** The back follows one hand: it leaves for the next piece as soon as the last stroke has landed. */
function handTrack(keys: readonly HandKey[]): Track {
  const track: Track = { at: [], to: [], start: [...REACH[keys[0]?.piece ?? "snare"]] };
  keys.forEach((key, i) => {
    if (!i) return;
    track.at.push(keys[i - 1]!.at + Math.min(0.05, (key.at - keys[i - 1]!.at) / 2));
    track.to.push([...REACH[key.piece]]);
  });
  const last = keys[keys.length - 1];
  // (a hand that ends on the floor tom stays there, and the back with it)
  if (last && last.piece !== "floor") {
    track.at.push(last.at + 0.9);
    track.to.push([...REACH.snare]);
  }
  return track;
}

/** Where the eyes go: the piece about to be struck, otherwise the kit, and now and then the room. */
function gazeTrack(kit: Kit, hands: readonly HandKey[], end: number): Track {
  const accents = hands.filter((k) => ACCENTS.has(k.piece) && !k.hold).sort((a, b) => a.at - b.at);
  const home: number[] = HOME.toArray(),
    track: Track = { at: [], to: [], start: home };
  const wanted = (t: number): number[] => {
    const next = accents.find((k) => k.at > t - 0.14);
    if (next && next.at - t < 0.45) return (next.piece === "open" ? kit.pieces.hat : kit.pieces[next.piece]).point.toArray();
    // a glance out every few bars
    if ((((t + 3.2) % 7.4) + 7.4) % 7.4 < 1.3) return AUDIENCE.toArray();
    const side = Math.floor(t / 2.3) % 3;
    return side === 1 ? [0.3, 0.86, 0.5] : home;
  };
  let was = home;
  for (let t = -1; t < end + 2; t += 1 / 30) {
    const is = wanted(t);
    if (is.join() !== was.join()) {
      track.at.push(t);
      track.to.push(is);
      was = is;
    }
  }
  return track;
}

/** The stick crosses the hand at this angle to the fingers: from the heel on the little-finger side to the thumb and index. */
const ACROSS = 0.62;
/** Where the grip point of the stick (the fulcrum) sits in the hand: along the fingers, out of the palm, toward the thumb. */
const FULCRUM = [0.138, 0.027, 0.029] as const;

/** How the hand lies on a stick that points along `u` (grip to tip): palm down and a little inward, the stick under it. */
function handTurn(human: Human, side: Side, u: THREE.Vector3): THREE.Quaternion {
  const sign = side === "R" ? -1 : 1;
  // the wrist follows a falling stick all the way and a raised one only in part: the rest the fingers give
  const elevation = Math.asin(clamp(u.y, -1, 1)),
    over = elevation + 0.08,
    rise = clamp(elevation - (over + Math.sqrt(over * over + 0.01)) * 0.2, -0.5, 0.6);
  const flat = V(u.x, 0, u.z).normalize();
  const palm = V(-sign * 0.3, -1, 0);
  palm.addScaledVector(flat, -palm.dot(flat)).normalize();
  const fingers = flat.applyAxisAngle(V(0, 1, 0), sign * ACROSS);
  fingers.multiplyScalar(Math.cos(rise)).setY(Math.sin(rise));
  palm.addScaledVector(fingers, -palm.dot(fingers)).normalize();
  return human.handFrame(side, fingers, palm);
}

/**
 * Where the elbow points. The arm can swivel about the line from shoulder to wrist: every place on that circle is scored (the wrist
 * straight, the elbow hanging close by the side, nothing through the chest) and the good ones are averaged, so it never flips.
 */
function elbowPole(
  h: Human,
  side: Side,
  shoulder: THREE.Vector3,
  wrist: THREE.Vector3,
  along: THREE.Vector3,
  shrug: number,
  chest: THREE.Line3,
): THREE.Vector3 {
  const sign = side === "R" ? -1 : 1;
  const a = h.rest[`upperarm01.${side}`]!.distanceTo(h.rest[`lowerarm01.${side}`]!),
    b = h.rest[`lowerarm01.${side}`]!.distanceTo(h.rest[`wrist.${side}`]!);
  const d = wrist.clone().sub(shoulder),
    r = clamp(d.length(), Math.abs(a - b) * 1.02, (a + b) * 0.998);
  d.normalize();
  const x = (a * a - b * b + r * r) / (2 * r),
    radius = Math.sqrt(Math.max(0, a * a - x * x));
  const e1 = V(sign * 0.3, -1, -0.2);
  e1.addScaledVector(d, -e1.dot(d)).normalize();
  const e2 = d.clone().cross(e1);
  const hang = shoulder.clone().add(V(sign * (0.1 + 0.1 * shrug), -a * 0.95, 0.02));
  const out = V(),
    p = V(),
    q = V(),
    near = V(),
    found: [number, THREE.Vector3][] = [];
  let least = Infinity;
  for (let i = 0; i < 48; i++) {
    const t = (i / 48) * Math.PI * 2,
      way = e1.clone().multiplyScalar(Math.cos(t)).addScaledVector(e2, Math.sin(t));
    const elbow = shoulder.clone().addScaledVector(d, x).addScaledVector(way, radius);
    const bend = p.copy(wrist).sub(elbow).angleTo(along);
    let c = (bend / 0.55) ** 2 + (elbow.distanceTo(hang) / 0.1) ** 2 + (Math.max(0, elbow.y - shoulder.y + 0.12) / 0.06) ** 2;
    for (const [from, to, u] of [
      [shoulder, elbow, 0.75],
      [shoulder, elbow, 1],
      [elbow, wrist, 0.25],
      [elbow, wrist, 0.5],
      [elbow, wrist, 0.75],
      [elbow, wrist, 1],
    ] as const) {
      q.lerpVectors(from, to, u);
      chest.closestPointToPoint(q, true, near);
      c += (Math.max(0, 0.175 - q.distanceTo(near)) / 0.02) ** 2;
    }
    found.push([c, way]);
    least = Math.min(least, c);
  }
  for (const [c, way] of found) out.addScaledVector(way, Math.exp((least - c) / 1.2));
  return out.normalize().add(shoulder).addScaledVector(d, x);
}

type Curl = { mcp: number; pip: number; dip: number; side?: number };
interface Grip {
  /** The grip point of the stick and, from the wrist of the resting body, how the fingers lie around it. */
  grip: THREE.Vector3;
  thumb: Thumb;
  index: Curl;
  middle: Curl;
  ring: Curl;
  pinky: Curl;
}
interface Thumb {
  yaw: number;
  roll: number;
  pip: number;
}
function thumbAs(human: Human, side: Side, { yaw, roll, pip }: Thumb) {
  human.finger(side, "thumb", { mcp: 0, pip, dip: pip * 0.6 }).turn(`finger1-1.${side}`, 0, yaw, roll);
}

/** Fingers around a stick, worked out once in the resting body by trying bends and keeping the closest fit. */
function gripOf(human: Human, side: Side): Grip {
  human.reset();
  const wrist = human.at(`wrist.${side}`);
  const fingers = human.at(`finger3-1.${side}`).sub(wrist).normalize();
  const palm = human
    .at(`finger2-1.${side}`)
    .sub(human.at(`finger5-1.${side}`))
    .cross(fingers)
    .multiplyScalar(side === "R" ? 1 : -1);
  palm.addScaledVector(fingers, -palm.dot(fingers)).normalize();
  const thumbward = side === "R" ? fingers.clone().cross(palm) : palm.clone().cross(fingers);
  const grip = wrist.clone().addScaledVector(fingers, FULCRUM[0]).addScaledVector(palm, FULCRUM[1]).addScaledVector(thumbward, FULCRUM[2]);
  const along = fingers.clone().multiplyScalar(Math.cos(ACROSS)).addScaledVector(thumbward, Math.sin(ACROSS));
  const beside = fingers.clone().multiplyScalar(-Math.sin(ACROSS)).addScaledVector(thumbward, Math.cos(ACROSS));
  const axis = new THREE.Line3(grip.clone().addScaledVector(along, -0.12), grip.clone().addScaledVector(along, 0.05));
  const off = (p: THREE.Vector3) => p.distanceTo(axis.closestPointToPoint(p, true, V()));

  const wrap = (name: "index" | "middle" | "ring" | "pinky", n: number): Curl => {
    let found: Curl = { mcp: 0, pip: 0, dip: 0 },
      least = Infinity;
    for (let mcp = 0.1; mcp <= 1.55; mcp += 0.05)
      for (let pip = 0.2; pip <= 1.85; pip += 0.05) {
        const curl = { mcp, pip, dip: pip * 0.62 };
        human.finger(side, name, curl);
        const pad = human.pad(side, name),
          far = human.at(`finger${n}-3.${side}`),
          near = human.at(`finger${n}-2.${side}`);
        // the pad rests on the wood, no part of the finger is inside it, and the finger lies close around it
        let c = (off(pad) - 0.014) ** 2;
        for (const [a, b] of [
          [human.at(`finger${n}-1.${side}`), near],
          [near, far],
          [far, pad],
        ] as const)
          for (const u of [0.25, 0.5, 0.75, 1]) c += Math.max(0, 0.015 - off(a.clone().lerp(b, u))) ** 2 * 8;
        c += (off(far) - 0.018) ** 2 * 0.3 + 2e-6 * (mcp * mcp + pip * pip);
        if (c < least) [found, least] = [curl, c];
      }
    human.finger(side, name, found);
    return found;
  };
  const index = wrap("index", 2),
    middle = wrap("middle", 3),
    ring = wrap("ring", 4),
    pinky = wrap("pinky", 5);
  // the thumb lies along the stick from the other side: more than a bend, so its root is turned as well
  const press = grip.clone().addScaledVector(beside, 0.015).addScaledVector(palm, -0.004);
  const thumb = { yaw: 0, roll: 0, pip: 0 };
  let least = Infinity;
  for (let yaw = -1; yaw <= 1.01; yaw += 0.1)
    for (let roll = -1; roll <= 1.01; roll += 0.1)
      for (let pip = 0; pip <= 1.01; pip += 0.2) {
        thumbAs(human, side, { yaw, roll, pip });
        let c = human.pad(side, "thumb").distanceTo(press) ** 2 + 1e-5 * (yaw * yaw + roll * roll);
        for (const bone of [`finger1-2.${side}`, `finger1-3.${side}`]) c += Math.max(0, 0.016 - off(human.at(bone))) ** 2 * 4;
        if (c < least) ((least = c), Object.assign(thumb, { yaw, roll, pip }));
      }
  return { grip: grip.sub(wrist), thumb, index, middle, ring, pinky };
}

export interface Short {
  R: number;
  L: number;
  RF: number;
  LF: number;
}

export interface Drummer {
  human: Human;
  /** The strokes of the piece on show; call after `player.load`. */
  score(bpm: number, end: number): void;
  /**
   * Poses the person around the sticks and pedals as `player` has them. `songSeconds` null: no piece is running.
   * `idle` is time passed while a piece is held still, so the person goes on breathing.
   */
  perform(songSeconds: number | null, dt: number, idle?: number): Short;
}

export function createDrummer(human: Human, kit: Kit, player: Player): Drummer {
  const grips = { R: gripOf(human, "R"), L: gripOf(human, "L") };
  let tracks: { R: Track; L: Track; gaze: Track } | null = null;
  let beat = 60 / 92;
  let clock = 0;
  /** The eased values of playing by hand: turn, lean, roll, gaze. */
  const eased = [0, 0, 0, ...HOME.toArray()];

  const near = (keys: readonly HandKey[], t: number, after: number, before: number, f: (key: HandKey) => number) => {
    let out = 0;
    let lo = 0,
      hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid]!.at < t - after) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < keys.length && keys[i]!.at < t + before; i++) out = Math.max(out, f(keys[i]!));
    return out;
  };

  function perform(song: number | null, dt: number, idle = 0): Short {
    clock += dt;
    const life = song === null ? clock : song + idle;
    const h = human.reset();

    // ---------- what the body wants ----------
    let want: number[];
    if (song !== null && tracks) {
      const r = read(tracks.R, song + 0.08, 0.3),
        l = read(tracks.L, song + 0.08, 0.3);
      want = [r[0]! * 0.75 + l[0]! * 0.75, r[1]! * 0.7 + l[1]! * 0.7, r[2]! * 0.7 + l[2]! * 0.7, ...read(tracks.gaze, song + 0.05, 0.16)];
    } else {
      const r = player.stroke("R"),
        l = player.stroke("L"),
        newest = r && (!l || r.age < l.age) ? r : l;
      const a = REACH[r?.piece ?? "snare"],
        b = REACH[l?.piece ?? "snare"];
      const gaze = newest && newest.age < 0.9 ? kit.pieces[newest.piece].point : (clock + 3) % 7 < 2.2 ? AUDIENCE : HOME;
      want = [0, 1, 2].map((i) => (a[i]! + b[i]!) * 0.7).concat(gaze.toArray());
    }
    const k = song === null ? 1 - Math.exp(-dt * 7) : 1;
    for (let i = 0; i < eased.length; i++) eased[i] = eased[i]! + (want[i]! - eased[i]!) * k;
    const yaw = clamp(eased[0]!, -0.4, 0.34),
      lean = eased[1]!,
      roll = eased[2]!;
    const gaze = V(eased[3], eased[4], eased[5]);

    // ---------- accents ----------
    const shrug = { R: 0, L: 0 };
    let nod = 0,
      smile = 0.14,
      stomp = 0;
    const big = (key: HandKey, t: number) => clamp((key.velocity - 0.45) / 0.35) * bump((t - key.at + 0.13) / 0.3);
    if (song !== null && tracks) {
      for (const s of ["R", "L"] as const) {
        const keys = player.keys[s];
        shrug[s] = near(keys, song, 0.5, 0.5, (key) => big(key, song));
        nod = Math.max(
          nod,
          near(keys, song, 0.3, 0.3, (key) =>
            key.piece === "snare" || key.piece === "sidestick" ? clamp(key.velocity * 1.4 - 0.3) * bump((song - key.at - 0.03) / 0.19) : 0,
          ),
        );
        smile = Math.max(
          smile,
          near(keys, song, 1.4, 0.4, (key) => (key.piece === "crash" ? 0.14 + 0.4 * bump((song - key.at - 0.3) / 1) : 0)),
        );
      }
      for (const kick of player.kicks) stomp = Math.max(stomp, clamp((kick.velocity - 0.65) / 0.2) * bump((song - kick.at + 0.14) / 0.13));
    } else {
      for (const s of ["R", "L"] as const) {
        const g = player.stroke(s);
        if (!g) continue;
        shrug[s] = clamp((g.velocity - 0.45) / 0.4) * bump((g.age - 0.08) / 0.3);
        if (g.piece === "snare") nod = Math.max(nod, bump((g.age - 0.09) / 0.19));
        if (g.piece === "crash") smile = Math.max(smile, 0.14 + 0.4 * bump((g.age - 0.4) / 0.9));
      }
    }
    const breath = 0.5 + 0.5 * Math.sin((life * 2 * Math.PI) / 4.2);
    // the back keeps time: a small rock on each beat
    const groove = song === null ? Math.sin(life * 1.3) * 0.25 : Math.cos((song / beat) * 2 * Math.PI);

    // ---------- pelvis and back ----------
    const offset = HIP.clone().sub(V(0, h.rest.root!.y, h.rest[`upperleg01.R`]!.z));
    offset.x = -yaw * 0.02 + roll * -0.04;
    h.hips(offset, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, yaw * 0.12, roll * 0.2, "YXZ")));
    h.turn("spine05", 0.03).turn("spine04", 0.05).turn("spine03", 0.07).turn("spine02", 0.07).turn("spine01", 0.03);
    h.spine(lean * 0.9 + groove * 0.012 + nod * 0.015 - breath * 0.012, yaw * 0.88, roll * 0.8 + Math.sin(life * 0.9) * 0.008);
    h.breath(breath);
    for (const s of ["R", "L"] as const) {
      const sign = s === "R" ? -1 : 1;
      h.turn(`clavicle.${s}`, 0, 0, sign * (shrug[s] * 0.16 + breath * 0.015 - 0.02));
    }

    // ---------- head and eyes ----------
    const from = h.at("head").add(V(0, 0.05, 0.06));
    const to = gaze.clone().sub(from);
    const headYaw = clamp((Math.atan2(to.x, to.z) - yaw) * 0.55, -0.6, 0.6),
      down = Math.atan2(-to.y, Math.hypot(to.x, to.z));
    h.head(clamp(down * 0.55 - 0.22, -0.25, 0.32) + nod * 0.11 - groove * 0.012, headYaw, roll * -0.3 + Math.sin(life * 0.53) * 0.02);

    // ---------- legs ----------
    const short: Short = { R: 0, L: 0, RF: 0, LF: 0 };
    const leg = (side: Side, foot: Foot, lift: number, knee: THREE.Vector3) => {
      const way = foot.toe.clone().sub(foot.heel).setY(0).normalize(),
        a = foot.angle;
      const along = V(way.x * Math.cos(a), Math.sin(a), way.z * Math.cos(a)),
        up = V(-way.x * Math.sin(a), Math.cos(a), -way.z * Math.sin(a));
      // the ball of the foot stays on the plate; a lifted heel turns about it
      const ball = foot.heel.clone().addScaledVector(along, 0.17).addScaledVector(up, 0.03);
      const ankle = ball
        .clone()
        .addScaledVector(along, -0.135 * Math.cos(lift) + 0.05 * Math.sin(lift))
        .addScaledVector(up, 0.135 * Math.sin(lift) + 0.05 * Math.cos(lift));
      const hip = h.at(`upperleg01.${side}`);
      const gap = h.leg(side, ankle, hip.add(knee), along, lift);
      return gap;
    };
    const tap = song === null ? 0 : bump(((((song / beat) % 1) + 1) % 1) * 4 - 2);
    short.RF = leg("R", player.feet.R, 0.02 + stomp * 0.24, V(-0.2, 0.5, 1));
    short.LF = leg("L", player.feet.L, 0.03 + tap * 0.1, V(0.4, 0.5, 1));

    // ---------- arms and hands ----------
    const chest = new THREE.Line3(h.at("spine04"), h.at("spine01"));
    for (const side of ["R", "L"] as const) {
      const stick = player.sticks[side];
      const m = stick.object.matrixWorld,
        u = V().setFromMatrixColumn(m, 2).normalize(),
        at = V().setFromMatrixPosition(m);
      const elevation = Math.asin(clamp(u.y, -1, 1)),
        grip = grips[side],
        turn = handTurn(h, side, u);
      const wrist = at.clone().sub(grip.grip.clone().applyQuaternion(turn));
      const shoulder = h.at(`upperarm01.${side}`);
      const along = h.rest[`finger3-1.${side}`]!.clone().sub(h.rest[`wrist.${side}`]!).normalize().applyQuaternion(turn);
      const pole = elbowPole(h, side, shoulder, wrist, along, shrug[side], chest);
      short[side] = h.arm(side, wrist, pole, turn);

      // fingers open a little on the wind-up and close as the stroke lands
      const open = ease((elevation + 0.12) / 0.85);
      h.finger(side, "index", grip.index);
      thumbAs(h, side, grip.thumb);
      for (const [name, curl, loose] of [
        ["middle", grip.middle, 0.08],
        ["ring", grip.ring, 0.14],
        ["pinky", grip.pinky, 0.2],
      ] as const)
        h.finger(side, name, { mcp: curl.mcp - loose * open, pip: curl.pip - loose * 1.2 * open, dip: (curl.pip - loose * 1.2 * open) * 0.62 });
    }

    // ---------- face ----------
    // a blink every few seconds, never quite in step
    const cell = Math.floor(life / 3.1),
      jitter = Math.abs(Math.sin(cell * 91.7) * 43758.5) % 1,
      shut = bump((life - cell * 3.1 - 0.4 - jitter * 2.2) / 0.085);
    h.face(
      {
        blinkL: Math.max(shut, nod * 0.12),
        blinkR: Math.max(shut, nod * 0.12),
        smile,
        part: 0.25 * clamp(smile - 0.2),
        brow: clamp(shrug.R + shrug.L) * 0.25,
      },
      0.03 * clamp((smile - 0.2) * 2.5),
      gaze,
    );
    h.finish();
    return short;
  }

  return {
    human,
    score(bpm, end) {
      beat = 60 / bpm;
      tracks = { R: handTrack(player.keys.R), L: handTrack(player.keys.L), gaze: gazeTrack(kit, [...player.keys.R, ...player.keys.L], end) };
    },
    perform,
  };
}
