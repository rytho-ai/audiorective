/** Articulations and the slur as marks. Only staccato and accent change the sound. */
import { defineMark, type Contribution, type MarkDefinition } from "./marks";

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Staccato sounds for about half the written length; the written duration is not touched. */
export const STACCATO_FRACTION = 0.5;
/** Accent: this much louder at the attack. */
export const ACCENT_VELOCITY = 1.2;

/** Full level for half the note, a quick fade, then silence to the end. */
export function staccatoCurve(duration: number) {
  const hold = round(duration * STACCATO_FRACTION);
  const fade = round(Math.min(0.02, duration * 0.1));
  return [
    { time: 0, value: 1 },
    { time: hold, value: 1 },
    { time: round(hold + fade), value: 0 },
    { time: round(duration), value: 0 },
  ];
}

export const staccato = defineMark<Record<string, never>>({
  id: "staccato",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => {
    const out = new Map<string, Contribution>();
    for (const inst of c.instances) {
      const note = c.notes.find((n) => n.id === inst.note);
      if (note) out.set(note.id, { gain: staccatoCurve(note.duration) });
    }
    return out;
  },
  describe: () => "staccato",
});

export const tenuto = defineMark<Record<string, never>>({ id: "tenuto", attachTo: "note", data: { type: "object" }, describe: () => "tenuto" });

export const accent = defineMark<Record<string, never>>({
  id: "accent",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => new Map(c.instances.map((i): [string, Contribution] => [i.note, { velocity: ACCENT_VELOCITY }])),
  describe: () => "accent",
});

/** A slur joins the notes from its first to its last. No sound change for now. */
export const slur = defineMark<Record<string, never>>({ id: "slur", attachTo: "range", data: { type: "object" }, describe: () => "slur" });

export const articulationMarks: readonly MarkDefinition[] = [staccato, tenuto, accent, slur];
