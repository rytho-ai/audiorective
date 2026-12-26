/**
 * Tells the guitarist what to do: in the demo, the rhythm round and a recorded loop from the part itself, so that he moves before each
 * note; played by hand from what was just played. From one to the other he glides (see glide.ts).
 */
import * as THREE from "three";
import type { Body, createGuitarist } from "./guitarist";
import type { Grip } from "./hand";
import { demoNote, EIGHTH_SECONDS, ROUND_BEAT_SECONDS, ROUND_BEATS, ROUND_LEAD, roundNote } from "./player";
import { Glide } from "./glide";
import { grips, unpackHold } from "./grips";
import {
  arrange,
  asGrip,
  between as onTheWay,
  blankHands,
  chordNotes,
  EARLY,
  fingered,
  handsAt,
  smooth,
  travel,
  type Hands,
  type Hold,
  type Part,
} from "./score";

const STEPS = 32;
/** The demo riff, the first piece: it repeats every four bars. */
const riff = Array.from({ length: STEPS }, (_, i) => {
  const { string, fret, bend } = demoNote(i);
  return { t: i * EIGHTH_SECONDS, string, fret, bend };
});
/** The rhythm round's own part, the second piece: the count-in and its sixteen beats, on the low string. */
const ROUND = Array.from({ length: ROUND_LEAD + ROUND_BEATS }, (_, i) => ({
  t: i * ROUND_BEAT_SECONDS,
  string: 0,
  fret: roundNote(i - ROUND_LEAD).fret,
}));
/** What he plays by himself, for `window.people`: their length in seconds, and the length of one beat in them. */
export const PIECES = [
  { title: "Demo riff", seconds: STEPS * EIGHTH_SECONDS, beat: 2 * EIGHTH_SECONDS },
  { title: "Rhythm round", seconds: ROUND.length * ROUND_BEAT_SECONDS, beat: ROUND_BEAT_SECONDS },
] as const;
export const NOTES = [riff, ROUND];
export const PERIODS = [STEPS * EIGHTH_SECONDS, undefined];
/** Works out a piece from its notes. The page does not: it takes the grips found once from grips.json, so that every browser shows the same hand. */
export const work = (k: number, grip: Parameters<typeof arrange>[1]): Part => arrange(NOTES[k]!, grip, PERIODS[k]);
const written = (k: number): Part => ({
  notes: fingered(NOTES[k]!, PERIODS[k]),
  holds: (grips.pieces[k] ?? []).map(unpackHold),
  period: PERIODS[k],
});

/** A note played by hand reaches him this long before the pick crosses the string. */
const LATE = 0.07;
/** After this long without a note the fingers come off the strings. */
const RELEASE = 2.4;
/** Played by hand, he is told of a note as we hear it, and hurries: no part of the hand faster than this, metres a second. */
const FASTEST = 1.5;

/** The hands as one row of numbers, the turn of the wrist aside: the wrist, the elbow, the pads, the pick and the rest. */
const PICK = 18,
  SIZE = 44;
function row(h: Hands, out: Float64Array): Float64Array {
  h.wrist.toArray(out, 0);
  h.elbow.toArray(out, 3);
  h.pads.forEach((p, k) => p.toArray(out, 6 + 3 * k));
  h.pick.toArray(out, PICK);
  out[21] = h.over;
  h.curls.forEach((c, k) => out.set(c, 22 + 3 * k));
  out.set(h.thumb, 34);
  out.set(h.down, 39);
  out[43] = h.between;
  return out;
}
function unrow(v: Float64Array, h: Hands): void {
  h.wrist.fromArray(v, 0);
  h.elbow.fromArray(v, 3);
  h.pads.forEach((p, k) => p.fromArray(v, 6 + 3 * k));
  h.pick.fromArray(v, PICK);
  h.over = v[21]!;
  h.curls.forEach((c, k) => c.forEach((_, j) => (c[j] = v[22 + 3 * k + j]!)));
  h.thumb.forEach((_, k) => (h.thumb[k] = v[34 + k]!));
  h.down.forEach((_, k) => (h.down[k] = THREE.MathUtils.clamp(v[39 + k]!, 0, 1)));
  h.between = THREE.MathUtils.clamp(v[43]!, 0, 1);
}
const BODY = ["nod", "sway", "look", "going"] as const;
/** Seconds the hand takes round the end of the neck, when no note tells. */
const ROUND_THE_NECK = 0.8;
const bump = (t: number, from: number, up: number, down: number, to: number) =>
  smooth((t - from) / (up - from)) * (1 - smooth((t - down) / (to - down)));
/** Where along the strings the pick plays, from the app's Pluck control. */
const pickX = (pluck: number) => THREE.MathUtils.lerp(-1.7, 0.4, pluck);

/** 1 just before and while the hand goes to a new place. */
function travelling(part: Part, t: number): number {
  const turn = part.period ? Math.floor(t / part.period) : 0;
  let look = 0;
  for (const k of part.period ? [turn - 1, turn, turn + 1] : [0])
    part.holds.forEach((hold, i) => {
      const before = part.holds[i - 1] ?? (part.period ? part.holds[part.holds.length - 1] : undefined);
      if (!before || Math.abs(before.position - hold.position) < 1) return;
      const at = hold.t + k * (part.period ?? 0);
      look = Math.max(look, bump(t, at - 0.75, at - 0.3, at + 0.1, at + 0.75));
    });
  return look;
}

export function createStagehand(guitarist: ReturnType<typeof createGuitarist>) {
  const { grip, rest } = guitarist;
  const demo = written(0),
    round = written(1);
  const piece = (k: number): Part => (k === 1 ? round : demo);
  const goal = blankHands(rest),
    past = blankHands(rest),
    shown = blankHands(rest);
  const body: Body = { nod: 0, sway: 0, look: 0.3, breath: 0.5, going: 0, life: 0 };
  let loop: Part = demo;
  let part: Part = { notes: [], holds: [] };
  let strokes = 0,
    taken = -10;
  let last = -10,
    moved = -10;
  /** The plan has changed since the last picture. */
  let turned = false;

  const now = () => performance.now() / 1000;
  /** What the fretting hand is doing, or was asked to do last; nothing once it has let go. */
  const holding = (): Hold | undefined => part.holds.filter((h) => h.pressed.length).pop();
  /** The grip he is in or on the way to, whatever is planned after it. */
  const current = (): Hold | undefined => part.holds.filter((h) => h.t - EARLY <= now()).pop() ?? part.holds[0];
  const heard = (next: Part) => {
    const was = holding()?.position;
    const hold = next.holds[next.holds.length - 1];
    if (hold?.pressed.length) next.holds.push({ ...hold, t: hold.t + RELEASE, pressed: [], grip: grip([], hold.position, hold.string, hold.grip) });
    part = next;
    if (was !== holding()?.position) moved = now();
    last = now();
    turned = true;
  };

  /** He hears a note played by hand no sooner than we do: from `from` he sets off at once, and is there as soon as he can. */
  function hurry(from: Hold | undefined, to: Hold | undefined): void {
    if (!from || !to || from === to) return;
    to.way = (from.grip.over === to.grip.over ? 0.75 : 0.95) * travel(from.grip, to.grip);
    to.t = Math.max(to.t, now() + EARLY + to.way);
  }

  const hands = new Glide(SIZE),
    twist = new Glide(3),
    stance = new Glide(BODY.length);
  const next = new Float64Array(SIZE),
    before = new Float64Array(SIZE);
  const shownTurn = new THREE.Quaternion(),
    delta = new THREE.Quaternion(),
    axis = new THREE.Vector3();
  /** The turn from `a` to `b` as an axis whose length is the angle. */
  const between = (a: THREE.Quaternion, b: THREE.Quaternion) => {
    delta.copy(b).multiply(shownTurn.copy(a).invert());
    if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
    const sine = Math.hypot(delta.x, delta.y, delta.z);
    return axis.set(delta.x, delta.y, delta.z).multiplyScalar(sine > 1e-9 ? (2 * Math.atan2(sine, delta.w)) / sine : 2);
  };
  let pace = 1;
  /** The way round the neck when a new plan has the hand on the other side of it, and how long it is on that way. */
  let way: { from: Grip; age: number } | undefined;
  const led = (plan: (t: number, out: Hands) => void, t: number, age: number, out: Hands) => {
    plan(t, out);
    if (!way || age >= ROUND_THE_NECK) return;
    onTheWay(way.from, asGrip(out), Math.max(0, age) / ROUND_THE_NECK, out);
    out.down.fill(0);
  };
  /**
   * Shows the hands of `plan` at `t`. After a change of plan they come to it at `slow` (1/seconds), or as fast as the way allows when
   * that is not given: he is then late already.
   */
  function follow(plan: (t: number, out: Hands) => void, t: number, dt: number, slow?: number): void {
    if (!(dt > 0)) {
      way = undefined;
      plan(t, goal);
      row(goal, next);
      hands.jump(next);
      twist.jump([0, 0, 0]);
      unrow(hands.now, shown);
      shown.turn.copy(goal.turn);
      shown.high = goal.high;
      turned = false;
      return;
    }
    if (turned) {
      plan(t - dt, past);
      if (past.high !== shown.high) way = { from: asGrip(shown), age: -dt };
      else if (way && way.from.over === past.high) way = undefined;
    }
    if (way && (way.age += dt) - dt >= ROUND_THE_NECK) way = undefined;
    led(plan, t, way?.age ?? 0, goal);
    row(goal, next);
    led(plan, t - dt, (way?.age ?? 0) - dt, past);
    row(past, before);
    if (turned) {
      const far = Math.max(shown.wrist.distanceTo(past.wrist), ...shown.pads.map((p, k) => p.distanceTo(past.pads[k]!)));
      pace = slow ?? Math.min(30, FASTEST / (0.368 * Math.max(far, 1e-3)));
    }
    // a pick is light, and has to be there when the string sounds
    hands.step(next, before, dt, turned, (i) => (i >= PICK && i < PICK + 4 ? pace * 2 : pace));
    // the turn of the wrist: what it is away from the plan, as an angle about an axis, fades in the same way
    if (turned) twist.now.set(between(past.turn, shown.turn).toArray());
    twist.step([0, 0, 0], [0, 0, 0], dt, turned, () => pace);
    unrow(hands.now, shown);
    shown.high = goal.high;
    // a finger holds on to its string only when the hand is there: until then its joints glide with the rest
    const away = Math.max(shown.wrist.distanceTo(goal.wrist), ...shown.pads.map((p, k) => (goal.down[k] ? p.distanceTo(goal.pads[k]!) : 0)));
    const there = 1 - THREE.MathUtils.smoothstep(away, 0.0005, 0.012);
    shown.down.forEach((d, k) => (shown.down[k] = d * there));
    axis.fromArray(twist.now);
    const angle = axis.length();
    shown.turn.setFromAxisAngle(angle > 1e-9 ? axis.divideScalar(angle) : axis.set(1, 0, 0), angle).multiply(goal.turn);
    turned = false;
  }
  /** The same for his body: `plan` gives nod, sway, look and whether he plays. */
  function carry(plan: (t: number) => number[], t: number, dt: number, change: boolean, rate: (i: number) => number): void {
    stance.step(plan(t), plan(t - dt), dt, change, rate);
    BODY.forEach((key, i) => (body[key] = stance.now[i]!));
  }

  function pose(life: number): Record<string, number> {
    body.life = life;
    body.breath = 0.5 + 0.5 * Math.sin((life * Math.PI * 2) / 4.2);
    guitarist.apply(shown, body);
    return guitarist.contacts(shown);
  }

  let playing: Part | undefined,
    reached = 0;
  /** The part `song` seconds into it, with the body that goes with it. */
  function perform(song: Part, t: number, beatSeconds: number, pluck: number, life: number, dt: number) {
    // another part, or another place in this one
    const change = song !== playing || Math.abs(t - reached - dt) > 0.15;
    reached = t;
    turned ||= change;
    playing = song;
    follow((at, out) => handsAt(song, at, pickX(pluck), rest, out), t, dt, 13);
    const moves = (at: number) => {
      const beat = at / beatSeconds,
        phase = beat - Math.floor(beat);
      return [
        (0.8 - 0.2 * Math.cos(Math.PI * beat)) * Math.exp(-((Math.min(phase, 1 - phase) / 0.22) ** 2)),
        Math.sin((Math.PI * beat) / 4),
        Math.max(travelling(song, at), 0.42 + 0.36 * Math.sin((at * Math.PI * 2) / 9.44)),
        1,
      ];
    };
    carry(moves, t, dt, change, () => 4.5);
    return pose(life);
  }

  return {
    loopSeconds: 1,
    /** Whether the player has strummed or picked by hand a moment ago: in the round his hands then show that. */
    get byHand() {
      return now() - taken < RELEASE;
    },
    /** A recorded loop is about to repeat. */
    looped(notes: readonly { time: number; string: number; fret: number }[], seconds: number) {
      this.loopSeconds = Math.max(0.35, seconds);
      loop = arrange(
        notes.map((n) => ({ t: n.time % this.loopSeconds, string: n.string, fret: n.fret })),
        grip,
        this.loopSeconds,
      );
    },
    /** One string was plucked by hand or by the rhythm round. */
    played(string: number, fret: number) {
      taken = now();
      const hold = current(),
        on = hold?.pressed.length ? hold : undefined;
      const note = part.notes.filter((n) => n.finger >= 0).pop();
      const t = now() + LATE;
      const next = arrange([{ t, string, fret }], grip, undefined, { note: on && note, hold: on, strokes: ++strokes });
      // the last notes stay, for the way from them
      next.notes.unshift(...part.notes.slice(-3));
      hurry(hold, next.holds[next.holds.length - 1]);
      if (hold) next.holds.unshift(hold);
      heard(next);
    },
    /** A chord was strummed: the whole shape at once, the strings `spread` seconds apart. */
    strummed(frets: readonly number[], spread: number) {
      taken = now();
      const from = current(),
        next = chordNotes(frets, now() + LATE + 0.03, spread, grip, from);
      hurry(from, next.holds[next.holds.length - 1]);
      heard(next);
    },
    /** A finger slides along its string. */
    slid(string: number, fret: number) {
      const hold = holding(),
        pressed = hold?.pressed.find((p) => p.string === string);
      if (!hold || !pressed) return;
      const to = Math.max(0.6, fret),
        t = now(),
        position = Math.max(1, hold.position + to - pressed.fret),
        press = [{ finger: pressed.finger, string, fret: to }];
      const next = { ...hold, position, pressed: press, grip: grip(press, position, string, hold.grip) },
        release = { ...next, t: t + RELEASE, pressed: [], grip: grip([], position, string, next.grip) };
      const start = part.holds[0]!;
      // past the end of the neck the thumb comes round it, which takes a way of its own and a moment
      if (next.grip.over !== hold.grip.over)
        part.holds = [{ ...hold, t: t - 1 }, { ...next, t: t + ROUND_THE_NECK, way: ROUND_THE_NECK - EARLY }, release];
      else if (start.grip.over !== next.grip.over && hold.t > t) part.holds = [start, next, release];
      else part.holds = [{ ...next, t: Math.min(hold.t, t) }, release];
      taken = now();
      last = now();
      turned = true;
    },
    /** How strongly each string still swings `t` seconds into piece `k`. */
    strings(k: number, t: number) {
      const levels: Record<string, number> = {};
      const { notes, period } = piece(k);
      // what was played a turn ago is still on the string
      for (let turn = period ? -1 : 0; turn <= (period ? Math.floor(t / period) : 0); turn++) {
        if (period && turn < Math.floor(t / period) - 1) continue;
        for (const n of notes) {
          const age = t - n.t - turn * (period ?? 0);
          if (age < 0 || (period && n.t + turn * period < 0)) continue;
          levels["string" + n.string] = 0.25 * Math.exp(-age / 0.6);
        }
      }
      return levels;
    },
    /** Piece `k` at its second `t`, as `window.people` holds it. */
    song(k: number, t: number, pluck: number, life: number, dt: number): Record<string, number> {
      return perform(piece(k), t, PIECES[k]!.beat, pluck, life, dt);
    },
    /** The recorded loop at its second `t`. */
    looping(t: number, pluck: number, life: number, dt: number): Record<string, number> {
      return perform(loop, t, PIECES[0].beat, pluck, life, dt);
    },
    /** Played by hand, or at rest. */
    live(time: number, pluck: number, dt: number, vibrato: boolean): Record<string, number> {
      const stopped = !!playing;
      turned ||= stopped;
      playing = undefined;
      // the music has stopped, and what he played by hand is long over: he rests
      if (stopped && now() - last > RELEASE) part = { notes: [], holds: [] };
      const plan = (t: number, out: Hands) => {
        handsAt(part, t, pickX(pluck), rest, out);
        if (vibrato) for (const p of [...out.pads, out.wrist]) p.x += 0.0025 * Math.sin(t * 33);
      };
      const t = now();
      // nothing hurries him when the music stops
      follow(plan, t, dt, stopped && t - last > 0.1 ? 8 : undefined);
      const since = t - last - LATE;
      const moves = [
        since > 0 && since < 0.4 ? Math.sin((Math.PI * since) / 0.4) * 0.8 : 0,
        0.5 * Math.sin(time * 0.8),
        Math.max(bump(t - moved, -0.01, 0.15, 0.9, 1.6), t - last < 1.2 ? 0.7 : 0.15 + 0.2 * Math.sin(time * 0.6)),
        t - last < 2 ? 1 : 0,
      ];
      // these goals step, so he follows them like a spring all the time, not only after a change
      carry(
        () => moves,
        t,
        dt,
        true,
        (i) => (i === 0 ? 16 : 6),
      );
      return pose(time);
    },
  };
}
export type Stagehand = ReturnType<typeof createStagehand>;
