/**
 * Guitar techniques as five marks. Each one is a note mark whose sound is a pitch or gain curve that
 * daw's samplers play (pitch in cents onto the voice's detune, gain as a level multiplier). Curves of
 * several techniques on one note combine through the socket: pitch adds, gain multiplies.
 */
import { acceptsGuitarMarks, type InstrumentId } from "./instruments";
import { defineMark, type Contribution, type MarkDefinition, type MarksData, type NoteLike, type Point, type SoundContext } from "./marks";

const round = (x: number) => Math.round(x * 1000) / 1000;

/** The first note that starts after this one: the note a slide or a hammer-on leads into. */
function nextOf(notes: readonly NoteLike[], note: NoteLike): NoteLike | undefined {
  return notes.find((m) => m.start > note.start + 1e-6);
}

/** Each noted instance mapped to one contribution, by note ID. */
function perNote<D>(context: SoundContext<D>, make: (note: NoteLike, data: D) => Contribution | undefined): Map<string, Contribution> {
  const out = new Map<string, Contribution>();
  for (const inst of context.instances) {
    const note = context.notes.find((n) => n.id === inst.note);
    const c = note && make(note, inst.data);
    if (c) out.set(note.id, c);
  }
  return out;
}

/** Bend up a half (1) or whole (2) tone over about a quarter beat, then hold. */
export function bendCurve(duration: number, semitones: number): Point[] {
  const rise = round(Math.min(0.25, duration * 0.35));
  return [
    { time: 0, value: 0 },
    { time: rise, value: semitones * 100 },
    { time: round(duration), value: semitones * 100 },
  ];
}

/** Slide late in the note to the next note's pitch (up to four octaves). */
export function slideCurve(note: NoteLike, next: NoteLike): Point[] {
  const d = note.duration;
  const target = Math.max(-4800, Math.min(4800, (next.pitch - note.pitch) * 100));
  return [
    { time: 0, value: 0 },
    { time: round(d * 0.55), value: 0 },
    { time: round(d * 0.95), value: target },
    { time: round(d), value: target },
  ];
}

/** About 5.5 Hz and ±35 cents, starting a little after the attack. */
export function vibratoCurve(duration: number, beatsPerSecond: number): Point[] {
  const rate = 5.5 / beatsPerSecond; // cycles per beat
  const startAt = Math.min(0.2, duration * 0.3);
  const step = 1 / rate / 8;
  const out: Point[] = [{ time: 0, value: 0 }];
  for (let t = startAt; t <= duration + 1e-9; t += step)
    out.push({ time: round(t), value: Math.round(35 * Math.sin(2 * Math.PI * rate * (t - startAt))) });
  return out;
}

/** A palm-muted note dies away fast. */
export function palmMuteCurve(duration: number): Point[] {
  return [
    { time: 0, value: 1 },
    { time: round(Math.min(0.08, duration * 0.2)), value: 0.4 },
    { time: round(Math.min(0.3, duration * 0.6)), value: 0.08 },
    { time: round(duration), value: 0.03 },
  ];
}

/** A hammer-on or pull-off is not picked: the note it lands on starts softer. */
export function legatoLanding(duration: number): Point[] {
  return [
    { time: 0, value: 0.55 },
    { time: round(Math.min(0.15, duration * 0.4)), value: 0.85 },
    { time: round(duration), value: 1 },
  ];
}

export const bend = defineMark<{ semitones: 1 | 2 }>({
  id: "guitar.bend",
  attachTo: "note",
  data: {
    type: "object",
    properties: { semitones: { type: "integer", minimum: 1, maximum: 2, description: "Half tone (1) or whole tone (2)." } },
    required: ["semitones"],
  },
  sound: (c) => perNote(c, (n, d) => ({ pitch: bendCurve(n.duration, d.semitones) })),
  describe: (d) => (d.semitones === 1 ? "bend half tone" : "bend whole tone"),
});

export const slide = defineMark<Record<string, never>>({
  id: "guitar.slide",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) =>
    perNote(c, (n) => {
      const next = nextOf(c.notes, n);
      return next && next.start >= n.start + n.duration - 1e-6 ? { pitch: slideCurve(n, next) } : undefined;
    }),
  describe: () => "slide to next note",
});

export const legato = defineMark<Record<string, never>>({
  id: "guitar.legato",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => {
    const out = new Map<string, Contribution>();
    for (const inst of c.instances) {
      const note = c.notes.find((n) => n.id === inst.note);
      const next = note && nextOf(c.notes, note);
      if (next) out.set(next.id, { gain: legatoLanding(next.duration) });
    }
    return out;
  },
  describe: () => "hammer-on or pull-off to next note",
});

export const palmMute = defineMark<Record<string, never>>({
  id: "guitar.pm",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => perNote(c, (n) => ({ gain: palmMuteCurve(n.duration) })),
  describe: () => "palm mute",
});

export const vibrato = defineMark<Record<string, never>>({
  id: "guitar.vibrato",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => perNote(c, (n) => ({ pitch: vibratoCurve(n.duration, c.beatsPerSecond) })),
  describe: () => "vibrato",
});

export const guitarMarks: readonly MarkDefinition[] = [bend, slide, legato, palmMute, vibrato];

/** The IDs of the guitar technique marks. */
export const GUITAR_MARK_IDS: ReadonlySet<string> = new Set(guitarMarks.map((m) => m.id));
/** Whether a mark is a guitar technique, which only a part with a tab staff may carry. */
export const isGuitarMark = (id: string): boolean => GUITAR_MARK_IDS.has(id);

/**
 * `marks` as drawing, sound and export see it: the guitar techniques written on notes of parts without a tab staff are left out. Such
 * marks cannot be written any more, but a project saved before that rule, or one whose part was switched from a guitar, may still
 * hold them; they stay in the data and have no effect. Returns `marks` itself when there is nothing to leave out.
 */
export function withoutStrayGuitarMarks(
  marks: MarksData,
  parts: readonly { instrument: InstrumentId; notes: readonly { id?: string }[] }[],
): MarksData {
  let notes: Record<string, MarksData["notes"][string]> | undefined;
  for (const part of parts) {
    if (acceptsGuitarMarks(part.instrument)) continue;
    for (const { id } of part.notes) {
      const here = id === undefined ? undefined : marks.notes[id];
      if (!here || !Object.keys(here).some(isGuitarMark)) continue;
      notes ??= { ...marks.notes };
      const kept = Object.fromEntries(Object.entries(here).filter(([mark]) => !isGuitarMark(mark)));
      if (Object.keys(kept).length) notes[id!] = kept;
      else delete notes[id!];
    }
  }
  return notes ? { ...marks, notes } : marks;
}
