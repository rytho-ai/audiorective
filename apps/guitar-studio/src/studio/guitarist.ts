/**
 * The glass guitarist: a left handed man seated behind the desk, the guitar held in front of him. `score.ts` says how the
 * fretting hand stands and where the pads and the pick are on the guitar; here his whole body follows. A pose is worked out from
 * the hips outwards: the back carries the guitar, then each wrist goes where its hand needs it, then every finger onto its point.
 */
import * as THREE from "three";
import { FINGERS, type Human, type Side } from "@audiorective/glass-kit/human";
import { withKept } from "./grips";
import type { Pressed } from "./guitar";
import { bendFingers, measureHand, place, type Arm } from "./hand";
import { backAt, FRET_Z, PRESS_Z, STRING_Z, stringRadius, stringY, UNIT } from "./neck";
import type { Hands, Place } from "./score";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;
type Three = [number, number, number];

/** The desk top is y = 0; he sits behind it, his hips below it. */
export const SEAT = { x: -0.045, floor: -0.72, z: -0.215, hips: -0.142 };
/** Where the guitar's middle is held, and how it lies: the neck raised and turned a little forward, the face tipped up. */
export const HOLD = { at: V(-0.02, 0.138, 0.017), rotation: new THREE.Euler(-0.04, 0.2, -0.32, "ZYX"), pivot: V(-0.6, 3.42, 0) };

/** How the picking hand holds the pick, found by trial (thumb pad on one face, the side of the first finger on the other). */
export const tune = {
  /** Which way the hand points and the palm looks, in the guitar's directions, over the middle strings. */
  forward: [-0.95, -0.3, 0.11] as Three,
  palm: [-0.17, 0.18, -0.97] as Three,
  /** Radians: knuckle, middle joint, last joint, sideways. */
  index: [0.322, 1.023, 1.119, 0.108],
  /** The turn of the thumb's root (pitch, yaw, roll), then its three joints. */
  thumb: [-0.089, 0.338, 0.149, -0.044, 0.585, -0.15],
  middle: [1.04, 1.5],
  ring: [1.05, 1.4],
  pinky: [1.1, 1.35],
  /** How far the point of the pick is from the pinch, metres. */
  point: 0.0145,
  /** How much of the way to another string the forearm goes; the wrist does the rest. */
  follow: 0.65,
  /** Half the thickness of the forearm at the wrist, and how much more it is at the elbow. */
  forearm: [0.0245, 0.0265],
};

/** The body around the hands. */
export interface Body {
  /** The head drops on the beat. */
  nod: number;
  /** -1 to 1, the weight from side to side. */
  sway: number;
  /** 0 looking out at the room, 1 watching the fretting hand. */
  look: number;
  /** 0 to 1, how full the lungs are. */
  breath: number;
  /** 1 while playing. */
  going: number;
  /** Seconds, for the small movements that never stop. */
  life: number;
}

function blink(life: number): number {
  let shut = 0;
  const k = Math.floor(life / 3.4);
  for (const i of [k - 1, k, k + 1]) {
    const at = i * 3.4 + 1.1 + 0.9 * Math.sin(i * 12.9898);
    shut = Math.max(shut, 1 - Math.abs(life - at) / 0.09);
  }
  return Math.max(0, shut);
}

/** `outline` is the edge of the guitar's face, in its own units. */
export function createGuitarist(human: Human, guitar: THREE.Object3D, outline: readonly THREE.Vector2[], ivory: THREE.Material) {
  const h = human;
  h.group.position.set(SEAT.x, SEAT.floor, SEAT.z);
  const drop = SEAT.hips - SEAT.floor - h.rest.root!.y;
  const turn = Q();
  /** A point of the guitar, metres in its own directions, in the room; and the other way round. */
  const on = (p: THREE.Vector3) => guitar.localToWorld(p.clone().divideScalar(UNIT));
  const off = (p: THREE.Vector3) => guitar.worldToLocal(p.clone()).multiplyScalar(UNIT);

  // ---- the body, and the guitar that rides on it ---------------------------------------------------------------------------
  const CHEST = "spine02";
  const chest = { at: V(), turn: Q() };
  function sit({ life, nod, sway, look, breath }: Body): void {
    h.reset();
    h.hips(V(0.006 * sway, drop + 0.0015 * Math.sin(life * 0.9), 0), Q().setFromEuler(new THREE.Euler(-0.03, 0, -0.012 * sway)));
    h.spine(0.1 + 0.035 * nod + 0.03 * look + 0.008 * Math.sin(life * 0.47), -0.02 - 0.07 * look + 0.045 * sway, 0.035 * sway);
    h.breath(breath);
    for (const s of ["L", "R"] as const) h.turn(`clavicle.${s}`, 0, 0, (s === "L" ? 1 : -1) * 0.02 * breath);
  }
  /** Puts the guitar (a child of the studio, which is scaled by `UNIT`) where he holds it: it goes with his chest. */
  function carry(breath: number): void {
    const now = h.turned(CHEST).multiply(chest.turn.clone().invert());
    const held = Q().setFromEuler(HOLD.rotation);
    const at = HOLD.at.clone().add(V(0, 0, 0.0025 * breath)).sub(chest.at).applyQuaternion(now).add(h.at(CHEST)); // prettier-ignore
    guitar.quaternion.copy(now).multiply(held);
    guitar.position.copy(at).divideScalar(UNIT).sub(HOLD.pivot.clone().applyQuaternion(guitar.quaternion));
    guitar.updateWorldMatrix(true, false);
    guitar.getWorldQuaternion(turn);
  }
  const still: Body = { nod: 0, sway: 0, look: 0.5, breath: 0, going: 0, life: 0 };
  sit(still);
  chest.at.copy(h.at(CHEST));
  chest.turn.copy(h.turned(CHEST));
  carry(0);

  // ---- the fretting hand ------------------------------------------------------------------------------------------------------
  const shape = measureHand(h, "R");
  const lengths = (s: Side) => [
    h.rest[`upperarm01.${s}`]!.distanceTo(h.rest[`lowerarm01.${s}`]!),
    h.rest[`lowerarm01.${s}`]!.distanceTo(h.rest[`wrist.${s}`]!),
  ];
  const [upper, fore] = lengths("R") as [number, number];
  const inGuitar = (x: number, y: number, z: number) => V(x, y, z).applyQuaternion(turn.clone().invert());
  const arm: Arm = {
    shoulder: off(h.at("upperarm01.R")),
    upper,
    fore,
    down: inGuitar(0, -1, 0),
    outward: inGuitar(-1, 0, 0),
    front: inGuitar(0, 0, 1),
    body: outline.filter((_, i) => i % 6 === 0).map((p) => p.clone().multiplyScalar(UNIT)),
  };
  const search = (...[pressed, position, string, from, open, tries]: [...Parameters<Place>, tries?: boolean]) =>
    place(shape, arm, pressed, position, string, from, open, tries);
  const grip = withKept(search);
  /** The hand with nothing to play. */
  const rest = grip([], 5, 2.5);
  const NAMES = FINGERS.slice(1);
  const bend = bendFingers(shape);

  function fret(hands: Hands): number {
    const short = h.arm("R", on(hands.wrist), on(hands.elbow), turn.clone().multiply(hands.turn));
    bend(hands);
    NAMES.forEach((name, k) => {
      const [mcp, pip, side] = hands.curls[k]!;
      h.finger("R", name, { mcp, pip, side });
    });
    const [x, y, z, pip, dip] = hands.thumb as [number, number, number, number, number];
    h.finger("R", "thumb", { mcp: 0.1, pip, dip }).turn("finger1-1.R", x, y, z);
    lay(1 - hands.between);
    return short;
  }

  /**
   * Behind the neck the thumb was found by its bones; here the skin of its pad is brought the last few millimetres onto the
   * back of the neck, bending at its middle joint. While the hand travels it only keeps out of the wood, a little off it. Fades out
   * where the thumb is not near the back.
   */
  function lay(still: number): void {
    const pad = off(h.skinPad("R", "thumb")),
      // a millimetre short: the flesh beside the pad would go into the round of the neck
      gap = backAt(pad.y / UNIT) * UNIT - 0.001 - 0.0025 * (1 - still) - pad.z;
    const near =
      (gap > 0 ? still * (1 - THREE.MathUtils.smoothstep(gap, 0.006, 0.012)) : THREE.MathUtils.smoothstep(gap, -0.022, -0.013)) *
      THREE.MathUtils.smoothstep(pad.y, 2.8 * UNIT, 2.95 * UNIT) *
      (1 - THREE.MathUtils.smoothstep(pad.y, 3.95 * UNIT, 4.1 * UNIT));
    if (!near) return;
    const root = h.at("finger1-2.R"),
      arm = on(pad).sub(root),
      ahead = V(0, 0, 1).applyQuaternion(turn);
    const axis = arm.clone().cross(ahead).normalize();
    const world = h.turned("finger1-2.R"),
      lean = Q().setFromAxisAngle(axis, (near * gap) / arm.length());
    const e = new THREE.Euler().setFromQuaternion(world.clone().invert().multiply(lean).multiply(world), "YXZ");
    h.turn("finger1-2.R", e.x, e.y, e.z);
  }

  // ---- the picking hand -------------------------------------------------------------------------------------------------------
  const pinch = V(),
    flat = V(),
    point = V();
  function hold(): void {
    const [mcp, pip, dip, side] = tune.index as [number, number, number, number];
    h.finger("L", "index", { mcp, pip, dip, side });
    const [x, y, z, a, b, c] = tune.thumb as [number, number, number, number, number, number];
    h.finger("L", "thumb", { mcp: a, pip: b, dip: c }).turn("finger1-1.L", x, y, z);
    for (const f of ["middle", "ring", "pinky"] as const) h.finger("L", f, { mcp: tune[f][0], pip: tune[f][1], dip: tune[f][1]! * 0.7 });
  }
  const swung = Q();
  {
    // where the pick is in the resting hand: between the side of the first finger's last bone and the thumb's pad
    const r = (name: string) => h.rest[`${name}.L`]!;
    const across = r("finger5-1").clone().sub(r("finger2-1")).normalize();
    const ahead = r("finger3-1").clone().sub(r("wrist")).normalize();
    const palm = r("finger5-1").clone().sub(r("finger2-1")).cross(ahead).normalize();
    h.reset();
    hold();
    const wrist = h.at("wrist.L");
    const tail = h.carry("finger2-3.L", h.restTail["finger2-3.L"]!),
      joint = h.at("finger2-3.L"),
      q = h.turned("finger2-3.L"),
      along = tail.clone().sub(joint).normalize();
    flat.copy(across).negate().applyQuaternion(q);
    flat.addScaledVector(along, -flat.dot(along)).normalize();
    pinch.lerpVectors(joint, tail, 0.42).addScaledVector(palm.applyQuaternion(q), 0.0035).addScaledVector(flat, 0.0096).sub(wrist);
    // the point goes straight at the strings
    swung.copy(h.handFrame("L", V(...tune.forward), V(...tune.palm)));
    point.set(-0.1, 0, -1).applyQuaternion(swung.clone().invert());
    point.addScaledVector(flat, -point.dot(flat)).normalize();
  }
  /** From the wrist to the point of the pick, over the middle strings, in the guitar's directions. */
  const reach = pinch.clone().addScaledVector(point, tune.point).applyQuaternion(swung);

  const [upperL, foreL] = lengths("L") as [number, number];
  // the edge of the body his forearm lies on: the middle of the forearm over it
  const rim = outline
    .map((p, i) => {
      const a = outline[Math.max(0, i - 1)]!,
        b = outline[Math.min(outline.length - 1, i + 1)]!;
      const out = V(-(b.y - a.y), b.x - a.x).normalize();
      if (out.x * p.x + out.y * (p.y - 3) < 0) out.negate();
      return { p: V(p.x * UNIT, p.y * UNIT, 0.17 * UNIT).addScaledVector(out, 0.004), out: out.multiplyScalar(0.5).add(V(0, 0, 0.866)) };
    })
    .filter(({ p }) => p.x > 1.1 * UNIT && p.y > 2.4 * UNIT);
  /** Where the elbow is when the forearm from `wrist` lies on the edge: an upper arm's length from `shoulder`. */
  function leaning(wrist: THREE.Vector3, shoulder: THREE.Vector3): THREE.Vector3 {
    const [thin, more] = tune.forearm as [number, number];
    const at = ({ p, out }: (typeof rim)[number]) => {
      const over = p.clone().sub(wrist),
        thick = thin + more * Math.min(1, over.length() / foreL);
      return over.addScaledVector(out, thick).setLength(foreL).add(wrist);
    };
    let best = V(),
      least = Infinity,
      last = 0;
    rim.forEach((p, i) => {
      const e = at(p),
        miss = e.distanceTo(shoulder) - upperL;
      if (i && last * miss <= 0 && least > 0) {
        best = at(rim[i - 1]!).lerp(e, last / (last - miss || 1));
        least = 0;
      } else if (Math.abs(miss) < least) {
        best = e;
        least = Math.abs(miss);
      }
      last = miss;
    });
    return best;
  }
  /** Where the kit will have moved a shoulder when that arm reaches for `wrist` (see `Human.arm`). */
  function shoulderFor(s: Side, wrist: THREE.Vector3): THREE.Vector3 {
    const to = wrist.clone().sub(h.at(`upperarm01.${s}`)),
      sign = s === "R" ? -1 : 1;
    const need = clamp((to.length() / (upperL + foreL) - 0.62) / 0.4, 0, 1);
    to.applyQuaternion(h.turned("spine01").invert()).normalize();
    const yaw = -sign * to.z * 0.34 * need,
      roll = sign * clamp(to.y + 0.35, -0.2, 1) * 0.42 * need;
    h.turn(`clavicle.${s}`, 0, yaw, roll);
    const at = h.at(`upperarm01.${s}`);
    h.turn(`clavicle.${s}`, 0, 0, -roll).turn(`clavicle.${s}`, 0, -yaw, 0);
    return at;
  }

  const pickShape = new THREE.Shape();
  // the point is at the origin, the round end away from it
  pickShape.moveTo(0, 0);
  pickShape.bezierCurveTo(-0.006, 0.006, -0.015, 0.02, -0.012, 0.028);
  pickShape.bezierCurveTo(-0.007, 0.034, 0.007, 0.034, 0.012, 0.028);
  pickShape.bezierCurveTo(0.015, 0.02, 0.006, 0.006, 0, 0);
  const pick = new THREE.Mesh(
    new THREE.ExtrudeGeometry(pickShape, { depth: 0.0006, bevelThickness: 0.0002, bevelSize: 0.0002, bevelSegments: 2 }).translate(0, 0, -0.0003),
    ivory,
  );
  pick.castShadow = true;
  pick.name = "pick";
  /** Where the point of the pick is. */
  const tip = V();

  function strike(hands: Hands): number {
    const middle = 3.42 * UNIT;
    // the forearm goes part of the way to the strings that are played, the wrist swings the rest
    const wrist = V(hands.pick.x, middle + tune.follow * (hands.over - middle), STRING_Z * UNIT).sub(reach);
    const from = reach.clone().normalize(),
      to = hands.pick.clone().sub(wrist).normalize();
    const swing = Q().setFromUnitVectors(from, to);
    // the forearm rolls a little with the stroke, about the line to the point of the pick
    swing.premultiply(Q().setFromAxisAngle(to, 0.35 * Math.asin(clamp(to.y - from.y, -1, 1))));
    wrist.copy(hands.pick).sub(reach.clone().applyQuaternion(swing));
    const target = on(wrist);
    const elbow = leaning(wrist, off(shoulderFor("L", target)));
    const short = h.arm("L", target, on(elbow), turn.clone().multiply(swing).multiply(swung));
    hold();
    return short;
  }

  /** Poses the whole man and the guitar on him. */
  function apply(hands: Hands, body: Body): number {
    const { life, nod, sway, look, breath, going } = body;
    sit(body);
    carry(breath);
    const eyes = on(V(hands.wrist.x, 3.42 * UNIT, STRING_Z * UNIT));
    h.head(
      0.04 + 0.09 * nod + 0.24 * look + 0.018 * Math.sin(life * 0.53),
      0.02 - 0.42 * look + 0.1 * Math.sin(life * 0.37) * (1 - look),
      -0.05 * look + 0.07 * sway + 0.015 * Math.sin(life * 0.29),
    );
    // seated, the knees apart under the desk with the guitar between them; the right heel keeps time
    for (const s of ["L", "R"] as const) {
      const g = s === "L" ? 1 : -1,
        wide = s === "L" ? 0.34 : 0.2;
      h.leg(
        s,
        V(SEAT.x + g * wide, SEAT.floor + 0.075 + (s === "R" ? 0.012 * going * (1 - nod) : 0), SEAT.z + 0.36),
        V(SEAT.x + g * (wide + 0.4), -0.2, SEAT.z + 1),
        V(g * 0.35, 0, 1),
      );
    }
    const short = Math.max(fret(hands), strike(hands));

    const shut = blink(life);
    const room = V(SEAT.x + 0.35 * Math.sin(life * 0.23), 0.5, 1.6);
    h.face({ blinkL: shut, blinkR: shut, smile: 0.26 + 0.05 * Math.sin(life * 0.6), brow: 0.08 * look }, 0, room.lerp(eyes, look));
    h.finish();

    // the pick goes where the hand really is
    const hand = h.turned("wrist.L"),
      up = point.clone().negate().applyQuaternion(hand),
      face = flat.clone().applyQuaternion(hand);
    tip.copy(pinch).addScaledVector(point, tune.point).applyQuaternion(hand).add(h.at("wrist.L"));
    pick.position.copy(tip);
    pick.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(up.clone().cross(face), up, face));
    return short;
  }

  /** Metres each sounding pad and the pick are off their points, after `apply`. */
  function contacts(hands: Hands): Record<string, number> {
    const out: Record<string, number> = {};
    NAMES.forEach((name, k) => {
      if (hands.down[k]) out[name] = h.pad("R", name).distanceTo(on(hands.pads[k]!));
    });
    out.pick = tip.distanceTo(on(hands.pick));
    return out;
  }

  /** Where his fingers are on or near a string, for the guitar to draw it held down there. After `apply`. */
  function pressing(): Pressed[] {
    const found: Pressed[] = [];
    for (const name of NAMES) {
      const pad = off(h.pad("R", name)).divideScalar(UNIT),
        string = clamp(Math.round((stringY(0) - pad.y) / (stringY(0) - stringY(1))), 0, 5);
      // the skin lies on the string while the pad is at PRESS_Z and the string at its fret
      const z = pad.z - PRESS_Z + FRET_Z - 0.3 * stringRadius(string);
      if (z < STRING_Z && Math.abs(pad.y - stringY(string)) < 0.05) found.push({ string, x: pad.x, z });
    }
    return found;
  }

  return { human: h, pick, tip, grip, search, rest, apply, contacts, pressing };
}
