/**
 * The parts the studio plays by itself: the demo riff, a recorded loop and the rhythm round.
 * One `Clock` hands out the times; this file only decides which string is plucked on each. No DOM.
 */
import { cell, readonlyCell, type ReadonlyCell } from "@audiorective/core";
import { Clock, type ClockOptions, type SchedulerWindow } from "@audiorective/clock";
import { riff } from "./music";

/** One plucked string, `when` in AudioContext seconds. */
export interface PlayedNote {
  string: number;
  fret: number;
  velocity: number;
  when: number;
  /** The finger slides to this fret later in the note. */
  bend?: { fret: number; when: number };
  /** The chord the rhythm round asks for from this note on. */
  chord?: string;
}
/** A recorded note, `time` in seconds from the start of the loop. */
export interface LoopNote {
  time: number;
  string: number;
  fret: number;
  velocity: number;
}
export type PlayerMode = "idle" | "demo" | "loop" | "round";

interface Strings {
  pluck(string: number, fret: number, velocity: number, when?: number): void;
  pitch(string: number, fret: number, when?: number): void;
}

/** Beats the rhythm round scores, after a two-beat lead-in. */
export const ROUND_BEATS = 16;
const ROUND = [
  { chord: "Em", fret: 0 },
  { chord: "C", fret: 8 },
  { chord: "G", fret: 3 },
  { chord: "D", fret: 10 },
];
export const EIGHTH_SECONDS = 0.295;
export const ROUND_BEAT_SECONDS = 0.65;
/** The round counts itself in with this many beats before beat 0. */
export const ROUND_LEAD = 2;
const SHORTEST_LOOP = 0.35;

/** The bass note the round plays on `beat`, from `-ROUND_LEAD`: the chord the player is asked to strum and its fret on the low string. */
export function roundNote(beat: number): { chord: string; fret: number } {
  return ROUND[Math.max(0, Math.floor(beat / 4))]!;
}

/** The note of the demo riff on its eighth note `step`; `bend` is the fret it slides to, `BEND_AFTER` seconds later. */
export function demoNote(step: number): { string: number; fret: number; velocity: number; bend?: number } {
  // Move low frets to the same pitch one string down, in view of the studio camera.
  let [string, fret] = riff[step % riff.length];
  if (string > 0 && fret > 0 && fret < 5) {
    fret += string === 4 ? 4 : 5;
    string--;
  }
  return { string, fret, velocity: step % 8 === 0 ? 0.92 : step % 2 ? 0.54 : 0.72, bend: step % 16 === 12 ? fret + 1 : undefined };
}
export const BEND_AFTER = 0.115;

export class StudioPlayer {
  readonly mode: ReadonlyCell<PlayerMode>;
  /** Told about every note as it is queued, ahead of its `when`. */
  onNote?: (note: PlayedNote) => void;
  private readonly _mode = cell<PlayerMode>("idle");
  private readonly clock: Clock;
  private readonly strings: Strings;
  private part: (window: SchedulerWindow) => void = () => {};

  constructor(context: NonNullable<ClockOptions<{}>["context"]>, strings: Strings, options: Pick<ClockOptions<{}>, "tickSource"> = {}) {
    this.mode = readonlyCell(this._mode);
    this.strings = strings;
    this.clock = new Clock({ context, ...options });
    this.clock.attach({ schedule: (window) => this.part(window) });
  }

  demo(): void {
    this.begin("demo", 30 / EIGHTH_SECONDS, 0, (window) => {
      for (const { when, bar, pulse, pulses } of this.clock.clicks(window, { pulse: 0.5 })) {
        const { string, fret, velocity, bend } = demoNote(bar * pulses + pulse);
        this.play({ string, fret, velocity, when, bend: bend === undefined ? undefined : { fret: bend, when: when + BEND_AFTER } });
      }
    });
  }

  /** Repeats `notes` every `seconds`. One beat is one pass, so a note's place in the loop is a fraction of a beat. */
  loop(notes: readonly LoopNote[], seconds: number): void {
    const length = Math.max(SHORTEST_LOOP, seconds);
    const takes = notes.map((note) => ({ ...note, at: note.time / length }));
    this.begin("loop", 60 / length, 0, ({ beat }) => {
      for (const { at, string, fret, velocity } of takes)
        for (let pass = Math.max(0, Math.floor(beat.start - at)); pass + at < beat.end; pass++)
          if (pass + at >= beat.start) this.play({ string, fret, velocity, when: this.clock.timeline.beatToTime(pass + at) });
    });
  }

  /** Plays the bass note of each beat, from two beats before beat 0. */
  round(): void {
    this.begin("round", 60 / ROUND_BEAT_SECONDS, -ROUND_LEAD, (window) => {
      for (const { beat, when } of this.clock.clicks(window)) {
        if (beat >= ROUND_BEATS) return;
        const { chord, fret } = roundNote(beat);
        this.play({ string: 0, fret, velocity: 0.45, when, chord });
      }
    });
  }

  /** The beat that sounds at an AudioContext time. */
  beatAt(time: number): number {
    return this.clock.timeline.timeToBeat(time);
  }

  /** Stops handing out notes. The caller mutes the strings, which also drops the ones already queued. */
  stop(): void {
    this.clock.stop();
    this._mode.value = "idle";
  }

  dispose(): void {
    this.clock.dispose();
  }

  private begin(mode: PlayerMode, bpm: number, beat: number, part: (window: SchedulerWindow) => void): void {
    this.clock.stop();
    this.part = part;
    this.clock.bpm.value = bpm;
    this.clock.start(undefined, beat);
    this._mode.value = mode;
  }

  private play(note: PlayedNote): void {
    this.strings.pluck(note.string, note.fret, note.velocity, note.when);
    if (note.bend) this.strings.pitch(note.string, note.bend.fret, note.bend.when);
    this.onNote?.(note);
  }
}
