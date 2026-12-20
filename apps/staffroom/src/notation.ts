/**
 * How a part is written on the page: the five-line staff (the default), numbered notation (jianpu), or both with the numbered line
 * under the staff. A display choice kept in the song (`score.notation`, by track ID) so Undo, reopen and the agent see it; it does not
 * change what plays. Absent means the staff.
 *
 * Reads: only the Project and the instruments. The drawing is render.ts and jianpu-draw.ts.
 */
import { defineExtension, defineOperation, type Project } from "@audiorective/daw/project";
import { midiClip, readParts } from "@audiorective/daw/score";
import { INSTRUMENTS, isKit, isTab, type InstrumentId } from "@audiorective/score";

export type Notation = "staff" | "numbered" | "both";
export const NOTATIONS: readonly Notation[] = ["staff", "numbered", "both"];

/** What each track writes besides the staff; a track with no entry is on the staff. */
export const notationExt = defineExtension({
  id: "staffroom.notation",
  version: 1,
  defaultValue: (): Record<string, "numbered" | "both"> => ({}),
  validate: (data) => {
    const out: Record<string, "numbered" | "both"> = {};
    if (typeof data === "object" && data !== null) for (const [id, v] of Object.entries(data)) if (v === "numbered" || v === "both") out[id] = v;
    return out;
  },
  summary: (data) => ({ notation: data, note: "Per track ID: numbered (jianpu) or both; a track not listed is on the five-line staff." }),
});

/** Whether a part can be written in numbers: any pitched part. A drum kit has no scale degrees; a tab staff keeps its tab beside the numbered line. */
export const offersNumbered = (instrument: InstrumentId): boolean => !isKit(instrument) && INSTRUMENTS[instrument].staves.some((s) => !isTab(s));

/** The notation a track is written in. */
export const notationOf = (project: Project, trackId: string): Notation => project.extension(notationExt).value[trackId] ?? "staff";

/** Choose how one part is written. Call inside an edit. Refused for a part without scale degrees (a drum kit). */
export function setNotation(project: Project, args: { clipId: string; notation: Notation }): { clipId: string; notation: Notation } {
  if (!NOTATIONS.includes(args.notation))
    throw new RangeError(`notation must be "staff", "numbered" or "both", not ${JSON.stringify(args.notation)}.`);
  const part = readParts(project).find((p) => p.clipId === args.clipId);
  if (!part || !midiClip(project, part.clipId)) throw new RangeError(`No part with clip "${args.clipId}"; score_status lists the clip IDs.`);
  if (args.notation !== "staff" && !offersNumbered(part.instrument))
    throw new RangeError(`A ${part.instrument} part has no scale degrees, so it cannot be written in numbers.`);
  project.extension(notationExt).update((d) => {
    if (args.notation === "staff") delete d[part.trackId];
    else d[part.trackId] = args.notation;
  });
  return { clipId: part.clipId, notation: args.notation };
}

/** The operation the agent calls (and the mixer uses): one Undo step under the caller's author. */
export function setNotationOperation(options: { label?: string } = {}) {
  return defineOperation<{ clipId: string; notation: Notation }, { clipId: string; notation: Notation }>({
    name: "score.setNotation",
    description:
      'Choose how a part is written on the page (the sound does not change): "staff" (five lines, the default), "numbered" (jianpu: the notes as scale degrees of the key, 1=C and so on) or "both" (the numbered line under the staff). Not for drum parts.',
    label: options.label ?? "Notation",
    example: { clipId: "clip-1", notation: "numbered" },
    input: {
      type: "object",
      properties: {
        clipId: { type: "string", description: "The part's clip ID (a part index from 0 also works)." },
        notation: { type: "string", enum: ["staff", "numbered", "both"] },
      },
      required: ["clipId", "notation"],
    },
    run: (project, args) => setNotation(project, args),
  });
}

/** Every part's notation by clip order, for the page and the agent's status line; a part that cannot be numbered is always the staff. */
export function notations(project: Project): Notation[] {
  return readParts(project).map((p) => (offersNumbered(p.instrument) ? notationOf(project, p.trackId) : "staff"));
}
