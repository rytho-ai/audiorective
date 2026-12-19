/** Rewriting a beat range of a part in place, so the marks of notes that stay keep their notes. */
import { defineOperation, type Project } from "@audiorective/daw/project";
import { fitToDuration, layerClip } from "../score/layers";
import { planRange, type WantedNote } from "../score/range";
import { layersExt, techniquesExt } from "./extensions";
import { midiClip, type MidiProjectClip } from "./parts";
import { syncScore } from "./sync";

export type WriteRangeResult = { kept: number; added: number; removed: number; touched: string[] };

/**
 * Call inside `project.edit` or an operation. Notes that stay are changed where they are; only notes that are
 * really gone leave, and their marks and curve records go in the same sweep. Curves are layered again afterwards.
 */
export function writeRange(
  project: Project,
  clip: MidiProjectClip,
  from: number,
  to: number,
  wanted: readonly WantedNote[],
  beatsPerSecond: number,
): WriteRangeResult {
  const plan = planRange(clip.midi.notes.value, from, to, wanted);
  const changes = new Map(plan.keep.filter((k) => k.changed).map((k) => [k.id, k]));
  const before = new Set(clip.midi.notes.value.map((n) => n.id));
  // A curve may not outlast its note. Work out the curves of the changed notes as they will be, so a shortened
  // note gets its marks' curve for the new length instead of a cut one that score would then see as someone else's.
  const layering = layerClip({
    clipId: clip.id,
    notes: clip.midi.notes.value.filter((n) => !plan.remove.includes(n.id)).map((n) => ({ ...n, ...changes.get(n.id) })),
    marks: project.extension(techniquesExt).value,
    layers: project.extension(layersExt).value,
    beatsPerSecond,
  });
  if (changes.size || plan.add.length || plan.remove.length)
    clip.midi.edit((draft) => {
      for (let i = draft.length - 1; i >= 0; i--) {
        const n = draft[i];
        if (plan.remove.includes(n.id!)) {
          draft.splice(i, 1);
          continue;
        }
        const w = changes.get(n.id!);
        if (!w) continue;
        n.pitch = w.pitch;
        n.duration = w.duration;
        if (w.velocity !== undefined) n.velocity = w.velocity;
        const expression = layering.writes.has(n.id!) ? layering.writes.get(n.id!) : fitToDuration(n.expression, w.duration);
        if (expression) n.expression = expression;
        else delete n.expression;
      }
      for (const w of plan.add) draft.push({ pitch: w.pitch, start: w.start, duration: w.duration, velocity: w.velocity ?? 0.8 });
    });
  if (changes.size && layering.layers !== project.extension(layersExt).value) project.extension(layersExt).set({ ...layering.layers });
  syncScore(project, beatsPerSecond, [clip]);
  const added = clip.midi.notes.value.filter((n) => !before.has(n.id)).map((n) => n.id);
  return { kept: plan.keep.length, added: plan.add.length, removed: plan.remove.length, touched: [...changes.keys(), ...added] };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to rewrite a range of a part. One Undo step under the caller's author. */
export function writeRangeOperation(beatsPerSecond: () => number) {
  return defineOperation<{ clipId: string; from: number; to: number; notes: WantedNote[] }, WriteRangeResult>({
    name: "score.writeRange",
    description:
      "Replace the notes that start in a beat range of a part. Notes that keep their start and pitch, or only change pitch or length, stay the same notes, so their marks stay attached; only notes that are really gone lose their marks.",
    label: "改寫小節",
    input: {
      type: "object",
      properties: {
        clipId: { type: "string" },
        from: { type: "number", minimum: 0, description: "First beat of the range." },
        to: { type: "number", minimum: 0, description: "Beat the range ends at, exclusive." },
        notes: {
          type: "array",
          description: "The notes the range should hold afterwards.",
          items: {
            type: "object",
            properties: {
              pitch: { type: "integer", minimum: 0, maximum: 127 },
              start: { type: "number", minimum: 0 },
              duration: { type: "number", minimum: 0, description: "Length in beats, above 0." },
              velocity: { type: "number", minimum: 0, maximum: 1 },
            },
            required: ["pitch", "start", "duration"],
          },
        },
      },
      required: ["clipId", "from", "to", "notes"],
    },
    run(project, { clipId, from, to, notes }) {
      const clip = midiClip(project, clipId);
      if (!clip) throw new RangeError(`No MIDI clip "${clipId}".`);
      if (!(to > from)) throw new RangeError("`to` must be after `from`.");
      if (notes.some((n) => !(n.duration > 0) || n.start < from - 1e-9 || n.start >= to - 1e-9))
        throw new RangeError("Every note needs a duration above 0 and a start inside [from, to).");
      return writeRange(project, clip, from, to, notes, beatsPerSecond());
    },
  });
}
