// The glass pianist: a man on a bench, posed from where his hands are to be. From the hips outwards: back, head, legs (the right foot
// on the sustain pedal), then each wrist is put over its keys and every finger is bent until its pad meets its point.
import * as THREE from "three";
import { Human } from "@audiorective/glass-kit/human";
import man from "@audiorective/glass-kit/assets/man.bin?url";
import { drape } from "./drape.js";
import { createShoes, SOLE } from "./shoes.js";
import { calmFolds, dressSkin } from "./glass.js";
import { createFree, DECK, PLAY_Z, REACH_IN, smooth, yawAt } from "./motion.js";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const bump = (x) => (Math.abs(x) >= 1 ? 0 : Math.cos((x * Math.PI) / 2) ** 2);
const NAMES = ["thumb", "index", "middle", "ring", "pinky"];
/** Hip joints, and the top of the bench under them. */
export const HIP = V(-0.03, 0.595, 0.52);
export const SEAT = 0.492;
/** The sustain pedal under the right foot: the front edge of its round end, the height of that edge when up and when down. */
export const PEDAL = { x: 0.085, z: -0.016, up: 0.052, down: 0.033 };
/** Where the heels stand on the floor. */
const HEEL = { R: V(PEDAL.x + 0.012, 0, 0.155), L: V(-0.15, 0, 0.146) };
/** The resting curl of each finger but the thumb (knuckle, middle joint), and the same with the hand opened wide for a chord. */
const CURL = [null, [0.1, 0.45], [0.1, 0.55], [0.12, 0.46], [0.16, 0.26]];
const OPEN = [null, [0.2, 0.2], [0.22, 0.26], [0.2, 0.2], [0.18, 0.08]];
const THUMB = [0.05, 0, 0.15, 0.25];
/** How steeply a thumb points down as it lies along the keys: the height of its direction. */
const THUMB_SLOPE = -0.28;
/** So far off its key a finger may be before the hand moves for it at once, metres. */
const SLACK = 0.0006;

/** His glass: clear and silver white. The drummer is blue and the bassist amber. */
export const LOOK = { tint: "#dfe8ea", rim: "#dde8f4", rim2: "#ffd8b8", cloth: "#a9b2b8" };

export async function loadPianist() {
  const human = await Human.load({ url: man, look: LOOK });
  return createPianist(human);
}

export function createPianist(h) {
  h.group.rotation.y = Math.PI;
  h.group.position.set(HIP.x, 0, HIP.z - 0.01);

  calmFolds(h);
  // hair a shade deeper than the cloth, or it looks like a cap of the same stuff
  h.meshes.hair.material.uniforms.tint.value.set("#6d7078");
  // clearer than the kit's people: the room is brighter than theirs, and what stands behind him is to show through skin and cloth
  for (const [part, set] of Object.entries({ skin: { body: 0.4 }, shirt: { body: 1.1, frost: 0.62 }, trousers: { body: 1.2 } }))
    for (const [k, value] of Object.entries(set)) h.meshes[part].material.uniforms[k].value = value;
  const shoes = createShoes(h, new THREE.MeshPhysicalMaterial({ color: 0x0a0a0d, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  /** Only the arms, for the views that look at the hands. */
  const close = dressSkin(h.meshes.skin);

  // ---------- the skin of each fingertip, to find where it meets a key ----------
  const skin = h.meshes.skin,
    geo = skin.geometry,
    { skinIndex, skinWeight, position } = geo.attributes,
    bones = skin.skeleton.bones,
    inverses = skin.skeleton.boneInverses;
  const last = (side, f) => `finger${f + 1}-3.${side}`;
  const tips = {};
  for (const side of ["L", "R"])
    NAMES.forEach((_, f) => {
      const bone = bones.indexOf(h.bones[last(side, f)]),
        list = [];
      for (let i = 0; i < position.count; i++)
        for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === bone && skinWeight.getComponent(i, k) > 0.55) list.push(i);
      // only those that stick out furthest in some direction can be the lowest
      const out = new Set(),
        at = list.map((i) => V().fromBufferAttribute(position, i));
      for (let k = 0; k < 600; k++) {
        const y = 1 - (2 * k + 1) / 600,
          r = Math.sqrt(1 - y * y),
          way = V(r * Math.cos(k * 2.39996), y, r * Math.sin(k * 2.39996));
        out.add(list[at.reduce((best, p, j) => (p.dot(way) > at[best].dot(way) ? j : best), 0)]);
      }
      tips[side + f] = [...out];
    });
  const mats = new Map(),
    v = V(),
    sum = V(),
    part = V();
  /** A vertex of the skin where it is now. Call after the bones have been brought up to date. */
  function vertex(i, out) {
    sum.fromBufferAttribute(position, i);
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(i, k);
      if (!w) continue;
      const b = skinIndex.getComponent(i, k);
      let m = mats.get(b);
      if (!m) mats.set(b, (m = new THREE.Matrix4().multiplyMatrices(bones[b].matrixWorld, inverses[b])));
      out.addScaledVector(part.copy(sum).applyMatrix4(m), w);
    }
    return out;
  }
  /** The lowest point of one fingertip. */
  function lowest(side, f) {
    mats.clear();
    const low = V(0, Infinity, 0);
    for (const i of tips[side + f]) if (vertex(i, v).y < low.y) low.copy(v);
    return low;
  }

  // ---------- fingers ----------
  // The solver bends one finger hundreds of times a picture, so it only moves that finger's three bones and leaves the rest of him alone.
  const joints = {};
  for (const side of ["L", "R"])
    NAMES.forEach((name, f) => {
      const bend = h.axes(side, name);
      joints[side + f] = {
        ...bend,
        bones: bend.names.map((n) => h.bones[n]),
        local: bend.names.map((n) => h.local[n]),
        // the bone below, and how much of the hand must be up to date before a finger is bent
        below: h.bones[bend.names[0]].parent.name,
        tip: h.restTail[bend.names[2]].clone().sub(h.rest[bend.names[2]]),
        pad: h.restTail[bend.names[2]].clone().sub(h.rest[bend.names[2]]).multiplyScalar(0.72).addScaledVector(h.hand0[side].palm, 0.0065), // as Human.pad()
      };
    });
  /** Call when the arm has moved. */
  const settle = (side) => NAMES.forEach((_, f) => h.turned(joints[side + f].below));
  const q = new THREE.Quaternion(),
    e = new THREE.Euler();
  function pose(side, f, x) {
    const j = joints[side + f],
      [mcp, pip, dip, out] = f ? [x[0], x[1], x[1] * 0.62, x[2]] : [x[2], x[3], x[3] * 0.6, 0];
    j.local[0].setFromAxisAngle(j.side, out).multiply(q.setFromAxisAngle(j.flex, mcp));
    // a thumb also turns at its root
    if (!f) j.local[0].multiply(q.setFromEuler(e.set(0, x[0], x[1], "YXZ")));
    j.local[1].setFromAxisAngle(j.flex, pip);
    j.local[2].setFromAxisAngle(j.flex, dip);
    for (let k = 0; k < 3; k++) {
      const bone = j.bones[k];
      bone.quaternion.copy(j.local[k]);
      bone.updateMatrix();
      bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
    }
  }
  /** What touches the key: the pad. A thumb plays with its side, on a point found below. */
  const pad = (side, f) => joints[side + f].pad.clone().applyMatrix4(joints[side + f].bones[2].matrixWorld);
  /** How steeply a finger's last joint points down: the height of its direction. */
  const slope = (side, f) => {
    const { tip, bones } = joints[side + f],
      m = bones[2].matrixWorld.elements;
    return (m[1] * tip.x + m[5] * tip.y + m[9] * tip.z) / tip.length();
  };
  const LOW = [
    [-0.9, -0.9, -0.6, -0.45],
    [-0.75, 0.06, -0.55],
  ];
  const HIGH = [
    [0.9, 0.9, 0.9, 1.0],
    [1.45, 1.75, 0.55],
  ];
  const STARTS = [
    [0.75, 0.2],
    [0.15, 0.3],
    [0.4, 1.1],
  ];
  const THUMB_STARTS = [
    [0.3, 0.3, 0.3, 0.1],
    [-0.3, -0.3, 0.1, 0.5],
  ];
  /** Bends a finger until its pad is at `target`, staying near `home`. Starts from `x` and leaves the answer there. Returns the metres it is off. */
  function solve(side, f, target, x, home) {
    let best = descend(side, f, target, x, home);
    if (best > 0.0009) {
      let kept = x.slice();
      for (const start of [home, ...(f ? STARTS : THUMB_STARTS)]) {
        const y = f ? [start[0], start[1], home[2]] : start.slice();
        const miss = descend(side, f, target, y, home);
        if (miss < best - 1e-3) [best, kept] = [miss, y];
        if (best < 0.0009) break;
      }
      x.splice(0, x.length, ...kept);
      pose(side, f, x);
    }
    return best;
  }
  /** Least squares with damping that grows when a step does not help (Levenberg-Marquardt). */
  function descend(side, f, target, x, home) {
    const n = x.length,
      lo = LOW[+!!f],
      hi = HIGH[+!!f],
      stay = f ? 0.0007 : 0.0012;
    const err = (y) => {
      pose(side, f, y);
      const p = pad(side, f).sub(target),
        e = [p.x, p.y, p.z];
      // a thumb lies along the keys
      if (!f) e.push((slope(side, 0) - THUMB_SLOPE) * 0.004);
      for (let i = 0; i < n; i++) e.push((y[i] - home[i]) * stay);
      return e;
    };
    const dot = (a, b) => a.reduce((s, v, k) => s + v * b[k], 0);
    let e = err(x),
      size = dot(e, e),
      damp = 1e-5;
    for (let it = 0; it < 14; it++) {
      const J = [];
      for (let i = 0; i < n; i++) {
        const y = x.slice();
        y[i] += 0.006;
        J.push(err(y).map((v, k) => (v - e[k]) / 0.006));
      }
      let moved = 0;
      for (let tries = 0; tries < 4; tries++) {
        const M = J.map((a, i) => [...J.map((b, j) => dot(a, b) + (i === j ? damp : 0)), -dot(a, e)]);
        for (let c = 0; c < n; c++)
          for (let r = c + 1; r < n; r++) {
            const k = M[r][c] / M[c][c];
            for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
          }
        const step = Array(n).fill(0);
        for (let r = n - 1; r >= 0; r--) {
          let s = M[r][n];
          for (let j = r + 1; j < n; j++) s -= M[r][j] * step[j];
          step[r] = s / M[r][r];
        }
        const y = x.map((v, i) => clamp(v + clamp(step[i], -0.5, 0.5), lo[i], hi[i])),
          d = err(y),
          now = dot(d, d);
        if (now < size) {
          moved = Math.max(...y.map((v, i) => Math.abs(v - x[i])));
          x.splice(0, n, ...y);
          e = d;
          size = now;
          damp = Math.max(1e-7, damp * 0.2);
          break;
        }
        damp *= 12;
      }
      if (moved < 0.0015) break;
    }
    pose(side, f, x);
    return Math.hypot(e[0], e[1], e[2]);
  }

  // ---------- how the hand is shaped, worked out once ----------
  /** The hand pointing straight ahead, turned inward by `yaw` and rolled toward its little finger by `roll`. */
  const turnOf = (side, yaw, roll) => {
    const s = side === "R" ? 1 : -1,
      fingers = V(0, 0.1, -1).normalize(),
      palm = V(-s * roll, -1, 0);
    palm.addScaledVector(fingers, -palm.dot(fingers)).normalize();
    return h.handFrame(side, fingers.applyAxisAngle(UP, s * yaw), palm.applyAxisAngle(UP, s * yaw));
  };
  const thumbHome = {};
  /** From the wrist to each pad with the fingers curled so. */
  const shape = (curl, side) => {
    const s = side === "R" ? 1 : -1;
    h.reset().hips(V(0, HIP.y - h.rest.root.y, 0));
    h.arm(side, V(HIP.x + s * 0.15, DECK + 0.07, 0.19), h.at(`upperarm01.${side}`).add(V(s * 0.1, -0.3, 0.05)), turnOf(side, 0, 0.17));
    const w = h.at(`wrist.${side}`);
    settle(side);
    const pads = NAMES.map((_, f) => {
      if (!f) return null;
      pose(side, f, [...curl[f], 0]);
      return pad(side, f).sub(w);
    });
    // the thumb rests level with the others, out to the side and behind them
    const level = (pads[1].y + pads[2].y + pads[3].y) / 3;
    const aim = w.clone().add(V(pads[2].x - s * 0.052, level + 0.004, pads[2].z + 0.047));
    let x = thumbHome[side]?.slice() ?? THUMB.slice();
    for (let k = 0; k < 6; k++) {
      solve(side, 0, aim, x, x.slice());
      if (thumbHome[side]) continue;
      // where the skin is lowest is where it will touch
      const low = lowest(side, 0).y,
        mid = V();
      let n = 0;
      for (const i of tips[side + 0])
        if (vertex(i, v).y < low + 0.0012) {
          mid.add(v);
          n++;
        }
      mid.multiplyScalar(1 / n).setY(low + 0.0004);
      joints[side + 0].pad.copy(mid).applyMatrix4(h.bones[last(side, 0)].matrixWorld.clone().invert());
    }
    thumbHome[side] ??= x;
    pads[0] = pad(side, 0).sub(w);
    return pads;
  };
  const rel = ["L", "R"].map((side) => shape(CURL, side)),
    wide = ["L", "R"].map((side) => shape(OPEN, side));
  const rest = rel.map((pads) => pads.map((p) => ({ x: p.x - pads[2].x, z: p.z - pads[2].z })));
  /** The wrist above the keys. */
  const height = (pads) => -(pads[1].y + pads[2].y + pads[3].y) / 3 - 0.004;

  /** Where the wrist is for a hand, how the hand is turned and how wide it is opened. */
  function hold(hand, i) {
    const s = i ? 1 : -1,
      // the forearm turns into an outer finger as it plays: toward the little finger most, which is short
      [under, little] = hand.press,
      yaw = yawAt(i, hand.place);
    // a wide chord opens the hand: the fingers flatten and the wrist comes down
    const out = (f) => Math.max(0, s * (f ? 1 : -1) * (hand.fingers[f].x - hand.place) - 0.056) * (f ? little : under),
      open = smooth((out(0) + out(4) - 0.02) / 0.035),
      shaped = rel[i].map((p, f) => p.clone().lerp(wide[i][f], open));
    const wrist = shaped[2]
      .clone()
      .applyAxisAngle(UP, s * yaw)
      .negate()
      .add(V(hand.place, 0, PLAY_Z - REACH_IN * hand.inward))
      .setY(DECK + height(shaped) + hand.lift - 0.005 * little - 0.004 * under + 0.008 * hand.inward);
    return { wrist, open, turned: turnOf(i ? "R" : "L", yaw, 0.17 + 0.13 * little - 0.1 * under) };
  }
  const homeOf = (side, f, open) => (f ? [lerp(CURL[f][0], OPEN[f][0], open), lerp(CURL[f][1], OPEN[f][1], open), 0] : thumbHome[side]);
  /** A finger that is on no key goes with the hand. */
  const along = (p, moved) => ({ x: p.x + moved.x * (1 - p.contact), y: p.y, z: p.z + moved.z * (1 - p.contact) });
  /** Bends finger `f` until the lowest point of its tip is where it is to be. Starts from `x`, leaves the bends there, returns what it misses. */
  function put(side, f, p, x, home) {
    const target = V(p.x, p.y + (f ? 0.003 : 0), p.z);
    solve(side, f, target, x, home);
    let low = lowest(side, f).y;
    for (let pass = 0; pass < 3 && Math.abs(low - p.y) > 2e-4; pass++) {
      // (bounded: a tip that cannot get there must not be chased)
      target.y = clamp(target.y + p.y - low, p.y - 0.006, p.y + 0.012);
      solve(side, f, target, x, home);
      low = lowest(side, f).y;
    }
    const at = pad(side, f);
    return V(at.x - p.x, low - p.y, at.z - p.z);
  }
  /** The bones between wrist and fingers, each after its parent. */
  const palms = Object.fromEntries(
    ["L", "R"].map((side) => {
      const list = [];
      h.bones[`wrist.${side}`].traverse((b) => b.isBone && !/^finger/.test(b.name) && !/^wrist/.test(b.name) && list.push(b));
      return [side, list];
    }),
  );
  const ONE = V(1, 1, 1);
  /**
   * How far the whole hand is to go for what its fingers cannot reach on the keys they hold, in metres. Worked out for the hand alone, so
   * it depends on nothing but `hand`. It comes and goes suddenly: whoever draws it evens it out over time.
   */
  function stretch(hand, i) {
    const side = i ? "R" : "L",
      moved = V();
    if (!hand.fingers.some((p) => p.contact > 0.01)) return moved;
    const { wrist, turned, open } = hold(hand, i),
      bend = hand.fingers.map((_, f) => homeOf(side, f, open).slice()),
      at = V();
    for (let round = 0; round < 11; round++) {
      h.bones[`wrist.${side}`].matrixWorld.compose(at.copy(wrist).add(moved), turned, ONE);
      for (const b of palms[side]) {
        b.quaternion.identity();
        b.updateMatrix();
        b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
      }
      const miss = V();
      let all = 0,
        most = 0;
      hand.fingers.forEach((p, f) => {
        if (p.contact < 0.01) return;
        const w = p.contact ** 2,
          off = put(side, f, along(p, moved), bend[f], homeOf(side, f, open));
        all += w;
        miss.addScaledVector(off, w);
        most = Math.max(most, w * off.length());
      });
      miss.multiplyScalar(-1.5 / Math.max(1, all));
      if (most < 2e-4 || miss.length() < 2e-4) break;
      moved.add(miss).clampLength(0, 0.03);
    }
    return moved;
  }

  const report = { contacts: [], short: [0, 0], off: [] };
  /** The bends of the last picture, to start the next one from. */
  const bends = [0, 1].map(() => NAMES.map(() => null));

  /** How he breathes, sways and looks: a list of numbers, so that it can be carried over a jump. `life` is seconds. */
  function mood({ life, beat, phrase, up, middle }) {
    const cell = Math.floor(life / 3.3),
      jitter = Math.abs(Math.sin(cell * 91.7) * 43758.5) % 1;
    return [
      0.5 + 0.5 * Math.sin((life * 2 * Math.PI) / 4.4),
      Math.sin(life * 0.9) * 0.008 + Math.sin(life * 0.37) * 0.006,
      Math.sin(life * 1.7) * 0.012,
      bump((life - cell * 3.3 - 0.4 - jitter * 2.3) / 0.09),
      0.0012 * Math.sin(life * 2.1),
      0.0012 * Math.sin(life * 2.1 + 2),
      beat,
      phrase,
      up,
      middle,
    ];
  }

  /** One picture of him. `hands` from motion.js, `mood` from above, `pedal` 0 to 1; `follow` when the last picture was a moment ago. */
  function perform({ hands, mood, pedal, follow }) {
    h.reset();
    const [breath, sway, wander, shut, driftL, driftR, beat, phrase, up, middle] = mood,
      mean = middle - HIP.x,
      lean = 0.17 + 0.055 * phrase + 0.012 * beat - 0.05 * up - 0.008 * breath;

    // ---------- pelvis and back ----------
    const hips = V(-(mean * 0.22 + sway * 0.4), HIP.y - h.rest.root.y, 0.004 * phrase);
    h.hips(hips, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0, 0)));
    h.turn("spine05", -0.02).turn("spine03", 0.02).turn("spine01", 0.02);
    h.spine(lean, -mean * 0.3, mean * 0.42 + sway);
    h.breath(breath);
    for (const [side, s] of [["L", 1], ["R", -1]]) h.turn(`clavicle.${side}`, 0, 0, s * (breath * 0.018 - 0.025)); // prettier-ignore

    // ---------- head and eyes ----------
    const gazeAt = V(middle * 0.85 + wander, DECK, 0.02).lerp(V(0.42, 1.12, -0.9), up);
    const eye = h.at("head").add(V(0, 0.06, -0.08)),
      to = gazeAt.clone().sub(eye),
      down = Math.atan2(-to.y, Math.hypot(to.x, to.z)),
      turn = Math.atan2(-to.x, -to.z);
    h.head(clamp(down * 0.62 - lean - 0.06 + 0.02 * beat, -0.2, 0.42), clamp(turn * 0.55, -0.5, 0.5), sway * 2 - mean * 0.2);

    // ---------- legs ----------
    // the heel stays on the floor and the foot turns about it; the ankle is this far ahead of the heel and above the sole
    const ahead = 0.051,
      above = 0.073 + SOLE;
    for (const side of ["R", "L"]) {
      const heel = HEEL[side],
        // the sole lies on the edge of the pedal
        angle = side === "R" ? Math.atan2(lerp(PEDAL.up, PEDAL.down, pedal), heel.z - PEDAL.z) : 0,
        ankle = V(0, above * Math.cos(angle) + ahead * Math.sin(angle), above * Math.sin(angle) - ahead * Math.cos(angle)).add(heel),
        hip = h.at(`upperleg01.${side}`);
      h.leg(side, ankle, hip.add(V(heel.x * 0.5, 0.45, -1)), V(heel.x * 0.35, 0, -1), -angle);
    }

    // ---------- arms and hands ----------
    report.contacts.length = report.off.length = 0;
    hands.forEach((hand, i) => {
      const side = i ? "R" : "L",
        s = i ? 1 : -1,
        { wrist, turned, open } = hold(hand, i);
      wrist.y += i ? driftR : driftL;
      const moved = V(...(hand.moved ?? [0, 0, 0]));
      wrist.add(moved);
      const pole = h.at(`upperarm01.${side}`).add(V(s * 0.055, -0.3, 0.1)),
        clavicle = h.local[`clavicle.${side}`].clone();
      const off = [];
      for (let round = 0; round < 2; round++) {
        h.local[`clavicle.${side}`].copy(clavicle);
        report.short[i] = h.arm(side, wrist, pole, turned);
        settle(side);
        const miss = V();
        let all = 0;
        hand.fingers.forEach((p, f) => {
          const home = homeOf(side, f, open),
            x = (follow && bends[i][f]) || home.slice();
          off[f] = put(side, f, along(p, moved), x, home);
          bends[i][f] = x;
          const w = p.contact ** 2;
          miss.addScaledVector(off[f], w);
          all += w;
        });
        // what evening out the way of the hand left over beyond a hair, it goes now
        const left = miss.divideScalar(Math.max(1, all)).length() - SLACK;
        if (left <= 0 || round) break;
        wrist.addScaledVector(miss, (-1.4 * left) / (left + SLACK));
      }
      hand.fingers.forEach((p, f) => {
        if (!p.sounding) return;
        report.contacts.push(off[f].length());
        report.off.push({ hand: side, finger: NAMES[f], key: p.key, x: off[f].x, y: off[f].y, z: off[f].z });
      });
    });

    // ---------- face ----------
    // eyes on the keys are half closed
    const lid = clamp(Math.max(shut, 0.16 * (1 - up)), 0, 1);
    h.face({ blinkL: lid, blinkR: lid, smile: 0.1 + 0.18 * up, brow: 0.2 * smooth(phrase) }, 0, gazeAt);
    h.finish();
    return report;
  }

  // once, as he sits with his hands in the middle of the keys
  perform({ hands: createFree(rest).update(0, new Map(), new Map()), mood: mood({ life: 0, beat: 0, phrase: 0, up: 0, middle: 0 }), pedal: 0 });
  const lap = drape(h);

  return { human: h, rest, shoes, lap, close, mood, perform, stretch, slope, vertex, mats };
}
