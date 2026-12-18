/**
 * Guitar technique sound: technique marks (the score.techniques extension) become per-note `expression`
 * curves, which daw's samplers play (pitch in cents onto the voice's detune, gain as a level multiplier).
 * The marks stay the notation's source; the curves are derived and rewritten in the same edit.
 */
import { defineOperation, type Project } from "@audiorective/daw";
import { techniquesExt, type MidiProjectClip, type Technique } from "./score";

type Point = { time: number; value: number };
type Expression = { pitch?: Point[]; gain?: Point[] };
type NoteLike = {
  id: string;
  pitch: number;
  start: number;
  duration: number;
  expression?: Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[] }>;
};

const round = (x: number) => Math.round(x * 1000) / 1000;

/** The expression a note should carry for its own marks, the next note it slides into and a hammer-on landing on it. */
export function expressionFor(
  note: NoteLike,
  tech: Technique | undefined,
  next: NoteLike | undefined,
  landedLegato: boolean,
  beatsPerSecond: number,
): Expression | undefined {
  const d = note.duration;
  let pitch: Point[] | undefined;
  if (tech?.bend) {
    const rise = round(Math.min(0.25, d * 0.35));
    pitch = [
      { time: 0, value: 0 },
      { time: rise, value: tech.bend * 100 },
      { time: round(d), value: tech.bend * 100 },
    ];
  }
  if (tech?.slide && next && next.start >= note.start + d - 1e-6) {
    const target = Math.max(-4800, Math.min(4800, (next.pitch - note.pitch) * 100));
    const base = tech.bend ? tech.bend * 100 : 0;
    pitch = (pitch ?? [{ time: 0, value: 0 }]).filter((p) => p.time < d * 0.55);
    pitch.push({ time: round(d * 0.55), value: base }, { time: round(d * 0.95), value: target }, { time: round(d), value: target });
  }
  if (tech?.vibrato) {
    // About 5.5 Hz and ±35 cents, starting a little after the attack, added on top of any bend.
    const rate = 5.5 / beatsPerSecond; // cycles per beat
    const startAt = Math.min(0.2, d * 0.3);
    const step = 1 / rate / 8;
    const base = (t: number) => {
      if (!pitch) return 0;
      for (let i = pitch.length - 1; i >= 0; i--) {
        if (pitch[i].time <= t) {
          const a = pitch[i];
          const b = pitch[i + 1];
          return b ? a.value + ((t - a.time) / (b.time - a.time || 1)) * (b.value - a.value) : a.value;
        }
      }
      return 0;
    };
    const out: Point[] = [{ time: 0, value: base(0) }];
    for (let t = startAt; t <= d + 1e-9; t += step)
      out.push({ time: round(t), value: Math.round(base(t) + 35 * Math.sin(2 * Math.PI * rate * (t - startAt))) });
    pitch = out;
  }
  let gain: Point[] | undefined;
  if (tech?.pm)
    gain = [
      { time: 0, value: 1 },
      { time: round(Math.min(0.08, d * 0.2)), value: 0.4 },
      { time: round(Math.min(0.3, d * 0.6)), value: 0.08 },
      { time: round(d), value: 0.03 },
    ];
  if (landedLegato) {
    // A hammer-on or pull-off is not picked: start the note softer.
    const g = gain ?? [{ time: round(d), value: 1 }];
    gain = [{ time: 0, value: 0.55 }, { time: round(Math.min(0.15, d * 0.4)), value: 0.85 }, ...g.filter((p) => p.time > Math.min(0.15, d * 0.4))];
  }
  if (!pitch && !gain) return undefined;
  return { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Rewrite the expression of every note in a guitar clip to match its marks. Call it inside the same
 * `project.edit` (or operation) as the change, so marks and sound undo together.
 */
export function syncExpressions(clip: MidiProjectClip, techniques: Readonly<Record<string, Technique>>, beatsPerSecond: number): void {
  const notes = [...clip.midi.notes.value].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  // The next attack after each note, taking the top note of a chord.
  const nextOf = new Map<string, NoteLike>();
  const landed = new Set<string>();
  notes.forEach((n, i) => {
    const next = notes.slice(i + 1).find((m) => m.start > n.start + 1e-6);
    if (next) nextOf.set(n.id, next);
    if (next && techniques[n.id]?.legato) landed.add(next.id);
  });
  const want = new Map<string, Expression | undefined>();
  for (const n of notes) want.set(n.id, expressionFor(n, techniques[n.id], nextOf.get(n.id), landed.has(n.id), beatsPerSecond));
  if (notes.every((n) => same(n.expression, want.get(n.id)))) return;
  clip.midi.edit((draft) => {
    for (const n of draft) {
      const e = want.get(n.id!);
      if (same(n.expression, e)) continue;
      if (e) (n as { expression?: Expression }).expression = e;
      else delete (n as { expression?: Expression }).expression;
    }
  });
}

/**
 * The operation agents call (through MCP `run_operation` or `project.operations.call`) to mark guitar notes.
 * An empty `technique` clears the marks. One Undo step under the caller's author.
 */
export function techniqueOperation(clipsOf: (project: Project) => MidiProjectClip[], beatsPerSecond: () => number) {
  return defineOperation<{ noteIds: string[]; technique: Technique }, { marked: number }>({
    name: "score.setTechniques",
    description:
      "Set guitar technique marks (bend 1 or 2 half-tones, slide or legato into the next note, palm mute, vibrato) on notes by ID; an empty object clears them.",
    label: "技巧記號",
    input: {
      type: "object",
      properties: {
        noteIds: { type: "array", items: { type: "string" } },
        technique: {
          type: "object",
          description: "Marks to set; an empty object clears them.",
          properties: {
            bend: { type: "integer", minimum: 1, maximum: 2 },
            slide: { type: "boolean" },
            legato: { type: "boolean" },
            pm: { type: "boolean" },
            vibrato: { type: "boolean" },
          },
        },
      },
      required: ["noteIds", "technique"],
    },
    run(project, { noteIds, technique }) {
      const ext = project.extension(techniquesExt);
      ext.update((d) => {
        for (const id of noteIds) {
          if (technique && Object.keys(technique).length) d[id] = { ...technique };
          else delete d[id];
        }
      });
      for (const clip of clipsOf(project))
        if (clip.midi.notes.value.some((n) => noteIds.includes(n.id))) syncExpressions(clip, ext.value, beatsPerSecond());
      return { marked: noteIds.length };
    },
  });
}
