/**
 * Tells the guitarist what to do: in the demo and a recorded loop from the part itself, so that he moves before each note;
 * played by hand from what was just played, eased.
 */
import * as THREE from "three";
import type { Body, createGuitarist } from "./guitarist";
import { demoNote, EIGHTH_SECONDS } from "./player";
import { arrange, blankHands, chordNotes, EARLY, handsAt, smooth, type Hold, type Part } from "./score";

const STEPS = 32;
/** The demo riff, the first piece: it repeats every four bars. */
const riff = Array.from({ length: STEPS }, (_, i) => {
  const { string, fret, bend } = demoNote(i);
  return { t: i * EIGHTH_SECONDS, string, fret, bend };
});
const BEAT = 2 * EIGHTH_SECONDS;
/** A note played by hand reaches him this long before the pick crosses the string. */
const LATE = 0.07;
/** After this long without a note the fingers come off the strings. */
const RELEASE = 2.4;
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
  const demo = arrange(riff, grip, STEPS * EIGHTH_SECONDS);
  const goal = blankHands(rest),
    shown = blankHands(rest);
  const body: Body = { nod: 0, sway: 0, look: 0.3, breath: 0.5, going: 0, life: 0 };
  let loop: Part = demo;
  let part: Part = { notes: [], holds: [] };
  let strokes = 0;
  let last = -10,
    moved = -10;
  let settle = 0;
  let started = false;

  const now = () => performance.now() / 1000;
  /** What the fretting hand is doing, or was asked to do last; nothing once it has let go. */
  const holding = (): Hold | undefined => part.holds.filter((h) => h.pressed.length).pop();
  /** The grip he is in or on the way to, whatever is planned after it. */
  const current = (): Hold | undefined => part.holds.filter((h) => h.t - EARLY <= now()).pop() ?? part.holds[0];
  const heard = (next: Part) => {
    const was = holding()?.position;
    const hold = next.holds[next.holds.length - 1];
    if (hold?.pressed.length)
      next.holds.push({ ...hold, t: hold.t + RELEASE, pressed: [], grip: grip([], Math.min(12, hold.position), hold.string, hold.grip) });
    part = next;
    if (was !== holding()?.position) moved = now();
    last = now();
  };

  /** Eases the hands toward `goal` with a time constant `tau`; 0 puts them there. */
  function follow(tau: number, dt: number) {
    const k = started && tau > 0 && dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    started = true;
    goal.pads.forEach((p, i) => shown.pads[i]!.lerp(p, k));
    shown.wrist.lerp(goal.wrist, k);
    shown.elbow.lerp(goal.elbow, k);
    shown.turn.slerp(goal.turn, k);
    goal.thumb.forEach((v, i) => (shown.thumb[i]! += (v - shown.thumb[i]!) * k));
    const quick = k === 1 ? 1 : Math.min(1, k * 2.4);
    shown.pick.lerp(goal.pick, quick);
    shown.over += (goal.over - shown.over) * Math.min(1, k * 1.5);
    shown.down = goal.down;
    shown.moving += (goal.moving - shown.moving) * k;
    shown.between = goal.between;
  }

  function pose(life: number): Record<string, number> {
    body.life = life;
    body.breath = 0.5 + 0.5 * Math.sin((life * Math.PI * 2) / 4.2);
    guitarist.apply(shown, body);
    return guitarist.contacts(shown);
  }

  return {
    loopSeconds: 1,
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
      const t = now() + LATE;
      const hold = current(),
        on = hold?.pressed.length ? hold : undefined;
      const note = part.notes.filter((n) => n.finger >= 0).pop();
      const next = arrange([{ t, string, fret }], grip, undefined, { note: on && note, hold: on, strokes: ++strokes });
      // the last notes stay, for the way from them
      next.notes.unshift(...part.notes.slice(-3));
      if (hold) next.holds.unshift(hold);
      heard(next);
    },
    /** A chord was strummed: the whole shape at once, the strings `spread` seconds apart. */
    strummed(frets: readonly number[], spread: number) {
      heard(chordNotes(frets, now() + LATE + 0.03, spread, grip, current()));
    },
    /** A finger slides along its string. */
    slid(string: number, fret: number) {
      const hold = holding(),
        pressed = hold?.pressed.find((p) => p.string === string);
      if (!hold || !pressed) return;
      const to = Math.max(0.6, fret);
      hold.position = Math.max(1, hold.position + to - pressed.fret);
      hold.pressed = [{ finger: pressed.finger, string, fret: to }];
      hold.grip = grip(hold.pressed, hold.position, string, hold.grip);
      hold.t = Math.min(hold.t, now());
      part.holds = [hold, { ...hold, t: now() + RELEASE, pressed: [], grip: grip([], Math.min(12, hold.position), string, hold.grip) }];
      last = now();
    },
    /** The frets under the fingers at a song time, for the strings that are drawn. */
    fretsAt(t: number) {
      const frets = [0, 0, 0, 0, 0, 0];
      const step = Math.floor(t / EIGHTH_SECONDS);
      for (let i = Math.max(0, step - 7); i <= step; i++) {
        const { string, fret } = demoNote(i);
        frets[string] = fret;
      }
      return frets;
    },
    /** The demo (or the loop) at song time `t`. */
    song(t: number, pluck: number, life: number, dt: number, looping = false): Record<string, number> {
      const song = looping ? loop : demo;
      handsAt(song, t, pickX(pluck), rest, goal);
      // ease in from whatever he was doing before
      settle = dt ? settle + dt : 1;
      follow(settle < 0.4 ? 0.06 : looping ? 0.012 : 0, dt);
      const beat = t / BEAT,
        phase = beat - Math.floor(beat);
      body.going = 1;
      body.nod = (0.8 - 0.2 * Math.cos(Math.PI * beat)) * Math.exp(-((Math.min(phase, 1 - phase) / 0.22) ** 2));
      body.sway = Math.sin((Math.PI * beat) / 4);
      body.look = Math.max(travelling(song, t), 0.42 + 0.36 * Math.sin((t * Math.PI * 2) / 9.44));
      return pose(life);
    },
    /** Played by hand, or at rest. */
    live(time: number, pluck: number, dt: number, vibrato: boolean): Record<string, number> {
      settle = 0;
      const t = now();
      handsAt(part, t, pickX(pluck), rest, goal);
      if (vibrato) for (const p of [...goal.pads, goal.wrist]) p.x += 0.0025 * Math.sin(time * 33);
      follow(0.035, dt);
      const ease = dt > 0 ? 1 - Math.exp(-dt * 5) : 1,
        since = t - last - LATE;
      const toward = (key: "nod" | "sway" | "look" | "going", value: number, rate = ease) => (body[key] += (value - body[key]) * rate);
      toward("going", t - last < 2 ? 1 : 0);
      toward("nod", since > 0 && since < 0.4 ? Math.sin((Math.PI * since) / 0.4) * 0.8 : 0, Math.min(1, ease * 3));
      toward("sway", 0.5 * Math.sin(time * 0.8));
      toward("look", Math.max(bump(t - moved, -0.01, 0.15, 0.9, 1.6), t - last < 1.2 ? 0.7 : 0.15 + 0.2 * Math.sin(time * 0.6)));
      return pose(time);
    },
  };
}
export type Stagehand = ReturnType<typeof createStagehand>;
