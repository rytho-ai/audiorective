/**
 * The glass trumpeter: a standing woman from the glass kit who holds the trumpet and plays it. The horn is fixed to her head,
 * so that the rim stays on her lips however she moves; her hands are then put on the horn and every finger bent onto its spot.
 * A pose is a pure function of the `Frame` it is given.
 */
import * as B from "three";
import { createFace, EMBOUCHURE } from "./face.js";
import { cutNeckline, shapeBreath } from "./shirt.js";

const V = (x = 0, y = 0, z = 0) => new B.Vector3(x, y, z);
const { clamp, lerp } = B.MathUtils;

/** Metres for one unit of the trumpet: rim to bell 48 cm. */
export const S = 0.063;
/** The middle of the rim's face, in the trumpet's units. */
const RIM = V(-3.61, 0.34, 0.23);
/**
 * How she stands to the horn: how far it points below the direction of her face, how far she turns her body to her left under it (her
 * head stays on the horn, so her right shoulder comes forward to the valves), and how far she bows her head, radians.
 */
export const STANCE = { tilt: 0.27, turn: 0.26, head: 0.1 };

export const BUTTON = { top: 1.2975, travel: 0.31, radius: 0.142, z: 0.04 };

/**
 * Both hands on the horn, in the trumpet's units: the wrist, where the fingers point and the palm faces, the elbow from the
 * shoulder (metres, in the room), and where each pad rests with the direction out of the metal there.
 */
export const GRIP = {
  R: {
    wrist: [-0.411, -0.309, 1.668],
    fingers: [0.045, 0.83, -0.556],
    palm: [-0.045, -0.554, -0.831],
    elbow: [-0.09, -0.44, -0.2],
    on: [
      [0.063, 0.028],
      [-0.063, -0.076],
      [-0.011, 0.054],
    ],
    thumb: { at: [-0.96, 0.366, 0.314], out: [0, 0.296, 0.955] },
    pinky: { at: [0.24, 0.428, 0.23], out: [0, 1, 0] },
  },
  L: {
    wrist: [-0.575, -1.3, -1.393],
    fingers: [0.505, 0.537, 0.676],
    palm: [-0.818, 0.048, 0.574],
    elbow: [0.244, -0.378, -0.1],
    thumb: { at: [-1.003, -0.228, -0.132], out: [0.153, 0, -0.988] },
    index: { at: [-0.025, 0.13, 0.179], out: [0.603, 0, 0.798] },
    middle: { at: [-0.033, -0.158, 0.185], out: [0.557, 0, 0.831] },
    ring: { at: [-0.012, -0.473, 0.168], out: [0.676, 0, 0.737] },
    pinky: { at: [-0.08, -0.92, 0.225], out: [0.26, 0, 0.966] },
  },
};

/** With a breath her shoulders come up, and her head with the horn, radians; both settle on the first note. */
const SHRUG = 0.07,
  LIFT = 0.032;
/** How far each finger comes off its button when the hand lets go, metres. */
const LOOSE = { index: 0.0055, middle: 0.0035, ring: 0.0065 };

const FINGER = { thumb: 1, index: 2, middle: 3, ring: 4, pinky: 5 };

/** Where the pad of `finger` rests, in the trumpet's units, and the way out of the metal. */
function seat(side, finger, depth, grip) {
  if (side === "R" && (finger === "index" || finger === "middle" || finger === "ring")) {
    const i = FINGER[finger] - 2;
    const [dx, dz] = grip.R.on[i]; // where on its button each fingertip lands
    return { at: V([-1.03, -0.58, -0.13][i] + dx, BUTTON.top - BUTTON.travel * depth[i], BUTTON.z + dz), out: V(0, 1, 0) };
  }
  const s = grip[side][finger];
  return { at: V(...s.at), out: V(...s.out).normalize() };
}

/** How far a point (trumpet units) is outside one piece of the horn; negative inside. */
export function distanceTo(p, solid) {
  const { a, b, r, part } = solid;
  const ab = b.clone().sub(a),
    ap = p.clone().sub(a),
    len = ab.length() || 1e-9;
  const t = ap.dot(ab) / len / len;
  if (part === "tube" || part === "hoop") return ap.addScaledVector(ab, -clamp(t, 0, 1)).length() - r;
  const off = ap.clone().addScaledVector(ab, -t).length() - r,
    past = Math.max(-t, t - 1) * len;
  return off <= 0 && past <= 0 ? Math.max(off, past) : Math.hypot(Math.max(off, 0), Math.max(past, 0));
}

/** The moving buttons and their stems, pressed to `depth`. */
function valveSolids(depth) {
  return [-1.03, -0.58, -0.13].flatMap((x, i) => {
    const y = -BUTTON.travel * depth[i],
      at = (h) => V(x, h + y, BUTTON.z);
    return [
      { a: at(1.175), b: at(1.245), r: 0.117, part: "button" },
      { a: at(1.2285), b: at(1.2815), r: 0.172, part: "button" },
      { a: at(1.27), b: at(BUTTON.top), r: BUTTON.radius, part: "button" },
      { a: at(0.8), b: at(1.24), r: 0.063, part: "button" },
    ];
  });
}

export function createTrumpeter(human, horn, grip = GRIP, stance = STANCE) {
  const skin = human.meshes.skin;
  const position = skin.geometry.attributes.position;
  const vertex = (i, out = V()) => skin.getVertexPosition(i, out).applyMatrix4(skin.matrixWorld);

  shapeBreath(human);
  const layNeckline = cutNeckline(human);
  const face = createFace(human, stance.tilt);
  const { mouth } = face;

  // ---- hand vertices
  const bones = skin.skeleton.bones.map((b) => b.name);
  const joints = skin.geometry.attributes.skinIndex,
    weights = skin.geometry.attributes.skinWeight;
  const tips = {},
    hands = { L: [], R: [] },
    threaded = [], // the left ring finger, in the ring of the third slide
    wire = horn.solids.filter((solid) => solid.part === "ring");
  for (let i = 0; i < position.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
    const name = bones[joints.getComponent(i, best)];
    const side = name.slice(-1);
    if (!/^(wrist|finger|metacarpal|lowerarm02)/.test(name.replace(/\.[LR]$/, "")) && !/^(wrist|finger|metacarpal|lowerarm02)/.test(name)) continue;
    hands[side]?.push(i);
    if (/^finger\d-3/.test(name)) (tips[name] ??= []).push(i);
    if (/^finger4-\d\.L/.test(name)) threaded.push(i);
  }

  const toRoom = (p) => p.clone().applyMatrix4(horn.group.matrixWorld);
  const toHorn = (p) => p.clone().applyMatrix4(horn.group.matrixWorld.clone().invert());

  /** The pieces of metal that pass through a spot: what the finger resting there rests on. */
  function under(spot, depth) {
    const all = [...horn.solids, ...valveSolids(depth)].map((solid) => [solid, Math.abs(distanceTo(spot.at, solid))]);
    const near = Math.min(...all.map((x) => x[1]));
    return all.filter((x) => x[1] < near + 0.02).map((x) => x[0]);
  }
  /** How far the skin of a fingertip is from that metal, metres (negative: pressed in). */
  function gap(s, finger, spot, depth) {
    let least = Infinity;
    const p = V(),
      metal = under(spot, depth);
    for (const i of tips[`finger${FINGER[finger]}-3.${s}`]) {
      vertex(i, p);
      const h = toHorn(p);
      for (const solid of metal) least = Math.min(least, distanceTo(h, solid) * S);
    }
    return least;
  }
  /** Bends one finger so that its pad is `lift` metres out from the metal. Returns how far the pad ends up from there. */
  function aim(s, finger, spot, lift) {
    const target = toRoom(spot.at).addScaledVector(spot.out.clone().transformDirection(horn.group.matrixWorld), lift);
    // the last joint follows the middle one little where the pad lies flat on a button
    const flat = (s === "R" && /index|middle|ring/.test(finger)) || (s === "L" && finger === "pinky");
    human.bendTo(s, finger, target, { curl: flat ? 0.35 : 0.62, side: 0.45 });
    human.at(`finger${FINGER[finger]}-3.${s}`);
    return human.pad(s, finger).distanceTo(target);
  }
  /**
   * How far the pad's point must stand off the metal for the skin of the fingertip to touch it: found once with the valves up and
   * once down, from the skin itself, so that a picture costs no more than bending the fingers.
   */
  const lifts = {};
  function fit(s, finger, spot, depth) {
    let lift = 0.001,
      best = lift,
      least = Infinity;
    for (let pass = 0; pass < 10; pass++) {
      aim(s, finger, spot, lift);
      const g = gap(s, finger, spot, depth);
      if (Math.abs(g) < least) {
        least = Math.abs(g);
        best = lift;
      }
      if (least < 0.0001) break;
      lift = clamp(lift - g * 0.9, -0.006, 0.025);
    }
    return best;
  }
  let fitting = false;

  /** The most any vertex of a hand is inside the horn, metres. */
  function sunk(side, depth, step = 1) {
    const solids = [...horn.solids, ...valveSolids(depth)];
    let worst = 0,
      where = "";
    const p = V(),
      inverse = horn.group.matrixWorld.clone().invert();
    for (let k = 0; k < hands[side].length; k += step) {
      vertex(hands[side][k], p).applyMatrix4(inverse);
      for (const solid of solids) {
        const d = -distanceTo(p, solid) * S;
        if (d <= worst) continue;
        worst = d;
        where = `${solid.part} ${solid.a.toArray().map((v) => v.toFixed(2))}`;
      }
    }
    return { depth: worst, where };
  }

  const report = { contacts: {}, short: 0 };

  function pose(f) {
    const h = human.reset();
    const life = f.life;
    const chest = f.chest;
    // the weight drifts from foot to foot, with the beat in the knees
    const sway = f.sway;
    const shift = V(0.016 * sway, -0.006 - 0.004 * f.nod - 0.002 * Math.abs(sway), 0.003 * Math.sin(life * 0.83));
    h.hips(shift, new B.Quaternion().setFromEuler(new B.Euler(0, stance.turn + 0.015 * sway, -0.016 * sway, "YXZ")));
    h.spine(-0.035 - 0.022 * chest - 0.012 * f.rise + 0.012 * f.nod + f.lean, -0.05 + 0.02 * sway, 0.022 * sway);
    h.breath(chest);
    for (const s of ["L", "R"]) h.turn(`clavicle.${s}`, 0, 0, (s === "L" ? 1 : -1) * (0.015 + 0.05 * chest + SHRUG * f.rise));
    h.head(
      stance.head + f.head - LIFT * f.rise + 0.012 * Math.sin(life * 0.47),
      0.04 - stance.turn + 0.025 * Math.sin(life * 0.31) - 0.01 * sway,
      0.012 * Math.sin(life * 0.23) - 0.012 * sway,
    );
    let short = 0;
    short = Math.max(short, h.leg("R", V(-0.125, 0.069, -0.035), V(-0.15, 0.5, 0.9), V(-0.28, 0, 1)));
    short = Math.max(short, h.leg("L", V(0.13, 0.069, 0.085), V(0.16, 0.5, 0.9), V(0.14, 0, 1)));

    // ---- the horn goes where the head is, a little lifted or dropped about the rim
    const turned = h.turned("head");
    const q = turned
      .clone()
      .multiply(new B.Quaternion().setFromAxisAngle(V(1, 0, 0), stance.tilt))
      .multiply(new B.Quaternion().setFromAxisAngle(V(0, 1, 0), -Math.PI / 2));
    const lipsNow = mouth.clone().sub(h.rest.head).applyQuaternion(turned).add(h.at("head"));
    horn.group.scale.setScalar(S);
    horn.group.quaternion.copy(q);
    horn.group.position.copy(lipsNow).sub(RIM.clone().multiplyScalar(S).applyQuaternion(q));
    horn.group.updateWorldMatrix(true, true);

    // ---- the arms
    const room = (v) =>
      V(...v)
        .normalize()
        .applyQuaternion(q);
    for (const s of ["R", "L"]) {
      const g = grip[s];
      const hand = h.handFrame(s, room(g.fingers), room(g.palm));
      const wrist = toRoom(V(...g.wrist));
      const elbow = h.at(`upperarm01.${s}`).add(V(...g.elbow));
      elbow.x += 0.004 * Math.sin(life * 0.9 + (s === "R" ? 2 : 0));
      short = Math.max(short, h.arm(s, wrist, elbow, hand));
    }
    for (const s of ["R", "L"])
      for (const finger of ["thumb", "index", "middle", "ring", "pinky"]) {
        const spot = seat(s, finger, f.depth, grip),
          key = `${s} ${finger}`;
        if (f.rough) report.contacts[key] = aim(s, finger, spot, 0.0015);
        else if (fitting) (lifts[key] ??= []).push(fit(s, finger, spot, f.depth));
        else {
          const [up, half, down] = lifts[key],
            i = FINGER[finger] - 2;
          const pressed = s === "L" ? 0 : i >= 0 && i < 3 ? f.depth[i] : (f.depth[0] + f.depth[1] + f.depth[2]) / 3;
          const lift = pressed < 0.5 ? lerp(up, half, pressed * 2) : lerp(half, down, pressed * 2 - 1);
          // a hand at rest lifts the fingers on the valves a little off their buttons, each its own way
          const idle = s === "R" && LOOSE[finger] ? f.loose * (1 - pressed) * LOOSE[finger] * (1 + 0.25 * Math.sin(f.life * 1.7 + LOOSE[finger] * 900)) : 0; // prettier-ignore
          aim(s, finger, spot, lift + idle);
        }
      }

    // ---- the face: eyes on nothing far off, half closed on a long note, and blinking
    const shut = Math.max(f.lids, blink(life));
    // between phrases they come up and wander; on a note they rest
    const gaze = lipsNow.clone().add(V((0.22 + 0.3 * f.loose) * Math.sin(life * 0.19) + 0.25 * f.loose * Math.sin(life * 1.3), -0.34 - 0.1 * f.lids + 0.42 * f.loose, 3)); // prettier-ignore
    // breathing in, the jaw drops and the corners let go: the rim stays on the upper lip, the lower one leaves it
    const sip = f.sip;
    h.face(
      {
        ...EMBOUCHURE,
        closed: Math.max(0, 1 - 1.3 * sip),
        open: 0.28 * sip,
        corners: (0.35 + 0.65 * f.puff) * (1 - sip),
        puff: f.puff * 0.55 * (1 + 0.03 * Math.sin(life * 31)),
        buzz: f.puff * Math.sin(life * 42) * 0.6,
        blinkL: shut,
        blinkR: shut,
        brow: f.brow,
      },
      0.1 * sip,
      gaze,
    );
    face.inside(sip > 0);
    h.finish();
    report.short = short;
    return report;
  }

  /** How far the finger in the ring of the third slide is from its wire, metres; negative when the wire cuts it. */
  function ringed() {
    let least = Infinity;
    const p = V(),
      inverse = horn.group.matrixWorld.clone().invert();
    for (const i of threaded) {
      vertex(i, p).applyMatrix4(inverse);
      for (const solid of wire) least = Math.min(least, distanceTo(p, solid) * S);
    }
    return least;
  }

  let fitted = false;
  /** Sizes the fingers to the horn; call once before the first picture. */
  function prepare() {
    fitting = true;
    // twice: the first round starts from a body that has never been posed
    for (let round = 0; round < 2; round++) {
      for (const key in lifts) delete lifts[key];
      for (const d of [0, 0.5, 1]) pose({ ...restingFrame(), depth: [d, d, d] });
    }
    fitting = false;
    if (!fitted) layNeckline();
    fitted = true;
  }
  /**
   * After the pose of a frame: metres each pad or lip is off its target. A finger a resting hand has lifted is not touching, and is left
   * out; while she breathes in, only the upper lip is on the rim.
   */
  function contacts({ depth, loose, sip }) {
    const out = { lips: face.gap(sip > 0), "L ring in the ring": Math.abs(ringed()) };
    for (const s of ["R", "L"])
      for (const finger of ["thumb", "index", "middle", "ring", "pinky"]) {
        if (s === "R" && LOOSE[finger] && loose * (1 - depth[FINGER[finger] - 2]) > 0.05) continue;
        out[`${s} ${finger}`] = Math.abs(gap(s, finger, seat(s, finger, depth, grip), depth));
      }
    return out;
  }

  return { pose, prepare, contacts, sunk, human, mouth, report, grip, fitted: () => fitted };
}

/** A quick blink every few seconds, never quite regularly. */
function blink(life) {
  let shut = 0;
  const k = Math.floor(life / 3.4);
  for (const i of [k - 1, k, k + 1]) {
    const at = i * 3.4 + 1.1 + 0.9 * Math.sin(i * 12.9898);
    shut = Math.max(shut, 1 - Math.abs(life - at) / 0.09);
  }
  return Math.max(0, shut);
}

export const restingFrame = () => ({
  depth: [0, 0, 0],
  chest: 0.5,
  puff: 0,
  sip: 0,
  rise: 0,
  loose: 0,
  lids: 0,
  brow: 0.05,
  nod: 0,
  sway: 0,
  head: 0,
  lean: 0,
  life: 0,
});
