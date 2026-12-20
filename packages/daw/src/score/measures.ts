/** How many measures the piece has: every part's clip is resized together, and the marks that point past the end go. */
import { defineOperation, type Project } from "../project";
import { beatsOf } from "@audiorective/score";
import { measureMapOf, readParts } from "./parts";
import { trimRepeatMarks } from "./repeats";
import type { ScoreOperationOptions } from "./options";

/** The most measures a piece may have. */
export const MAX_MEASURES = 512;

/** What `score.setMeasureCount` takes. */
export type SetMeasureCountArgs = {
  /** The number of measures the piece should have, from 1 to 512. */
  count: number;
};
/** What `score.setMeasureCount` answers. */
export type SetMeasureCountResult = {
  /** The number of measures now. */
  measures: number;
  /** The length of every part in beats. */
  endBeat: number;
};

/**
 * Grow or shrink every part to `count` measures. New measures repeat the last measure's time signature and are empty;
 * a shorter piece loses its last measures, their time signature changes and the repeat marks that point past the end.
 * Call inside `project.edit` or an operation, so the length and the trimmed marks are one Undo step. Throws a RangeError
 * for a count that is not a whole number from 1 to 512, or for a song with no part.
 */
export function setMeasureCount(project: Project, args: SetMeasureCountArgs): SetMeasureCountResult {
  const { count } = args;
  if (!Number.isInteger(count) || count < 1 || count > MAX_MEASURES)
    throw new RangeError(`The measure count must be a whole number from 1 to ${MAX_MEASURES}, not ${String(count)}; example: { "count": 24 }.`);
  const parts = readParts(project);
  if (!parts.length) throw new RangeError("The song has no part to resize.");
  const map = measureMapOf(project, parts);
  const now = map.measures.length;
  const last = map.measures[now - 1];
  const endBeat =
    count <= now
      ? count === now
        ? last.startBeat + last.beats
        : map.measures[count].startBeat
      : last.startBeat + last.beats + (count - now) * beatsOf(last.numerator, last.denominator);
  if (count < now) {
    const { initial, changes } = project.meterMap;
    const kept = changes.filter((c) => c.beat < endBeat - 1e-9);
    if (kept.length !== changes.length) project.setTimeSignatureChanges([{ beat: 0, numerator: initial[0], denominator: initial[1] }, ...kept]);
  }
  if (count !== now) {
    for (const p of parts) project.resizeClip(p.clipId, { end: endBeat });
    trimRepeatMarks(project);
  }
  return { measures: count, endBeat };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set the number of measures. One Undo step under the caller's author. */
export function setMeasureCountOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetMeasureCountArgs, SetMeasureCountResult>({
    name: "score.setMeasureCount",
    description:
      'Set how many measures the piece has, from 1 to 512, for every part at once: { "count": 24 }. New measures are empty and keep the last time signature; a shorter piece loses its last measures, and repeat marks past the end go with them.',
    label: options.label ?? "Measure count",
    example: { count: 24 },
    input: {
      type: "object",
      properties: { count: { type: "integer", minimum: 1, maximum: MAX_MEASURES, description: "The number of measures the piece should have." } },
      required: ["count"],
    },
    run: (project, args) => setMeasureCount(project, args),
  });
}
