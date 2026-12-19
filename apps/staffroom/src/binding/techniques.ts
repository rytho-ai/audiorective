/**
 * Guitar technique sound: technique marks (the score.techniques extension) become per-note `expression`
 * curves, which daw's samplers play (pitch in cents onto the voice's detune, gain as a level multiplier).
 * The marks stay the notation's source; the curves are derived and rewritten in the same edit.
 */
import { defineOperation, type Project } from "@audiorective/daw/project";
import { expressionFor, type Expression, type NoteLike, type Technique } from "../score/technique";
import { techniquesExt } from "./extensions";
import type { MidiProjectClip } from "./parts";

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
