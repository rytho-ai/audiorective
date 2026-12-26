/**
 * The glass trumpeter: a standing woman from the glass kit who holds the trumpet and plays it. The horn is fixed to her head,
 * so that the rim stays on her lips however she moves; her hands are then put on the horn and every finger bent onto its spot.
 * A pose is a pure function of the `Frame` it is given.
 */
import * as B from "three";
import { createFace, EMBOUCHURE } from "./face.js";
import { cutNeckline } from "./shirt.js";

const V = (x = 0, y = 0, z = 0) => new B.Vector3(x, y, z);
const { clamp, lerp } = B.MathUtils;

/** Metres for one unit of the trumpet: rim to bell 48 cm. */
export const S = 0.063;
/** The middle of the rim's face, in the trumpet's units. */
const RIM = V(-3.61, 0.34, 0.23);
/** The horn points a little below level. */
const TILT = 0.22;

export const BUTTON = { top: 1.2975, travel: 0.31, radius: 0.142, z: 0.04 };

/**
 * Both hands on the horn, in the trumpet's units: the wrist, where the fingers point and the palm faces, the elbow from the
 * shoulder (metres, in the room), and where each pad rests with the direction out of the metal there.
 */
export const GRIP = {
  R: {
    wrist: [-0.31, -0.114, 1.677],
    fingers: [-0.055, 0.824, -0.565],
    palm: [-0.054, -0.567, -0.822],
    elbow: [-0.248, -0.375, -0.1],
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

const FINGER = { thumb: 1, index: 2, middle: 3, ring: 4, pinky: 5 };

/** Where the pad of `finger` rests, in the trumpet's units, and the way out of the metal. */
function seat(side, finger, depth, grip) {
  if (side === "R" && (finger === "index" || finger === "middle" || finger === "ring")) {
    const i = FINGER[finger] - 2;
    return { at: V([-1.03, -0.58, -0.13][i], BUTTON.top - BUTTON.travel * depth[i], BUTTON.z), out: V(0, 1, 0) };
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

export function createTrumpeter(human, horn, grip = GRIP) {
  const skin = human.meshes.skin;
  const position = skin.geometry.attributes.position;
  const vertex = (i, out = V()) => skin.getVertexPosition(i, out).applyMatrix4(skin.matrixWorld);

  cutNeckline(human);
  const face = createFace(human, TILT);
  const { mouth } = face;

  // ---- hand vertices
  const bones = skin.skeleton.bones.map((b) => b.name);
  const joints = skin.geometry.attributes.skinIndex,
    weights = skin.geometry.attributes.skinWeight;
  const tips = {},
    hands = { L: [], R: [] };
  for (let i = 0; i < position.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
    const name = bones[joints.getComponent(i, best)];
    const side = name.slice(-1);
    if (!/^(wrist|finger|metacarpal|lowerarm02)/.test(name.replace(/\.[LR]$/, "")) && !/^(wrist|finger|metacarpal|lowerarm02)/.test(name)) continue;
    hands[side]?.push(i);
    if (/^finger\d-3/.test(name)) (tips[name] ??= []).push(i);
  }

  // ---- fingers
  const shapes = new Map();
  function fingerShape(s, finger) {
    // how much the last joint follows the middle one: little where the pad lies flat on a button
    const curl = (s === "R" && /index|middle|ring/.test(finger)) || (s === "L" && finger === "pinky") ? 0.35 : 0.62;
    const n = FINGER[finger];
    const at = (name) => human.rest[`${name}.${s}`];
    const along0 = at("finger3-1").clone().sub(at("wrist")).normalize();
    const palm = at("finger2-1")
      .clone()
      .sub(at("finger5-1"))
      .cross(along0)
      .multiplyScalar(s === "R" ? 1 : -1)
      .normalize();
    const a = at(`finger${n}-2`)
      .clone()
      .sub(at(`finger${n}-1`));
    const b = at(`finger${n}-3`)
      .clone()
      .sub(at(`finger${n}-2`));
    const c = human.restTail[`finger${n}-3.${s}`]
      .clone()
      .sub(at(`finger${n}-3`))
      .multiplyScalar(0.72)
      .addScaledVector(palm, 0.0065);
    const along = a.clone().normalize();
    const across = at("finger5-1").clone().sub(at("finger2-1")).normalize();
    const away = finger === "index" ? 1 : finger === "middle" ? 0.2 : -1;
    return {
      curl,
      root: `finger${n}-1.${s}`,
      flex: along.clone().cross(palm).normalize(),
      out: along.clone().cross(across.multiplyScalar(-away)).normalize(),
      a,
      b,
      c,
    };
  }
  /** Bends a finger (not the thumb) until its pad is at `point`, in closed form, so that a small move stays a small move. */
  function bendTo(s, finger, point) {
    const key = finger + s;
    if (!shapes.has(key)) shapes.set(key, fingerShape(s, finger));
    const { root, flex, out, a, b, c, curl } = shapes.get(key);
    const t = point
      .clone()
      .sub(human.at(root))
      .applyQuaternion(human.turned(`wrist.${s}`).invert());
    const reach = t.length();
    const bent = (pip) =>
      c
        .clone()
        .applyAxisAngle(flex, pip * curl)
        .add(b)
        .applyAxisAngle(flex, pip)
        .add(a);
    let lo = 0.02,
      hi = 1.85;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (bent(mid).length() > reach) lo = mid;
      else hi = mid;
    }
    const v = bent(lo);
    const along = t.dot(flex),
      across = t.dot(out.clone().cross(flex)),
      radius = Math.hypot(along, across) || 1;
    const turn = Math.atan2(across, along);
    const side = clamp(turn - Math.sign(turn || 1) * Math.acos(clamp(v.dot(flex) / radius, -1, 1)), -0.45, 0.45);
    const u = t.clone().applyAxisAngle(out, -side);
    const flat = (w) => w.clone().addScaledVector(flex, -w.dot(flex));
    const from = flat(v),
      to = flat(u);
    const mcp = clamp(Math.atan2(from.clone().cross(to).dot(flex), from.dot(to)), -0.6, 1.65);
    human.finger(s, finger, { mcp, pip: lo, dip: lo * curl, side });
  }
  const thumbs = { L: [0, 0, 0, 0.35], R: [0, 0, 0, 0.35] };
  const lo = [-1.1, -1.1, -1.1, 0],
    hi = [1.1, 1.1, 1.1, 1.2];
  /** The thumb bends at its root too: a damped search for the turn that brings its pad to `point`. */
  function thumbTo(s, point) {
    const x = [0, 0, 0, 0.35];
    const put = () => {
      human.finger(s, "thumb", { mcp: 0.1, pip: x[3], dip: x[3] * 0.7 });
      human.turn(`finger1-1.${s}`, x[0], x[1], x[2]);
      return human.pad(s, "thumb").sub(point);
    };
    let e = put();
    for (let step = 0; step < 14 && e.length() > 1e-4; step++) {
      const J = x.map((v, i) => {
        x[i] = v + 0.01;
        const d = put().sub(e).multiplyScalar(100);
        x[i] = v;
        return d;
      });
      const jj = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const column of J) {
        const a = column.toArray();
        for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) jj[r * 3 + q] += a[r] * a[q];
      }
      for (let r = 0; r < 3; r++) jj[r * 3 + r] += 3e-5;
      const y = e.clone().applyMatrix3(new B.Matrix3().set(...jj).invert());
      for (let i = 0; i < 4; i++) x[i] = clamp(x[i] - clamp(J[i].dot(y), -0.4, 0.4), lo[i], hi[i]);
      e = put();
    }
    thumbs[s] = x;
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
    if (finger === "thumb") thumbTo(s, target);
    else bendTo(s, finger, target);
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
    h.hips(shift, new B.Quaternion().setFromEuler(new B.Euler(0, 0.06 + 0.015 * sway, -0.016 * sway, "YXZ")));
    h.spine(-0.035 - 0.022 * chest + 0.012 * f.nod + f.lean, -0.05 + 0.02 * sway, 0.022 * sway);
    h.breath(chest);
    for (const s of ["L", "R"]) h.turn(`clavicle.${s}`, 0, 0, (s === "L" ? 1 : -1) * (0.015 + 0.05 * chest));
    h.head(
      0.05 + f.head + 0.012 * Math.sin(life * 0.47),
      -0.02 + 0.025 * Math.sin(life * 0.31) - 0.01 * sway,
      0.012 * Math.sin(life * 0.23) - 0.012 * sway,
    );
    let short = 0;
    short = Math.max(short, h.leg("R", V(-0.125, 0.069, -0.035), V(-0.15, 0.5, 0.9), V(-0.28, 0, 1)));
    short = Math.max(short, h.leg("L", V(0.13, 0.069, 0.085), V(0.16, 0.5, 0.9), V(0.14, 0, 1)));

    // ---- the horn goes where the head is, a little lifted or dropped about the rim
    const turned = h.turned("head");
    const q = turned
      .clone()
      .multiply(new B.Quaternion().setFromAxisAngle(V(1, 0, 0), TILT))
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
          const [up, down] = lifts[key],
            i = FINGER[finger] - 2;
          const pressed = s === "L" ? 0 : i >= 0 && i < 3 ? f.depth[i] : (f.depth[0] + f.depth[1] + f.depth[2]) / 3;
          aim(s, finger, spot, lerp(up, down, pressed));
        }
      }

    // ---- the face: eyes on nothing far off, half closed on a long note, and blinking
    const shut = Math.max(f.lids, blink(life));
    const gaze = lipsNow.clone().add(V(0.22 * Math.sin(life * 0.19), -0.34 - 0.1 * f.lids, 3));
    h.face({ ...EMBOUCHURE, blinkL: shut, blinkR: shut, brow: f.brow, open: 0, part: 0 }, 0, gaze);
    h.finish();
    face.set(f.puff * (1 + 0.03 * Math.sin(life * 31)), f.sip, f.puff * Math.sin(life * 42));
    report.short = short;
    return report;
  }

  let fitted = false;
  /** Sizes the fingers to the horn; call once before the first picture. */
  function prepare() {
    fitting = true;
    // twice: the first round starts from a body that has never been posed
    for (let round = 0; round < 2; round++) {
      for (const key in lifts) delete lifts[key];
      for (const d of [0, 1]) pose({ ...restingFrame(), depth: [d, d, d] });
    }
    fitting = false;
    fitted = true;
  }
  /** After a pose: metres each pad or lip is off its target. */
  function contacts(depth) {
    const out = { lips: face.gap() };
    for (const s of ["R", "L"])
      for (const finger of ["thumb", "index", "middle", "ring", "pinky"])
        out[`${s} ${finger}`] = Math.abs(gap(s, finger, seat(s, finger, depth, grip), depth));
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
  lids: 0,
  brow: 0.05,
  nod: 0,
  sway: 0,
  head: 0,
  lean: 0,
  life: 0,
});
