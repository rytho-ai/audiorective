/**
 * Marks that change how a piece is played, not how a note sounds: the sustain pedal, the fermata and the tempo words
 * (rit., accel., a tempo). They change nothing in the written notes or the written tempo: each answers with `PlaybackEvent`s,
 * and `playedTempo` and `controllerPoints` turn those into the tempo steps and pedal moves a playback copy plays.
 */
import { defineMark, type MarkDefinition, type PlaybackEvent } from "./marks";

/** The controller number of the sustain pedal. */
export const SUSTAIN_CONTROLLER = 64;
/** How far into the future a retaken pedal comes down again after it lifts, in beats: long enough to clear the old notes, short enough to be one gesture. */
export const PEDAL_LIFT_BEATS = 1 / 32;
/** A fermata holds its note about this many times its written length. */
export const FERMATA_HOLD = 1.8;
/** A `rit.` slows to this fraction of the tempo in force by default. */
export const RIT_TARGET = 0.8;
/** An `accel.` speeds up to this multiple of the tempo in force by default. */
export const ACCEL_TARGET = 1.25;

const range = (c: { notes: readonly { id: string; start: number; duration: number }[] }, from: string, to: string) => {
  const a = c.notes.find((n) => n.id === from);
  const b = c.notes.find((n) => n.id === to);
  return a && b ? { start: Math.min(a.start, b.start), end: Math.max(a.start + a.duration, b.start + b.duration) } : undefined;
};

/**
 * The sustain pedal over a range of notes: down at the first note's start, up at the end of the last. `retakes` are beats after the
 * pedal goes down at which it lifts and comes down again (a pedal change on a new harmony).
 */
export const pedal = defineMark<{ retakes?: unknown[] }>({
  id: "pedal",
  attachTo: "range",
  data: {
    type: "object",
    properties: {
      retakes: {
        type: "array",
        description: "Beats after the pedal goes down at which it lifts and comes down again, such as [4, 8]. Each must fall inside the range.",
      },
    },
  },
  check: (d) =>
    d.retakes && !d.retakes.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)
      ? '"retakes" must be a list of beats above 0, such as [4, 8]'
      : null,
  playback: (c) =>
    c.instances.flatMap((inst): PlaybackEvent[] => {
      const r = inst.to === undefined ? undefined : range(c, inst.note, inst.to);
      if (!r) return [];
      const events: PlaybackEvent[] = [{ kind: "controller", beat: r.start, controller: SUSTAIN_CONTROLLER, value: 127 }];
      for (const t of ((inst.data.retakes as number[] | undefined) ?? []).filter((x) => r.start + x < r.end - 1e-9).sort((a, b) => a - b)) {
        events.push({ kind: "controller", beat: r.start + t, controller: SUSTAIN_CONTROLLER, value: 0 });
        events.push({ kind: "controller", beat: r.start + t + PEDAL_LIFT_BEATS, controller: SUSTAIN_CONTROLLER, value: 127 });
      }
      events.push({ kind: "controller", beat: r.end, controller: SUSTAIN_CONTROLLER, value: 0 });
      return events;
    }),
  describe: (d) => (d.retakes?.length ? `pedal (retake at ${d.retakes.join(", ")})` : "pedal"),
});

/**
 * A fermata on a note: the note, and everything sounding with it in every part, is held. `hold` is how many times its written
 * length the note lasts (default 1.8); the playback tempo dips over the note and the written tempo is untouched.
 */
export const fermata = defineMark<{ hold?: number }>({
  id: "fermata",
  attachTo: "note",
  data: {
    type: "object",
    properties: {
      hold: { type: "number", minimum: 1.05, maximum: 4, description: `How many times its written length the note lasts. Default ${FERMATA_HOLD}.` },
    },
  },
  playback: (c) =>
    c.instances.flatMap((inst): PlaybackEvent[] => {
      const note = c.notes.find((n) => n.id === inst.note);
      return note ? [{ kind: "tempo-dip", from: note.start, to: note.start + note.duration, factor: 1 / (inst.data.hold ?? FERMATA_HOLD) }] : [];
    }),
  describe: (d) => (d.hold ? `fermata (x${d.hold})` : "fermata"),
});

const target = (what: "slower" | "faster", fallback: number) =>
  ({
    type: "number",
    minimum: what === "slower" ? 0.25 : 1.05,
    maximum: what === "slower" ? 0.95 : 4,
    description: `The tempo the range ends at, as a multiple of the tempo in force where it starts, ${what} than 1. Default ${fallback}.`,
  }) as const;

/** A ritardando over a range: the tempo slows in a straight line to `target` times the tempo in force at the first note, and stays there until `atempo` or a written tempo change. */
export const rit = defineMark<{ target?: number }>({
  id: "rit",
  attachTo: "range",
  data: { type: "object", properties: { target: target("slower", RIT_TARGET) } },
  playback: (c) =>
    c.instances.flatMap((inst): PlaybackEvent[] => {
      const r = inst.to === undefined ? undefined : range(c, inst.note, inst.to);
      return r ? [{ kind: "tempo-ramp", from: r.start, to: r.end, factor: inst.data.target ?? RIT_TARGET }] : [];
    }),
  describe: (d) => `rit.${d.target ? ` to ${Math.round(d.target * 100)}%` : ""}`,
});

/** An accelerando over a range: like `rit`, but the tempo speeds up to `target` times the tempo in force (default 1.25). */
export const accel = defineMark<{ target?: number }>({
  id: "accel",
  attachTo: "range",
  data: { type: "object", properties: { target: target("faster", ACCEL_TARGET) } },
  playback: (c) =>
    c.instances.flatMap((inst): PlaybackEvent[] => {
      const r = inst.to === undefined ? undefined : range(c, inst.note, inst.to);
      return r ? [{ kind: "tempo-ramp", from: r.start, to: r.end, factor: inst.data.target ?? ACCEL_TARGET }] : [];
    }),
  describe: (d) => `accel.${d.target ? ` to ${Math.round(d.target * 100)}%` : ""}`,
});

/** "A tempo" on a note: from that note on the tempo is the last written tempo again, undoing a `rit.` or `accel.`. */
export const aTempo = defineMark<Record<string, never>>({
  id: "atempo",
  attachTo: "note",
  data: { type: "object" },
  playback: (c) =>
    c.instances.flatMap((inst): PlaybackEvent[] => {
      const note = c.notes.find((n) => n.id === inst.note);
      return note ? [{ kind: "tempo-reset", beat: note.start }] : [];
    }),
  describe: () => "a tempo",
});

export const performanceMarks: readonly MarkDefinition[] = [pedal, fermata, rit, accel, aTempo];
