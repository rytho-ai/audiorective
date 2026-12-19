/** Repeat marks on the Project: `score.setRepeat` writes the marks of one measure, `readRepeats` reports the structure. */
import { defineOperation, type Project } from "../project";
import { checkMeasureMarks, trimRepeats, withMeasureMarks } from "@audiorective/score";
import { type MeasureMarks, playbackOrder, type PlaybackResult, type RepeatMarks } from "@audiorective/score";
import { repeatsExt } from "./extensions";
import { measureCount } from "./parts";
import type { ScoreOperationOptions } from "./options";

export type SetRepeatArgs = {
  /** The measure, counting from 1. */
  measure: number;
  /** Its marks, replacing the ones it has. */
  marks?: MeasureMarks;
  /** True to remove every repeat mark of the measure. */
  clear?: boolean;
};
/** What `score.setRepeat` answers. */
export type SetRepeatResult = {
  /** The measure, counting from 1. */
  measure: number;
  /** The marks the measure has now. */
  marks: MeasureMarks;
  /** How many measures the piece plays in all. */
  order: number;
  /** What is wrong with the structure, as problem codes. */
  problems: string[];
};

/** The marks, the order the measures play in (written measure numbers from 0) and what is wrong with the structure. */
export function readRepeats(project: Project): { marks: RepeatMarks } & PlaybackResult {
  const marks = project.extension(repeatsExt).value;
  return { marks, ...playbackOrder(measureCount(project), marks) };
}

/**
 * Set the repeat marks of a measure (counting from 1), or clear them. The marks replace what the measure had.
 * Call inside `project.edit` or an operation. A structure that cannot play (a D.S. with no Segno) is stored and shows
 * in `problems`; it does not stop the edit. Throws a RangeError for a measure the piece lacks or marks that are not marks.
 */
export function setRepeat(project: Project, args: SetRepeatArgs): SetRepeatResult {
  const count = measureCount(project);
  if (!Number.isInteger(args.measure) || args.measure < 1 || args.measure > count)
    throw new RangeError(`The piece has measures 1 to ${count}; ${String(args.measure)} is outside it.`);
  if (!args.clear) {
    if (args.marks === undefined) throw new RangeError("Give marks, or clear: true to remove them.");
    const problem = checkMeasureMarks(args.marks);
    if (problem) throw new RangeError(`Repeat marks: ${problem}.`);
  }
  const cell = project.extension(repeatsExt);
  const next = withMeasureMarks(cell.value, args.measure - 1, args.clear ? null : args.marks!);
  if (JSON.stringify(next) !== JSON.stringify(cell.value)) cell.set(next);
  const { order, problems } = playbackOrder(count, next);
  return { measure: args.measure, marks: next[args.measure - 1] ?? {}, order: order.length, problems: problems.map((p) => p.code) };
}

/** Drop repeat marks that point past the end of the piece, and cut a volta that runs past it. Call inside the edit that changed the length. */
export function trimRepeatMarks(project: Project): void {
  const cell = project.extension(repeatsExt);
  const next = trimRepeats(cell.value, measureCount(project));
  if (next !== cell.value) cell.set(next);
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set or clear the repeat marks of a measure. One Undo step under the caller's author. */
export function setRepeatOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetRepeatArgs, SetRepeatResult>({
    name: "score.setRepeat",
    description:
      'Set or clear the repeat marks of one measure (counting from 1); the marks replace what the measure had. Example: { "measure": 8, "marks": { "endRepeat": { "times": 2 } } }. Marks: startRepeat, endRepeat { times }, volta { passes: [1], measures }, segno, coda, fine, toCoda, jump ("dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"). The answer lists problems of the whole structure; playback ignores the broken part. score.read shows the marks and the play order.',
    label: options.label ?? "Repeat marks",
    example: { measure: 8, marks: { endRepeat: { times: 2 } } },
    input: {
      type: "object",
      properties: {
        measure: { type: "integer", minimum: 1, description: "The measure, counting from 1." },
        marks: {
          type: "object",
          description: "The measure's marks, such as { startRepeat: true } or { endRepeat: { times: 2 }, volta: { passes: [1] } }.",
          properties: {
            startRepeat: { type: "boolean" },
            endRepeat: { type: "object", properties: { times: { type: "integer", minimum: 2 } } },
            volta: {
              type: "object",
              properties: { passes: { type: "array", items: { type: "integer", minimum: 1 } }, measures: { type: "integer", minimum: 1 } },
              required: ["passes"],
            },
            segno: { type: "boolean" },
            coda: { type: "boolean" },
            fine: { type: "boolean" },
            toCoda: { type: "boolean" },
            jump: { type: "string", enum: ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"] },
          },
        },
        clear: { type: "boolean", description: "True to remove every repeat mark of the measure." },
      },
      required: ["measure"],
    },
    run: (project, args) => setRepeat(project, args),
  });
}
