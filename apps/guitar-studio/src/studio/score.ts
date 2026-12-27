/**
 * What the two hands do, from the notes alone: which finger frets each one, how the hand stands on the neck for it, and where
 * every pad and the pick are at any instant. A finger leaves for its fret before the note and is down when it sounds; the pick
 * crosses the string on it. Everything is in metres in the guitar's own directions (see neck.ts). No DOM, no person:
 * `hand.ts` finds the grips and `guitarist.ts` reaches for what is said here.
 */
import * as THREE from "three";
import type { Curl, Grip, Press } from "./hand";
import { behind, STRING_Z, stringY, UNIT } from "./neck";
import { BEND_AFTER } from "./player";

export interface Note {
  /** Seconds. */
  t: number;
  string: number;
  fret: number;
  /** The finger slides to this fret a moment into the note. */
  bend?: number;
}
export interface Fingered extends Note {
  /** 0 index to 3 little; -1 for an open string. */
  finger: number;
  /** The fret under the index finger. */
  position: number;
  /** +1 the pick goes down, from the low strings to the high; -1 up. */
  stroke: number;
  /** The middle of the strings this one swing of the pick crosses, as a string number. */
  over: number;
}
/** What the fretting hand holds from `t` on. */
export interface Hold {
  t: number;
  grip: Grip;
  pressed: Press[];
  position: number;
  string: number;
  /** The finger comes along the string, not through the air. */
  slide?: boolean;
  /** Seconds the hand takes on its way here, when not as long as it likes (see `travel`). */
  way?: number;
}
/** A run of notes; with `period` it repeats for ever. */
export interface Part {
  notes: Fingered[];
  holds: Hold[];
  period?: number;
}
/** Finds how the hand holds some strings, coming from another grip; the strings in `open` ring beside it. */
export type Place = (pressed: readonly Press[], position: number, string: number, from?: Grip, open?: readonly number[]) => Grip;

/** A finger is down this long before the note sounds. */
export const EARLY = 0.035;
/** A finger stays on its string this long after the note, if nothing needs it. */
const LINGER = 1.25;

/** The chords of the app as they are taught: the finger (1 to 4) on each string, and the fret the hand stands at. */
const CHORDS: Record<string, [number[], number]> = {
  "0,2,2,0,0,0": [[0, 2, 3, 0, 0, 0], 1],
  "-1,3,2,0,1,0": [[0, 3, 2, 0, 1, 0], 1],
  "3,2,0,0,0,3": [[3, 2, 0, 0, 0, 4], 1],
  "-1,-1,0,2,3,2": [[0, 0, 0, 1, 3, 2], 2],
  "-1,0,2,2,1,0": [[0, 0, 2, 3, 1, 0], 1],
};

/** Gives every fretted note a finger, by the cheapest way through them all: few shifts, no finger over another, the longer ones at the last frets. */
function finger(notes: Fingered[], before?: Fingered): void {
  interface Way {
    cost: number;
    finger: number;
    position: number;
    from?: Way;
  }
  let ways: Way[] = before ? [{ cost: 0, finger: before.finger, position: before.position }] : [{ cost: 0, finger: -1, position: 0 }];
  let last = before;
  const fretted = notes.filter((n) => n.fret > 0);
  for (const n of fretted) {
    const fret = Math.max(1, Math.round(n.fret)),
      next: Way[] = [];
    for (let k = 0; k < 4; k++)
      for (const stretch of [-1, 0, 1]) {
        const position = fret - k - stretch;
        if (position < 1) continue;
        const own =
          Math.abs(stretch) * (k === 0 && stretch < 0 ? 0.5 : k === 3 && stretch > 0 ? 0.6 : 1.1) +
          [0, 0, 0.08, 0.25][k]! +
          0.3 * Math.max(0, position - 19);
        let best: Way | undefined;
        for (const w of ways) {
          let cost = w.cost + own;
          if (w.finger >= 0 && last) {
            const wait = Math.max(0.05, n.t - last.t),
              was = Math.round(last.fret),
              shift = Math.abs(position - w.position);
            cost += shift ? 0.35 + shift * 0.4 * Math.min(2, Math.max(0.5, 0.5 / wait)) : 0;
            const same = n.string === last.string && was === fret;
            if (same) cost += w.finger === k ? 0 : 1;
            else if (w.finger === k) cost += (wait < 0.35 ? 1.2 : wait < 0.65 ? 0.6 : 0.15) + (was === fret ? 0.7 : 0);
            // side by side on one fret the finger nearer the nut takes the thicker string
            else if (was === fret && wait < LINGER && k > w.finger !== n.string > last.string) cost += 1.2;
          }
          if (!best || cost < best.cost) best = { cost, finger: k, position, from: w };
        }
        if (best) next.push(best);
      }
    ways = next;
    last = n;
  }
  let way: Way | undefined = ways.reduce((a, b) => (b.cost < a.cost ? b : a));
  for (let i = fretted.length - 1; i >= 0 && way; i--, way = way.from) {
    fretted[i]!.finger = way.finger;
    fretted[i]!.position = way.position;
  }
  let position = before?.position ?? fretted[0]?.position ?? 5;
  for (const n of notes) {
    if (n.finger >= 0) position = n.position;
    else n.position = position;
  }
}

/** Splits a run where the notes are not strummed together. */
function strums(notes: Fingered[]): Fingered[][] {
  const out: Fingered[][] = [];
  notes.forEach((n, i) => (i && n.t - notes[i - 1]!.t < 0.05 ? out[out.length - 1]!.push(n) : out.push([n])));
  return out;
}
/** The strings of one strum are one swing over their middle, and a chord he knows gets the fingers it is taught with. */
function shapes(notes: Fingered[]): void {
  for (const strum of strums(notes)) {
    const frets = [-1, -1, -1, -1, -1, -1];
    const first = strum[0]!.string,
      last = strum[strum.length - 1]!.string;
    for (const n of strum) {
      n.over = (first + last) / 2;
      if (first !== last) n.stroke = Math.sign(last - first);
      frets[n.string] = n.fret;
    }
    const known = CHORDS[frets.join()];
    if (known)
      for (const n of strum) {
        n.finger = n.fret > 0 ? known[0][n.string]! - 1 : -1;
        n.position = known[1];
      }
  }
}

/** The strings of a strum that ring with nobody on them. */
const ringing = (strum: readonly Fingered[]) => strum.filter((n) => n.fret === 0).map((n) => n.string);

/** Whether a finger that is down can stay while `next` is pressed. */
function stays(p: Press & { t: number }, next: Fingered): boolean {
  if (p.finger === next.finger || next.t - p.t > LINGER) return false;
  if (p.string === next.string && p.fret > next.fret) return false;
  if (next.finger < 0) return true;
  const fingers = next.finger - p.finger,
    frets = Math.round(next.fret) - Math.round(p.fret);
  if (frets && Math.sign(frets) !== Math.sign(fingers)) return false;
  if (!frets && fingers > 0 !== next.string > p.string) return false;
  return Math.abs(frets) <= Math.abs(fingers) + 1 && Math.abs(frets - fingers) <= 1;
}

/** The same grip a moment later, slid along to the fret the note bends to: the hand goes with the finger, the others let go. */
function bent(hold: Hold, n: Fingered): Hold {
  const { grip } = hold,
    by = (behind(n.bend!) - behind(n.fret)) * UNIT;
  const after = (p: THREE.Vector3, lift = 0) => p.clone().add(new THREE.Vector3(by, 0, lift));
  const pads = grip.pads.map((p, k) => after(p, k !== n.finger && grip.down[k] ? 0.009 : 0));
  const pressed = [{ finger: n.finger, string: n.string, fret: n.bend!, x: pads[n.finger]!.x }];
  const down = grip.down.map((_, k) => k === n.finger);
  return { ...hold, t: n.t + BEND_AFTER + EARLY + 0.07, slide: true, pressed, grip: { ...grip, wrist: after(grip.wrist), pads, down } };
}

type Down = Press & { t: number };
/** Walks through the notes and finds the grip for each: the finger that plays it and those that can stay. */
function holdsOf(notes: Fingered[], place: Place, before?: Hold): Hold[] {
  const holds: Hold[] = [];
  let down: Down[] = before ? before.pressed.map((p) => ({ ...p, t: before.t })) : [];
  let last = before;
  const add = (t: number, pressed: Down[], position: number, string: number, open?: readonly number[]) => {
    let grip = place(pressed, position, string, last?.grip, open);
    // a finger that would be in the way of another, or that the hand has left, lets go
    while (!open && pressed.length > 1 && (grip.miss > 0.00015 || grip.deep > 0.0003)) {
      pressed = [...pressed].sort((a, b) => a.t - b.t).slice(1);
      grip = place(pressed, position, string, last?.grip);
    }
    down = pressed.map((p) => ({ ...p, x: grip.pads[p.finger]!.x }));
    last = { t, grip, pressed: down, position, string };
    holds.push(last);
  };
  for (const strum of strums(notes)) {
    const chord = strum.filter((n) => n.finger >= 0);
    if (chord.length > 1 && new Set(chord.map((n) => n.finger)).size === chord.length) {
      const pressed = chord.map((n) => ({ finger: n.finger, string: n.string, fret: n.fret, t: n.t }));
      add(strum[0]!.t, pressed, chord[0]!.position, 2.5, ringing(strum));
      continue;
    }
    for (const n of strum) one(n);
  }
  return holds;

  function one(n: Fingered): void {
    const kept = down.filter((p) => stays(p, n));
    if (n.finger < 0) {
      // an open string: whatever still holds it lets go first
      if (down.some((p) => p.string === n.string)) add(n.t, kept, last!.position, last!.string);
      return;
    }
    add(n.t, [...kept, { finger: n.finger, string: n.string, fret: n.fret, t: n.t }], n.position, n.string);
    if (n.bend !== undefined) {
      holds.push((last = bent(last!, n)));
      down = last.pressed.map((p) => ({ ...p, t: n.t }));
    }
  }
}

/** Gives every note its finger, hand position and pick stroke. `before` is what the hand was doing. */
export function arrange(source: readonly Note[], place: Place, period?: number, before?: { note?: Fingered; hold?: Hold; strokes?: number }): Part {
  const notes = fingered(source, period, before);
  if (!period) return { notes, holds: holdsOf(notes, place, before?.hold) };
  // the hand comes into the first note from the end of the part before it
  const ending = notes.slice(-32).map((n) => ({ ...n, t: n.t - period }));
  return { notes, holds: holdsOf([...ending, ...notes], place).filter((h) => h.t >= -1e-6), period };
}
/** The notes alone, without looking for the grips. */
export function fingered(source: readonly Note[], period?: number, before?: { note?: Fingered; strokes?: number }): Fingered[] {
  const from = before?.strokes ?? 0;
  const notes = [...source]
    .sort((a, b) => a.t - b.t)
    .map((n, i): Fingered => ({ ...n, finger: -1, position: 1, over: n.string, stroke: (i + from) % 2 ? -1 : 1 }));
  if (!period) {
    finger(notes, before?.note);
    shapes(notes);
    return notes;
  }
  // a part that repeats is walked three times over: the middle one knows both its ends
  const laps = [0, 1, 2].flatMap((k) => notes.map((n) => ({ ...n, t: n.t + k * period })));
  finger(laps);
  notes.forEach((n, i) => {
    n.finger = laps[i + notes.length]!.finger;
    n.position = laps[i + notes.length]!.position;
  });
  shapes(notes);
  return notes;
}

/** A strummed chord at `t`: the shape lands together and the pick rakes the strings `spread` seconds apart. */
export function chordNotes(frets: readonly number[], t: number, spread: number, place: Place, before?: Hold): Part {
  const played = frets.map((fret, string) => ({ fret, string })).filter((n) => n.fret >= 0);
  const low = Math.min(...played.filter((n) => n.fret > 0).map((n) => n.fret), 30);
  const known = CHORDS[frets.join()];
  const position = known ? known[1] : low < 30 ? low : 1;
  let next = 0;
  const notes = played.map(
    ({ fret, string }): Fingered => ({
      t: t + string * spread,
      string,
      fret,
      finger: fret > 0 ? (known ? known[0][string]! - 1 : Math.min(3, Math.max(next++, fret - low))) : -1,
      position,
      over: string,
      stroke: 1,
    }),
  );
  shapes(notes);
  const pressed = notes.filter((n) => n.finger >= 0).map((n) => ({ finger: n.finger, string: n.string, fret: n.fret, t }));
  const hold: Hold = { t: notes[0]!.t, grip: place(pressed, position, 2.5, undefined, ringing(notes)), pressed, position, string: 2.5 };
  hold.pressed = pressed.map((p) => ({ ...p, x: hold.grip.pads[p.finger]!.x }));
  return { notes, holds: before ? [before, hold] : [hold] };
}

/** The last of `list` at or before `t` and the one after, with their times in the part's own run. */
export function around<T extends { t: number }>(list: readonly T[], t: number, period?: number): [T | undefined, T | undefined] {
  const n = list.length;
  if (!n) return [undefined, undefined];
  const turn = period ? Math.floor(t / period) : 0,
    local = t - turn * (period ?? 0);
  let i = 0;
  while (i < n && list[i]!.t <= local) i++;
  const get = (j: number) => {
    if (!period) return list[j];
    const k = Math.floor(j / n);
    const note = list[j - k * n]!;
    return { ...note, t: note.t + (turn + k) * period };
  };
  return [get(i - 1), get(i)];
}

export const smooth = (u: number) => {
  const v = Math.min(1, Math.max(0, u));
  return v * v * v * (v * (6 * v - 15) + 10);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export interface Hands {
  wrist: THREE.Vector3;
  turn: THREE.Quaternion;
  elbow: THREE.Vector3;
  thumb: number[];
  /** The four fretting pads, index first: on a string the pad is there, in the air only its height counts. */
  pads: THREE.Vector3[];
  /** The joints of a finger in the air (see `bendFingers`). */
  curls: Curl[];
  /** 1 when that finger is on its string. */
  down: number[];
  /** 0 to 1, how far the hand is between two grips. */
  between: number;
  /** 1 while the hand is in front of the body, high on the neck, 0 with the thumb behind the neck. */
  high: number;
  /** The point of the pick. */
  pick: THREE.Vector3;
  /** The height of the strings the picking arm is over; the pick swings about it from the wrist. */
  over: number;
}
export function blankHands(grip?: Grip): Hands {
  return {
    wrist: grip?.wrist.clone() ?? new THREE.Vector3(),
    turn: grip?.turn.clone() ?? new THREE.Quaternion(),
    elbow: grip?.elbow.clone() ?? new THREE.Vector3(),
    thumb: [...(grip?.thumb ?? [0, 0, 0, 0, 0])],
    pads: [0, 1, 2, 3].map((k) => grip?.pads[k]!.clone() ?? new THREE.Vector3()),
    curls: [0, 1, 2, 3].map((k) => [...(grip?.curls[k] ?? [0.5, 0.8, 0])] as Curl),
    down: [0, 0, 0, 0],
    between: 0,
    high: grip?.over ?? 0,
    pick: new THREE.Vector3(-0.7 * UNIT, 3.6 * UNIT, (STRING_Z + 0.2) * UNIT),
    over: 3.42 * UNIT,
  };
}

const from = new THREE.Vector3(),
  there = new THREE.Vector3(),
  back = new THREE.Quaternion();
const inHand = (p: THREE.Vector3, g: Grip, out: THREE.Vector3) => out.copy(p).sub(g.wrist).applyQuaternion(back.copy(g.turn).invert());

/**
 * The way between a grip with the thumb behind the neck and one with the hand in front of the body: straight lines would go through the
 * wood. With the thumb opened wide the hand swings well forward, further than either grip, and turns over on the way. The numbers are the result of a search
 * over many such ways (see tests/reach.test.ts, which measures them); the times are parts of the time from the low grip to the high one.
 */
export const crossing = {
  /** Metres down and forward at most. */
  sink: 0.0093,
  out: 0.085,
  /** When it goes from the depth of one grip to that of the other, and when it turns. */
  forward: [0.335, 0.748],
  turn: [0.404, 1],
  /** When the thumb is open: it opens, and closes again. */
  open: [0, 0.2, 0.608, 0.864],
  thumb: [-1, 0.749, 1, 0.221, 0.064],
  /** How far the fingers lift off the strings. */
  lift: 0.017,
  /** How far the hand comes forward to turn the thumb over in front of the body. */
  room: 0.05,
};
function cross(a: Grip, b: Grip, u: number, out: Hands): void {
  const up = b.over > a.over,
    lo = up ? a : b,
    hi = up ? b : a,
    p = up ? u : 1 - u,
    arc = Math.sin(Math.PI * p),
    step = THREE.MathUtils.smoothstep;
  const [f0, f1] = crossing.forward as [number, number],
    [t0, t1] = crossing.turn as [number, number],
    [o0, o1, o2, o3] = crossing.open as [number, number, number, number];
  out.wrist.y -= crossing.sink * arc;
  out.wrist.z = mix(lo.wrist.z, hi.wrist.z, step(p, f0, f1)) + crossing.out * arc;
  out.turn.slerpQuaternions(lo.turn, hi.turn, step(p, t0, t1));
  const open = step(p, o0, o1) * (1 - step(p, o2, o3));
  for (let k = 0; k < 5; k++) out.thumb[k] = mix(p < 0.5 ? lo.thumb[k]! : hi.thumb[k]!, crossing.thumb[k]!, open);
}

/** 0 to 1, how differently the thumb lies in two grips in front of the body. */
const turnover = (a: Grip, b: Grip) => (a.over && b.over ? Math.min(1, Math.hypot(...a.thumb.map((v, k) => v - b.thumb[k]!))) : 0);

/** The hand after a part `u` of the time it takes from grip `a` to grip `b`, the fingers in the air. */
export function between(a: Grip, b: Grip, u: number, out: Hands): void {
  const w = smooth(u),
    arc = Math.sin(Math.PI * u) ** 2,
    over = a.over !== b.over;
  out.wrist.lerpVectors(a.wrist, b.wrist, w);
  out.turn.slerpQuaternions(a.turn, b.turn, w);
  out.elbow.lerpVectors(a.elbow, b.elbow, w);
  for (let k = 0; k < 5; k++) out.thumb[k] = mix(a.thumb[k]!, b.thumb[k]!, w);
  if (over) cross(a, b, u, out);
  else if (a.over) {
    // the thumb lies in one of two ways beside the hand; from one to the other it needs room over the strings
    const other = turnover(a, b);
    const step = THREE.MathUtils.smoothstep,
      turned = step(u, 0.25, 0.75);
    out.wrist.z += crossing.room * other * step(u, 0, 0.35) * (1 - step(u, 0.65, 1));
    for (let k = 0; k < 5; k++) out.thumb[k] = mix(out.thumb[k]!, mix(a.thumb[k]!, b.thumb[k]!, turned), other);
  }
  for (let k = 0; k < 4; k++) {
    for (const j of [0, 1, 2] as const) out.curls[k]![j] = mix(a.curls[k]![j], b.curls[k]![j], w);
    // the hand carries them along
    out.pads[k]!.lerpVectors(inHand(a.pads[k]!, a, from), inHand(b.pads[k]!, b, there), w)
      .applyQuaternion(out.turn)
      .add(out.wrist);
    out.pads[k]!.z += (over ? crossing.lift : Math.min(0.009, 0.35 * a.pads[k]!.distanceTo(b.pads[k]!))) * arc;
  }
}

/** Seconds a hand with time takes from one grip to another: longer for a longer way, round the end of the neck, and to turn the thumb over. */
export function travel(a: Grip, b: Grip): number {
  const far = a.wrist.distanceTo(b.wrist);
  return 0.17 + Math.min(0.2, far * 2.5) + Math.max(0, far - 0.15) + (a.over === b.over ? 0.18 * turnover(a, b) : 0.32);
}

/** The hands as they are now, as a grip to go on from. */
export const asGrip = (h: Hands): Grip => ({
  wrist: h.wrist.clone(),
  turn: h.turn.clone(),
  elbow: h.elbow.clone(),
  thumb: [...h.thumb],
  pads: h.pads.map((p) => p.clone()),
  curls: h.curls.map((c) => [...c] as Curl),
  down: [false, false, false, false],
  over: h.high,
  miss: 0,
  deep: 0,
  bend: 0,
  cost: 0,
  x: new Float64Array(0),
});

/** The hands at `t`: the same whenever asked. `pickX` is where along the strings the pick plays, `rest` the hand with nothing to do. */
export function handsAt(part: Part, t: number, pickX: number, rest: Grip, out: Hands): Hands {
  const [was, will] = around(part.holds, t + EARLY, part.period);
  const a = was?.grip ?? rest,
    b = will?.grip ?? a;
  let u = 0;
  if (will) {
    const arrive = will.t - EARLY;
    // it stays until the note has been heard, but takes no less than it needs for the way
    const down = was ? was.t - EARLY : -1e9;
    const leave = Math.max(
      down,
      Math.min(arrive - 0.07, Math.max(down + (was?.slide ? 0 : 0.075), arrive - (will.slide ? 0.07 : (will.way ?? travel(a, b))))),
    );
    u = Math.min(1, Math.max(0, (t - leave) / Math.max(0.02, arrive - leave)));
  }
  const w = smooth(u),
    arc = Math.sin(Math.PI * u) ** 2;
  between(a, b, u, out);
  out.between = u < 1 ? arc : 0;
  out.high = u < 0.5 ? a.over : b.over;
  if (!will?.slide && a.over === b.over) out.wrist.z += 0.003 * arc * Math.min(1, a.wrist.distanceTo(b.wrist) / 0.05);
  for (let k = 0; k < 4; k++) {
    const p = a.pads[k]!,
      q = b.pads[k]!;
    // a finger that stays, or slides, keeps to its string; the others travel in the hand
    const held = a.down[k] && b.down[k] && (p.distanceTo(q) < 0.001 || (!!will?.slide && p.distanceTo(q) < 0.05));
    if (held) out.pads[k]!.lerpVectors(p, q, w);
    out.down[k] = held || (a.down[k] && u <= 0) || (b.down[k] && u >= 1) ? 1 : 0;
  }
  pickAt(part, t, mix(aside(was, pickX), aside(will ?? was, pickX), w), out);
  return out;
}

/** High on the neck the hands would meet: the pick then plays nearer the bridge. */
const aside = (hold: Hold | undefined, pickX: number) =>
  hold ? Math.max(pickX, mix(pickX, 0, THREE.MathUtils.smoothstep(hold.position, 15, 19.5))) : pickX;

/** How far the pick goes past a string, and how far out it comes between strokes. */
const PAST = 0.11,
  CLEAR = 0.16;
function pickAt(part: Part, t: number, pickX: number, out: Hands) {
  const [a, b] = around(part.notes, t, part.period);
  const at = (n: Fingered) => stringY(n.string);
  const set = (y: number, z: number, over: number) => {
    out.pick.set(pickX, y, z).multiplyScalar(UNIT);
    out.over = over * UNIT;
  };
  const hermite = (p: number, v: number, q: number, w: number, length: number, u: number) => {
    const u2 = u * u,
      u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p + (u3 - 2 * u2 + u) * length * v + (-2 * u3 + 3 * u2) * q + (u3 - u2) * length * w;
  };
  const middle = (n: Fingered) => stringY(n.over);
  if (!a) {
    if (!b) return set(3.6, STRING_Z + CLEAR, 3.42);
    const lead = smooth((t - (b.t - 0.09)) / 0.09);
    return set(at(b) + b.stroke * PAST * (1 - lead * lead), STRING_Z + CLEAR * (1 - lead), middle(b));
  }
  const gap = b ? b.t - a.t : 9;
  const over = b ? mix(middle(a), middle(b), smooth((t - a.t) / gap)) : middle(a);
  if (b && gap < 0.05) {
    // inside a strum: straight through
    const u = (t - a.t) / gap;
    return set(mix(at(a), at(b), u), STRING_Z, over);
  }
  const h = Math.min(0.08, gap * 0.42),
    speed = (2 * PAST) / h;
  const post = at(a) - a.stroke * PAST;
  if (t < a.t + h) {
    const u = (t - a.t) / h;
    return set(hermite(at(a), -a.stroke * speed, post, 0, h, u), STRING_Z + CLEAR * smooth(u), over);
  }
  if (!b) return set(post, STRING_Z + CLEAR, over);
  const pre = at(b) + b.stroke * PAST;
  if (t < b.t - h) {
    const u = (t - a.t - h) / Math.max(0.01, gap - 2 * h);
    return set(mix(post, pre, smooth(u)), STRING_Z + CLEAR, over);
  }
  const u = (t - b.t + h) / h;
  set(hermite(pre, 0, at(b), -b.stroke * speed, h, u), STRING_Z + CLEAR * (1 - smooth(u)), over);
}
