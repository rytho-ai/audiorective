/**
 * How a part is written on the page: the five-line staff (the default), numbered notation (jianpu), or both with the numbered line
 * under the staff. A display choice kept in the song (`score.notation`) so Undo, reopen and the agent see it; it does not change what
 * plays. Absent means the staff.
 *
 * The choice is per staff: a piano can number its right hand and keep the left on the staff. Storage, by track ID: `trackId` alone is
 * the whole part (every staff, and the only form older songs hold); `trackId#1` is one staff (0 = the upper, right hand) and wins over
 * the whole-part entry. A write keeps to one form: the whole-part key when every staff that can be numbered has the same choice,
 * else one key per staff that is not on the staff.
 *
 * Reads: only the Project and the instruments. The drawing is render.ts and jianpu-draw.ts.
 */
import { defineExtension, defineOperation, type Project } from "@audiorective/daw/project";
import { midiClip, readParts } from "@audiorective/daw/score";
import { INSTRUMENTS, isKit, isTab, type InstrumentId } from "@audiorective/score";

export type Notation = "staff" | "numbered" | "both";
export const NOTATIONS: readonly Notation[] = ["staff", "numbered", "both"];
type Stored = Record<string, "numbered" | "both">;

/** The key of one staff's choice in the extension. */
export const staffKey = (trackId: string, staff: number): string => `${trackId}#${staff}`;

/** What each track writes besides the staff; a track (or staff) with no entry is on the staff. */
export const notationExt = defineExtension({
  id: "staffroom.notation",
  version: 1,
  defaultValue: (): Stored => ({}),
  validate: (data) => {
    const out: Stored = {};
    if (typeof data === "object" && data !== null)
      for (const [id, v] of Object.entries(data)) if ((v === "numbered" || v === "both") && /^[^#]+(#\d+)?$/.test(id)) out[id] = v;
    return out;
  },
  summary: (data) => ({
    notation: data,
    note: 'Per track ID (or "trackId#staff", staff 0 = upper): numbered (jianpu) or both; one not listed is on the five-line staff.',
  }),
});

/** Whether a part can be written in numbers: any pitched part. A drum kit has no scale degrees; a tab staff keeps its tab beside the numbered line. */
export const offersNumbered = (instrument: InstrumentId): boolean => !isKit(instrument) && INSTRUMENTS[instrument].staves.some((s) => !isTab(s));

/** The staves of a part that can be written in numbers (all but a tab staff), as indexes; none for a drum kit. */
export const numberableStaves = (instrument: InstrumentId): number[] =>
  isKit(instrument) ? [] : INSTRUMENTS[instrument].staves.flatMap((s, i) => (isTab(s) ? [] : [i]));

/** The notation of each staff of a part, upper first, from the stored value. A tab staff and a drum kit are always the staff. */
export function staffNotations(value: Readonly<Record<string, Notation>>, trackId: string, instrument: InstrumentId): Notation[] {
  const can = new Set(numberableStaves(instrument));
  return INSTRUMENTS[instrument].staves.map((_, i) => (can.has(i) ? (value[staffKey(trackId, i)] ?? value[trackId] ?? "staff") : "staff"));
}

/** The notation of one staff of a track (the upper one by default; a one-staff part has only that). */
export function notationOf(project: Project, trackId: string, staff = 0): Notation {
  const part = readParts(project).find((p) => p.trackId === trackId);
  return part ? (staffNotations(project.extension(notationExt).value, trackId, part.instrument)[staff] ?? "staff") : "staff";
}

/** The entries that hold these per-staff choices: one whole-part key when the staves that can be numbered agree, else one per staff off the staff. */
function entriesFor(trackId: string, instrument: InstrumentId, each: readonly Notation[]): Stored {
  const can = numberableStaves(instrument);
  const first = each[can[0]];
  if (can.every((i) => each[i] === first)) return first && first !== "staff" ? { [trackId]: first } : {};
  return Object.fromEntries(can.flatMap((i) => (each[i] === "staff" ? [] : [[staffKey(trackId, i), each[i] as "numbered" | "both"]])));
}

type Args = { clipId: string; notation: Notation; staff?: number };

/**
 * Choose how a part, or one staff of it, is written. Call inside an edit. Refused for a part without scale degrees (a drum kit) and
 * for a tab staff (it keeps its tab).
 */
export function setNotation(project: Project, args: Args): Args {
  if (!NOTATIONS.includes(args.notation))
    throw new RangeError(`notation must be "staff", "numbered" or "both", not ${JSON.stringify(args.notation)}.`);
  const part = readParts(project).find((p) => p.clipId === args.clipId);
  if (!part || !midiClip(project, part.clipId)) throw new RangeError(`No part with clip "${args.clipId}"; score_status lists the clip IDs.`);
  if (args.notation !== "staff" && !offersNumbered(part.instrument))
    throw new RangeError(`A ${part.instrument} part has no scale degrees, so it cannot be written in numbers.`);
  const staves = INSTRUMENTS[part.instrument].staves;
  const can = numberableStaves(part.instrument);
  if (args.staff !== undefined) {
    if (!Number.isInteger(args.staff) || args.staff < 0 || args.staff >= staves.length)
      throw new RangeError(
        `A ${part.instrument} part has ${staves.length} staff(s); staff must be 0 to ${staves.length - 1}, not ${JSON.stringify(args.staff)}.`,
      );
    if (args.notation !== "staff" && !can.includes(args.staff))
      throw new RangeError(`Staff ${args.staff} of a ${part.instrument} part is a tab staff and keeps its tab; it cannot be written in numbers.`);
  }
  const ext = project.extension(notationExt);
  const next = staffNotations(ext.value, part.trackId, part.instrument);
  for (const i of args.staff === undefined ? can : [args.staff]) next[i] = args.notation;
  ext.update((d) => {
    for (const key of Object.keys(d)) if (key === part.trackId || key.startsWith(`${part.trackId}#`)) delete d[key];
    Object.assign(d, entriesFor(part.trackId, part.instrument, next));
  });
  return { clipId: part.clipId, notation: args.notation, ...(args.staff === undefined ? {} : { staff: args.staff }) };
}

/** The operation the agent calls (and the mixer uses): one Undo step under the caller's author. */
export function setNotationOperation(options: { label?: string } = {}) {
  return defineOperation<Args, Args>({
    name: "score.setNotation",
    description:
      'Choose how a part is written on the page (the sound does not change): "staff" (five lines, the default), "numbered" (jianpu: the notes as scale degrees of the key, 1=C and so on) or "both" (the numbered line under the staff). Give `staff` (0 = the upper staff, the right hand of a piano; 1 = the lower, the left hand) to change one staff of a two-staff part; without it every staff of the part changes. Not for drum parts.',
    label: options.label ?? "Notation",
    example: { clipId: "clip-1", notation: "numbered" },
    input: {
      type: "object",
      properties: {
        clipId: { type: "string", description: "The part's clip ID (a part index from 0 also works)." },
        notation: { type: "string", enum: ["staff", "numbered", "both"] },
        staff: {
          type: "number",
          description: "Optional. One staff of the part: 0 = upper (piano right hand), 1 = lower (left hand). Omit for the whole part.",
        },
      },
      required: ["clipId", "notation"],
    },
    run: (project, args) => setNotation(project, args),
  });
}

/** Every part's notation by staff, in clip order, for the page and the agent's status line; a staff that cannot be numbered is the staff. */
export function notations(project: Project): Notation[][] {
  const value = project.extension(notationExt).value;
  return readParts(project).map((p) => staffNotations(value, p.trackId, p.instrument));
}

/** How the agent is told a part is written: "" on the staff; "numbered" for the whole part; per staff when they differ. */
export function notationWords(value: Readonly<Record<string, Notation>>, trackId: string, instrument: InstrumentId): string {
  const each = staffNotations(value, trackId, instrument);
  const can = numberableStaves(instrument);
  if (each.every((n) => n === "staff")) return "";
  if (can.length < 2 || can.every((i) => each[i] === each[can[0]])) return each[can[0]];
  return can.map((i) => `staff ${i} ${each[i]}`).join(" / ");
}

// ---------------------------------------------------------------- MusicXML
/**
 * The choice travels in an exported file as `<miscellaneous-field name="audiorective:notation.P1.1">numbered</...>`: the file's part id,
 * then the staff counted from 1 as MusicXML's own `<staff>` is, then "numbered" or "both". A staff on the five-line staff has no field.
 * Other readers ignore a field they do not know; the score package only carries the pairs.
 */
const FIELD = "audiorective:notation.";

/** Writes each part's notation choice as metadata fields, by the part ids the file will carry. */
export function notationMetadata(project: Project, fileParts: readonly { id: string }[]): Record<string, string> {
  const value = project.extension(notationExt).value;
  const out: Record<string, string> = {};
  readParts(project).forEach((p, i) => {
    const id = fileParts[i]?.id;
    if (!id) return;
    staffNotations(value, p.trackId, p.instrument).forEach((n, staff) => {
      if (n !== "staff") out[`${FIELD}${id}.${staff + 1}`] = n;
    });
  });
  return out;
}

/** Reads those fields back (inside the import's edit): the choice of each imported track, and nothing left over from the song before. */
export function readNotationMetadata(
  project: Project,
  file: { metadata: Readonly<Record<string, string>>; parts: readonly { id: string; trackId: string }[] },
): void {
  const instruments = new Map(readParts(project).map((p) => [p.trackId, p.instrument]));
  const each = new Map<string, Notation[]>();
  for (const [name, text] of Object.entries(file.metadata)) {
    const m = name.startsWith(FIELD) ? /^(.+)\.(\d+)$/.exec(name.slice(FIELD.length)) : null;
    const part = m && file.parts.find((p) => p.id === m[1]);
    const instrument = part && instruments.get(part.trackId);
    if (!m || !part || !instrument || (text !== "numbered" && text !== "both")) continue;
    const staff = Number(m[2]) - 1;
    if (!numberableStaves(instrument).includes(staff)) continue;
    const list = each.get(part.trackId) ?? INSTRUMENTS[instrument].staves.map((): Notation => "staff");
    list[staff] = text;
    each.set(part.trackId, list);
  }
  const next: Stored = {};
  for (const [trackId, list] of each) Object.assign(next, entriesFor(trackId, instruments.get(trackId)!, list));
  project.extension(notationExt).set(next);
}
