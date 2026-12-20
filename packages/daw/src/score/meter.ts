/** The piece's time signatures: read from the Project's meter map, and changed through it. */
import { defineOperation, type Project, type TimeSignatureChange } from "../project";
import { beatsOf, describeMeter, meterText, type SignatureChange, supportedSignature } from "@audiorective/score";
import { measureMapOf, readParts } from "./parts";
import type { ScoreOperationOptions } from "./options";

export type SetTimeSignatureArgs = {
  /** Beats per measure, such as 3 in 3/4. */
  numerator: number;
  /** The note value of a beat: 1, 2, 4, 8 or 16. */
  denominator: number;
  /** First measure the new signature applies to, counting from 1. The whole piece when absent. */
  fromMeasure?: number;
};
/** What `score.setTimeSignature` answers. */
export type SetTimeSignatureResult = {
  /** The number of measures after the change. */
  measures: number;
  /** The length of the parts after the change, in beats. */
  endBeat: number;
  /** The meter in words, as `score.read` prints it. */
  meter: string;
};

/** The signature the piece starts in and where it changes, as the Project holds them. */
export function readMeter(project: Project): { initial: readonly [number, number]; changes: SignatureChange[]; text: string } {
  const map = measureMapOf(project);
  return { ...describeMeter(map), text: meterText(map) };
}

/**
 * Set the time signature from measure `fromMeasure` (counting from 1; the whole piece when absent) to the end of the piece.
 * Later changes are replaced, and a change equal to the signature already in force is not stored. The parts' clips are
 * resized to a whole number of measures that still holds every note, and notes stay at their beats. Call inside
 * `project.edit` or an operation, so the meter and the new length are one Undo step. Throws a RangeError for a signature
 * the score cannot lay out or a measure the piece does not have.
 */
export function setTimeSignature(project: Project, args: SetTimeSignatureArgs): SetTimeSignatureResult {
  const { numerator, denominator } = args;
  if (!supportedSignature(numerator, denominator))
    throw new RangeError(
      `Time signature ${numerator}/${denominator} is not supported: use a positive numerator and a denominator of 1, 2, 4, 8 or 16.`,
    );
  const parts = readParts(project);
  const map = measureMapOf(project, parts);
  const from = (args.fromMeasure ?? 1) - 1;
  if (!Number.isInteger(from) || from < 0 || from >= map.measures.length)
    throw new RangeError(`The piece has measures 1 to ${map.measures.length}; ${String(args.fromMeasure)} is outside it.`);
  const at = map.measures[from];
  const before = from > 0 ? map.measures[from - 1] : undefined;
  const { initial, changes } = project.meterMap;

  const kept: TimeSignatureChange[] = changes.filter((c) => c.beat < at.startBeat - 1e-9);
  const list: TimeSignatureChange[] = [];
  if (from === 0) list.push({ beat: 0, numerator, denominator });
  else {
    list.push({ beat: 0, numerator: initial[0], denominator: initial[1] }, ...kept);
    if (before!.numerator !== numerator || before!.denominator !== denominator) list.push({ beat: at.startBeat, numerator, denominator });
  }

  const clips = parts.map((p) => project.tracks.flatMap((t) => t.clips).find((c) => c.id === p.clipId)).filter((c) => !!c);
  const oldEnd = Math.max(map.totalBeats, ...clips.map((c) => c.duration));
  const bar = beatsOf(numerator, denominator);
  const bars = Math.max(1, Math.ceil((oldEnd - at.startBeat) / bar - 1e-9));
  const endBeat = at.startBeat + bars * bar;

  project.setTimeSignatureChanges(list);
  for (const p of parts) project.resizeClip(p.clipId, { end: endBeat });
  const after = measureMapOf(project, parts);
  return { measures: after.measures.length, endBeat, meter: meterText(after) };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to change the time signature. One Undo step under the caller's author. */
export function setTimeSignatureOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetTimeSignatureArgs, SetTimeSignatureResult>({
    name: "score.setTimeSignature",
    description:
      'Set the time signature of the piece, or from a measure to the end: { "numerator": 3, "denominator": 4, "fromMeasure": 5 }. Parts are resized to whole measures, notes stay at their beats and are laid out again in the new bars. Supported: 2/4, 3/4, 4/4, 2/2, 6/8, 12/8 and other numerators over 1, 2, 4, 8 or 16.',
    label: options.label ?? "Time signature",
    example: { numerator: 3, denominator: 4, fromMeasure: 5 },
    input: {
      type: "object",
      properties: {
        numerator: { type: "integer", minimum: 1, description: "Beats per measure, such as 3 in 3/4." },
        denominator: { type: "integer", enum: [1, 2, 4, 8, 16], description: "The note value of a beat, such as 4 in 3/4." },
        fromMeasure: { type: "integer", minimum: 1, description: "First measure of the change, counting from 1. Omit to change the whole piece." },
      },
      required: ["numerator", "denominator"],
    },
    run: (project, args) => setTimeSignature(project, args),
  });
}
