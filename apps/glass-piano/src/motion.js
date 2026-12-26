// Where the hands and every finger are to be, in metres, at any instant. A piece is read from its score, so an instant can be drawn
// on its own; playing by hand is eased toward the keys that are held.
import { finger, overreach, ways } from "./fingering.js";
import { isBlack, keyX } from "./score.js";

/** One white key is this wide; the app's piano is drawn in units of it. */
export const U = 0.0235;
/** The height of the keyboard above the floor. */
export const DECK = 0.73;
/** Where the middle finger plays a white key, from the player's side. */
export const PLAY_Z = 0.019;
/** How much farther in the hand goes while it has a black key to play. */
export const REACH_IN = 0.015;
const WHITE_TOP = DECK - 0.002 * U,
  BLACK_TOP = DECK + 0.513 * U,
  PIVOT = -3.6 * U;
/** Where a finger plays a black key. */
const BLACK_Z = -0.002;
const HOVER = [0.006, 0.009, 0.01, 0.009, 0.009];
const LIFT = 0.008;

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (u) => {
  const v = clamp(u);
  return v * v * v * (v * (6 * v - 15) + 10);
};

/** The top of a key at `z`, pressed by `depth` 0 to 1: the key turns about its back end. */
export const surface = (n, z, depth = 0) => (isBlack(n) ? BLACK_TOP : WHITE_TOP) - 0.037 * depth * Math.max(0, z - PIVOT);
/** Above a finger that rests: the black keys reach to about here. */
const under = (z) => lerp(WHITE_TOP, BLACK_TOP, smooth((0.026 - z) / 0.013));
/** How far a hand turns inward, in radians, with its middle finger at `x`: in front of the body the forearm comes in from the side. */
export const yawAt = (h, x) => clamp((h ? 0.17 : 0.22) - (h ? x - 0.05 : -x - 0.05) * 1.1, -0.2, 0.24);

/** Where the fingers of a hand rest when nothing calls them. `rest[h][f]` is measured from the middle finger, the hand pointing straight ahead. */
function home(rest, h, f, x, inward) {
  const a = yawAt(h, x) * (h ? 1 : -1),
    p = rest[h][f];
  return { x: p.x * Math.cos(a) + p.z * Math.sin(a), z: clamp(PLAY_Z - p.x * Math.sin(a) + p.z * Math.cos(a), 0.017, 0.07) - REACH_IN * inward };
}
/** Where on a key a finger whose natural place is at `z` plays it. */
const onKey = (n, z) => ({ x: keyX(n) * U, z: isBlack(n) ? BLACK_Z : clamp(z, 0.017, 0.069) });

/** Fingers side by side need room: one that rests gives way to one on a key. */
function apart(h, fingers) {
  const s = h ? 1 : -1;
  for (const f of [1, 2, 3, 2, 1]) {
    const a = fingers[f],
      b = fingers[f + 1],
      close = 0.016 - s * (b.x - a.x);
    if (close <= 0) continue;
    const share = (1 - a.contact) / (2 - a.contact - b.contact + 1e-3);
    a.x -= s * close * share * +(a.contact < 1);
    b.x += s * close * (1 - share) * +(b.contact < 1);
  }
  return fingers;
}

/** A value that steps between known places, each step taken before its note and over on it. */
function track(groups, value) {
  const steps = [];
  for (let i = 1; i < groups.length; i++) {
    const from = value(groups[i - 1]),
      to = value(groups[i]),
      far = Math.abs(to - from);
    if (far < 0.01) continue;
    const at = groups[i].start;
    steps.push({ from, to, a: at - Math.min(at - groups[i - 1].start - 0.15, 0.85 + 0.15 * far), b: at - 0.03 });
  }
  const first = groups.length ? value(groups[0]) : 0;
  const read = (t) => {
    let v = first;
    for (const s of steps) {
      if (t < s.a) break;
      v = lerp(s.from, s.to, smooth((t - s.a) / (s.b - s.a)));
    }
    return v;
  };
  /** A hand goes over the keys in an arc: how high, for a step of length 1, once the last key is let go. */
  read.arc = (t) => {
    const s = steps.find((s) => t > s.a && t < s.b),
      u = s ? (t - s.a) / (s.b - s.a) : 0;
    return s ? Math.abs(s.to - s.from) * Math.sin(Math.PI * smooth(u)) ** 2 : 0;
  };
  return read;
}

/** The plan of one piece. */
export function createPlan(score, rest) {
  const groups = [finger(score, 0), finger(score, 1)];
  const places = groups.map((g) => track(g, (x) => x.place));
  const inward = groups.map((g) => track(g, (x) => +x.black));
  const notes = [0, 1].map((h) => [0, 1, 2, 3, 4].map((f) => score.filter((a) => a.h === h && a.finger === f)));
  // a finger holds its key as long as the note sounds, unless it or the key is needed again or the hand has gone too far from it
  const ends = new Map();
  for (const a of score) {
    let e = a.start + a.len;
    const next = score.find((b) => b.start > a.start && (b.n === a.n || (b.h === a.h && b.finger === a.finger)));
    if (next) e = Math.min(e, next.start - 0.18);
    for (let t = a.start + 0.2; t < e; t += 0.02) if (overreach(a.h, a.finger, a.n, places[a.h](t)) > 0.9) e = t;
    ends.set(a, e);
  }
  const byKey = new Map();
  for (const a of score) {
    if (!byKey.has(a.n)) byKey.set(a.n, []);
    byKey.get(a.n).push(a);
  }
  const homeAt = (h, f, t) => home(rest, h, f, places[h](t) * U, inward[h](t));
  // where each note is played, worked out once
  const spots = new Map(score.map((a) => [a, onKey(a.n, homeAt(a.h, a.finger, a.start).z)]));

  /** What a finger last played and plays next at step `t`. */
  const around = (list, t) => {
    let prev, next;
    for (const a of list) {
      if (a.start <= t) prev = a;
      else {
        next = a;
        break;
      }
    }
    return [prev, next];
  };
  /** How long before a note its finger sets off, and how much of the way it has come: `u` 0 to 1. */
  const coming = (next, e, t) => {
    const long = Math.min(1.5, next.start - e);
    return { long, u: (t - (next.start - long)) / long };
  };
  const FALL = (u) => smooth((u - 0.55) / 0.45);
  /** How much a finger is on a key, evened out over the time around `t`: a hand does not tip for a finger that is back in a moment. */
  const weight = (list, t) => {
    let sum = 0,
      all = 0;
    for (let k = -4; k <= 4; k++) {
      const at = t + k * 0.09,
        [prev, next] = around(list, at),
        e = prev ? ends.get(prev) : -Infinity,
        w = 5 - Math.abs(k);
      sum += w * Math.max(prev ? 1 - smooth((at - e) / 0.5) : 0, next ? FALL(coming(next, e, at).u) : 0);
      all += w;
    }
    return sum / all;
  };

  return {
    ends,
    /** How far each key is down at step `t`. `perStep` is how fast a key moves. */
    depths(t, perStep) {
      const down = new Map();
      for (const [n, list] of byKey) {
        let a;
        for (const b of list) if (b.start <= t) a = b;
        if (!a) continue;
        const e = ends.get(a),
          d = t < e ? 1 - Math.exp(-(t - a.start) * perStep) : (1 - Math.exp(-(e - a.start) * perStep)) * Math.exp(-(t - e) * perStep);
        if (d > 1e-4) down.set(n, d);
      }
      return down;
    },
    /** The two hands at step `t`. */
    hands(t, depths) {
      return [0, 1].map((h) => {
        const place = places[h](t) * U,
          b = inward[h](t);
        let wrist = 0;
        const fingers = notes[h].map((list, f) => {
          const [prev, next] = around(list, t),
            mine = home(rest, h, f, place, b),
            e = prev ? ends.get(prev) : -Infinity,
            sounding = t < e;
          // sideways a finger is thought of from the hand, which carries it
          let off = mine.x,
            z = mine.z,
            x = place + off,
            base = under(z),
            height = HOVER[f],
            contact = 0,
            key = null;
          if (prev) {
            const at = spots.get(prev),
              gone = smooth((t - e) / 0.5);
            off = lerp(at.x - places[h](Math.min(t, e)) * U, off, gone);
            x = lerp(at.x, place + off, smooth((t - e) / 0.3));
            z = lerp(at.z, z, gone);
            contact = 1 - gone;
            base = lerp(under(z), surface(prev.n, at.z, depths.get(prev.n) ?? 0), contact);
            height *= smooth((t - e) / 0.3);
            if (sounding) {
              key = prev.n;
              wrist += Math.sin(Math.PI * clamp((t - prev.start) / 0.9)) * -0.0022;
            }
          }
          if (next) {
            const { long, u } = coming(next, e, t);
            if (u > 0) {
              const at = spots.get(next),
                over = smooth(u / 0.72),
                fall = FALL(u),
                lift = LIFT * Math.min(1, long / 0.6) * smooth(u / 0.55) * (1 - fall);
              // over the key exactly as it comes down on it
              off = lerp(off, at.x - places[h](next.start) * U, over);
              x = lerp(lerp(x, place + off, over), at.x, fall);
              z = lerp(z, at.z, over);
              base = lerp(base, surface(next.n, at.z), over);
              height = height * (1 - fall) + lift;
              wrist += 0.0035 * Math.min(1, long / 0.6) * smooth(u / 0.6) * (1 - fall);
              contact = Math.max(contact, fall);
              if (fall > 0.999) key = next.n;
            }
          }
          return { x, y: base + height, z, contact, key, sounding };
        });
        return {
          place,
          inward: b,
          lift: clamp(wrist, -0.005, 0.006) + places[h].arc(t) * U * 0.2,
          press: [weight(notes[h][0], t), weight(notes[h][4], t)],
          fingers: apart(h, fingers),
        };
      });
    },
  };
}

/** Brings `s[k]` to `goal` as a well damped spring does, so that a hand starts and stops softly even when it hurries. */
export function ease(s, k, goal, pace, dt) {
  const off = s[k] - goal,
    c = (s.speed[k] ?? 0) + pace * off,
    fall = Math.exp(-pace * dt);
  s[k] = goal + (off + c * dt) * fall;
  s.speed[k] = ((s.speed[k] ?? 0) - pace * c * dt) * fall;
}

/** Playing by hand: each new key is taken by the finger that suits the hand best, and the hand goes there when it has to. */
export function createFree(rest, places = [-9, 2]) {
  const held = new Map();
  const at = Object.assign([...places], { speed: [] }),
    want = [...places],
    b = [0, 0],
    press = [
      [0, 0],
      [0, 0],
    ];
  const fingers = [0, 1].map((h) =>
    [0, 1, 2, 3, 4].map((f) => ({ x: at[h] * U + rest[h][f].x, z: PLAY_Z + rest[h][f].z, contact: 0, n: null, speed: {} })),
  );
  /** Fingers for all the keys one hand holds, changing those that hold already only for a good reason. */
  function choose(h) {
    const notes = [...held]
      .filter(([, v]) => v.h === h)
      .slice(-5)
      .map(([n]) => ({ n }))
      .sort((a, c) => a.n - c.n);
    const price = (w) => w.own + Math.abs(w.place - want[h]) * 0.7 + w.fingers.filter((f, i) => (held.get(notes[i].n).f ?? f) !== f).length * 1.4;
    const best = ways(notes, h).reduce((a, c) => (price(c) < price(a) ? c : a));
    for (const [, v] of held) if (v.h === h) v.f = null;
    notes.forEach((a, i) => (held.get(a.n).f = best.fingers[i]));
    // a key under a resting finger is played where the hand is
    if (Math.abs(best.place - want[h]) > 0.55) want[h] = best.place;
  }
  return {
    /** Starts from where the hands are now. */
    take(hands) {
      held.clear();
      hands.forEach((hand, h) => {
        at[h] = want[h] = hand.place / U;
        b[h] = hand.inward;
        press[h] = [...hand.press];
        hand.fingers.forEach((p, f) => Object.assign(fingers[h][f], { x: p.x, z: p.z, contact: 0, n: null, speed: {} }));
      });
      at.speed = [];
    },
    update(dt, pressed, depths) {
      for (const n of held.keys()) if (!pressed.has(n)) held.delete(n);
      let newest = -1;
      for (const n of pressed.keys()) {
        if (held.has(n)) continue;
        newest = +(n >= 60);
        held.set(n, { h: newest });
        choose(newest);
      }
      // the hands stay apart: the one that did not just play gives way
      if (want[1] - want[0] < 6) {
        if (newest === 0) want[1] = want[0] + 6;
        else want[0] = want[1] - 6;
      }
      return [0, 1].map((h) => {
        const mine = [...held].filter(([, v]) => v.h === h);
        const away = Math.abs(want[h] - at[h]);
        ease(at, h, want[h], 32, dt);
        b[h] += (+mine.some(([n]) => isBlack(n)) - b[h]) * (1 - Math.exp(-dt * 14));
        let dip = 0;
        const list = fingers[h].map((p, f) => {
          const note = mine.find(([, v]) => v.f === f)?.[0] ?? null,
            idle = home(rest, h, f, at[h] * U, b[h]);
          if (note !== null) p.n = note;
          const goal = note !== null ? onKey(note, home(rest, h, f, want[h] * U, b[h]).z) : { x: at[h] * U + idle.x, z: idle.z };
          // stretched wide, a finger takes the near side of its key
          const far = goal.x - at[h] * U - idle.x;
          if (note !== null) goal.x -= Math.sign(far) * clamp((Math.abs(far) - 0.6 * U) * 0.3, 0, 0.005);
          for (const k of ["x", "z"]) ease(p, k, goal[k], note !== null ? 55 : 32, dt);
          p.contact += ((note !== null ? 1 : 0) - p.contact) * (1 - Math.exp(-dt * (note !== null ? 42 : 12)));
          const top = p.n !== null ? surface(p.n, p.z, depths.get(p.n) ?? 0) : under(p.z);
          if (note !== null) dip = -0.002 * p.contact;
          return {
            x: p.x,
            z: p.z,
            y: lerp(under(p.z) + HOVER[f], top, p.contact),
            contact: p.contact,
            key: note,
            sounding: note !== null,
          };
        });
        [0, 4].forEach((f, k) => (press[h][k] += (fingers[h][f].contact - press[h][k]) * (1 - Math.exp(-dt * 16))));
        return { place: at[h] * U, inward: b[h], lift: dip + Math.min(0.012, away * U * 0.15), press: [...press[h]], fingers: apart(h, list) };
      });
    },
  };
}

/**
 * Carries a pose over a jump: a change from one way of playing to the other, or to another place in the piece. What was shown and what is
 * wanted differ by an offset, which dies away like a well damped spring. `pace` is how fast, per second. Works on lists of numbers.
 */
export function createCarry(pace) {
  let last = null,
    off = null,
    speed = null;
  return {
    /** The next values are shown as they are. */
    clear() {
      last = off = speed = null;
    },
    /** `values` to show after `dt` seconds; `jumped` when they do not follow from the last ones. */
    next(values, dt, jumped) {
      if (jumped && last) {
        off = last.map((v, i) => v - values[i]);
        speed ??= values.map(() => 0);
      }
      if (off) {
        const k = Math.exp(-pace * dt);
        let left = 0;
        for (let i = 0; i < off.length; i++) {
          const c = speed[i] + pace * off[i],
            o = (off[i] + c * dt) * k;
          speed[i] = (speed[i] - pace * c * dt) * k;
          off[i] = o;
          left = Math.max(left, Math.abs(o), Math.abs(speed[i]) / pace);
        }
        if (left < 2e-5) off = speed = null;
      }
      last = off ? values.map((v, i) => v + off[i]) : values;
      return last;
    },
  };
}

/** The hands as a list of numbers and back, for `createCarry`. A finger on its way over the keys stays above them. */
export const flat = (hands) =>
  hands.flatMap((hand) => [hand.place, hand.inward, hand.lift, ...hand.press, ...hand.moved, ...hand.fingers.flatMap((p) => [p.x, p.y, p.z])]);
export function unflat(hands, list) {
  return hands.map((hand, h) => {
    const i = h * 23;
    return {
      ...hand,
      place: list[i],
      inward: list[i + 1],
      lift: list[i + 2],
      press: list.slice(i + 3, i + 5),
      moved: list.slice(i + 5, i + 8),
      fingers: hand.fingers.map((p, f) => {
        const [x, y, z] = list.slice(i + 8 + f * 3, i + 11 + f * 3),
          away = Math.hypot(x - p.x, z - p.z);
        return { ...p, x, z, y: away < 0.001 ? y : Math.max(y, under(z)) + Math.min(0.01, away * 0.25) };
      }),
    };
  });
}
