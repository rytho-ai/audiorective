/** The two pieces, in beats, and their plan in seconds: what each finger does and when the audio hears it. */
import { sliceExpression, type NoteExpression } from "@audiorective/midi";
import { fingering, type Fingered, type Note } from "./fingering";

export interface Piece {
  id: string;
  title: string;
  bpm: number;
  beats: number;
  /** In beats. */
  notes: Note[];
}

/** Late sixteenths, as the arrangement swings them. */
const swing = (b: number) => {
  const q = Math.round((b % 1) * 4);
  return q === 1 || q === 3 ? b + 0.075 : b;
};

/** The bass part of "When the Saints Go Marching In", F major, as arranged for the band (chords: beat, length, root). */
function saints(): Piece {
  const chords: [number, number, number][] = [
    [4, 4, 29],
    [8, 4, 38],
    [12, 2, 33],
    [14, 2, 38],
    [16, 2, 31],
    [18, 2, 36],
    [20, 4, 29],
    [24, 2, 34],
    [26, 2, 34],
    [28, 2, 36],
    [30, 1, 31],
    [31, 1, 36],
    [32, 6, 29],
  ];
  const list: [number, number, number, number][] = [];
  chords.forEach(([b, l, root], i) => {
    const next = chords[i + 1]?.[2] ?? root;
    const up = root + (root < 34 ? 12 : 0);
    if (b >= 32) list.push([b, root, 1.6, 0.85]);
    else if (l === 4)
      list.push(
        [b, root, 1.2, 0.85],
        [b + 1.5, root, 0.3, 0.5],
        [b + 1.75, up, 0.5, 0.62],
        [b + 2.5, root, 0.8, 0.78],
        [b + 3.5, next + (next > root ? -1 : 1), 0.42, 0.6],
      );
    else if (l === 2) {
      list.push([b, root, b === 26 ? 0.5 : 1.1, 0.82]);
      if (b !== 26) list.push([b + 1.5, next + (next > root ? -2 : 2), 0.42, 0.6]);
    } else list.push([b, root, 0.9, 0.8]);
  });
  // the count-in bar of the band is silent for the bass, so this part starts one bar earlier
  return {
    id: "saints",
    title: "When the Saints",
    bpm: 92,
    beats: 34,
    notes: list.map(([b, midi, length, velocity]) => ({ at: swing(b) - 3, midi, length, velocity })),
  };
}

/** A slow soul line in D minor: slides into the root, hammered thirds, muted ghost notes. */
function lantern(): Piece {
  const n = (at: number, midi: number, length: number, velocity: number, extra: Partial<Note> = {}): Note => ({
    at: swing(at) + 1,
    midi,
    length,
    velocity,
    ...extra,
  });
  return {
    id: "lantern",
    title: "Slow Lantern",
    bpm: 70,
    beats: 33,
    notes: [
      // Dm
      n(0, 38, 1.4, 0.82),
      n(1.5, 38, 0.2, 0.13),
      n(1.75, 45, 0.45, 0.6),
      n(2.5, 48, 0.6, 0.66),
      n(3.25, 50, 0.7, 0.72, { slide: true }),
      // G
      n(4, 43, 1.4, 0.8),
      n(5.5, 43, 0.2, 0.14),
      n(5.75, 41, 0.4, 0.55),
      n(6.25, 43, 0.3, 0.6, { hammer: true }),
      n(7, 47, 0.8, 0.62),
      // Bb
      n(8, 34, 1.4, 0.84),
      n(9.5, 41, 0.45, 0.6),
      n(10, 46, 0.9, 0.7),
      n(11, 41, 0.2, 0.15),
      n(11.5, 43, 0.45, 0.6),
      // A, then a slide up to the fifth
      n(12, 33, 1.5, 0.84),
      n(13.75, 40, 0.5, 0.58),
      n(14.5, 43, 0.45, 0.62),
      n(15, 45, 0.8, 0.7, { slide: true }),
      // Dm, the line opens
      n(16, 38, 0.9, 0.84),
      n(17, 41, 0.45, 0.62),
      n(17.5, 43, 0.2, 0.55, { hammer: true }),
      n(17.75, 45, 0.7, 0.68),
      n(18.75, 45, 0.2, 0.13),
      n(19, 48, 0.4, 0.66),
      n(19.5, 50, 1.4, 0.74, { slide: true }),
      // G
      n(21, 43, 0.9, 0.76),
      n(22, 45, 0.45, 0.6),
      n(22.5, 47, 0.45, 0.66, { hammer: true }),
      n(23.25, 50, 0.6, 0.6),
      // Bb, A
      n(24, 46, 1.2, 0.78),
      n(25.5, 41, 0.45, 0.6),
      n(26, 34, 1.6, 0.76),
      n(28, 33, 1.2, 0.8),
      n(29.5, 33, 0.2, 0.14),
      n(29.75, 40, 0.4, 0.55),
      n(30.5, 36, 0.45, 0.62),
      // home
      n(31, 38, 0.4, 0.66),
      n(31.5, 38, 0.2, 0.14),
    ].concat([n(32, 38, 2.2, 0.72)]),
  };
}

export const PIECES: readonly Piece[] = [saints(), lantern()];

/** How long before a slid note arrives the sounding pitch and the finger start to move, seconds. */
export const SLIDE_LEAD = 0.135;

export interface Planned extends Note, Fingered {
  /** Seconds: when the note sounds (a slide: when it arrives). */
  at: number;
  /** Seconds: when its pitch begins to sound (earlier than `at` for a slide). */
  on: number;
  /** Seconds: when the string is damped, or just after a slid or hammered note has taken it over. */
  end: number;
  /** Seconds: when the audible string is let go (a legato note after it keeps the same string ringing). */
  off: number;
}

export interface Plan {
  piece: Piece;
  bpm: number;
  duration: number;
  notes: Planned[];
}

/** Seconds a fretting fingertip is on its fret before the note sounds. */
export const EARLY = 0.022;
/** Seconds a slid finger travels. */
export const SLIDE_TIME = SLIDE_LEAD - EARLY;
/** How far it has come, both 0 to 1. The picture and the pitch follow the same curve. */
export const travel = (u: number) => {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
};
/** When the fretting hand leaves note `k - 1` for note `k`. */
export function departs(notes: readonly Planned[], k: number): number {
  const n = notes[k]!;
  if (n.slide) return n.at - SLIDE_LEAD;
  return Math.max(notes[k - 1]!.at + 0.006, n.at - EARLY - (n.position !== notes[k - 1]!.position ? 0.22 : 0.14));
}

export function plan(piece: Piece, bpm = piece.bpm): Plan {
  const s = 60 / bpm;
  const timed = piece.notes.map((n) => ({ ...n, at: n.at * s, length: n.length * s }));
  const hands = fingering(timed);
  // a slide leaves early, but never before the note it leaves has sounded a little
  const on = (n: Note, i: number) => (n.slide ? Math.max(n.at - SLIDE_LEAD, (timed[i - 1]?.at ?? 0) + 0.02) : n.at);
  const notes: Planned[] = timed.map((n, i) => ({ ...n, ...hands[i]!, on: Math.min(n.at, on(n, i)), end: 0, off: 0 }));
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    const next = notes[i + 1];
    // a slid or hammered successor takes the string over while it rings
    if (next && (next.slide || next.hammer)) n.end = next.on + 0.04;
    else n.end = Math.min(n.at + n.length, next ? next.on - 0.022 : Infinity);
    n.end = Math.max(n.end, n.on + 0.015);
  }
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i]!;
    const next = notes[i + 1];
    n.off = next && (next.slide || next.hammer) ? next.off : n.end;
  }
  return { piece, bpm, duration: (piece.beats + 1) * s, notes };
}

/** One pluck, with all that the fretting hand does to the string while it rings: what the instrument plays. */
export interface Stroke {
  string: number;
  midi: number;
  velocity: number;
  /** Seconds. */
  on: number;
  end: number;
  /** The slides and hammer-ons after the pluck, as cents above `midi`; times are seconds from `on`. */
  expression?: NoteExpression;
}

const STEPS = 12;
/** A slid or hammered note is no new note: a second note-on would pluck the string again. It bends the pitch of the note that rings. */
export function strokes(plan: Plan): Stroke[] {
  const out: (Stroke & { bend: { time: number; value: number }[] })[] = [];
  plan.notes.forEach((n, i) => {
    const s = out.at(-1);
    if (!s || !(n.slide || n.hammer)) {
      out.push({ string: n.string, midi: n.midi, velocity: n.velocity, on: n.on, end: n.end, bend: [] });
      return;
    }
    const start = n.on - s.on,
      from = s.bend.at(-1)?.value ?? 0,
      to = 100 * (n.midi - s.midi);
    if (n.slide) {
      const time = Math.min(SLIDE_TIME, (plan.notes[i + 1]?.on ?? Infinity) - n.on - 1e-4);
      for (let k = 0; k <= STEPS; k++) s.bend.push({ time: start + (time * k) / STEPS, value: from + (to - from) * travel(k / STEPS) });
    } else s.bend.push({ time: start - 1e-5, value: from }, { time: start, value: to });
    s.end = n.end;
  });
  return out.map(({ bend, ...s }) => ({ ...s, expression: bend.length ? sliceExpression({ pitch: bend }, 0, s.end - s.on) : undefined }));
}
