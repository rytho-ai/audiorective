/** The piece's tempo: read from the Project's tempo map, and changed through it. */
import { defineOperation, type Project } from "../project";
import { beatOfPosition, checkBpm, positionOfBeat, type MeasurePosition } from "@audiorective/score";
import { measureMapOf } from "./parts";
import { syncScore, type ScoreEnv } from "./sync";
import type { ScoreOperationOptions } from "./options";

/** One tempo change: where it starts and the tempo from there on. */
export type TempoChangeArg = {
  /** The measure the change starts in, counting from 1. */
  measure: number;
  /** Quarter notes from the start of the measure; 0 (the default) is its first beat. */
  beat?: number;
  /** Quarter notes per minute, from 30 to 240. */
  bpm: number;
};

/**
 * What `score.setTempo` takes: give one of `bpm` alone (the starting tempo, later changes stay), `bpm` with `measure` and
 * optionally `beat` (that tempo from that place on, later changes stay), or `changes` (the whole list, replacing every change).
 */
export type SetTempoArgs = {
  /** Quarter notes per minute, from 30 to 240. */
  bpm?: number;
  /** With `bpm`: the measure the tempo starts in, counting from 1. */
  measure?: number;
  /** With `measure`: quarter notes from the start of the measure. Default 0. */
  beat?: number;
  /** The full list of tempo changes. Replaces every change; a change at measure 1 beat 0 is the starting tempo, and without one the starting tempo stays. */
  changes?: TempoChangeArg[];
};
/** What `score.setTempo` answers. */
export type SetTempoResult = {
  /** The starting tempo now, in quarter notes per minute. */
  bpm: number;
  /** The tempo changes after the start, in order, as the measure and offset they are at. */
  changes: (MeasurePosition & {
    /** The tempo from there on, in quarter notes per minute. */
    bpm: number;
  })[];
};

/** The tempo the piece starts at, in quarter notes per minute. */
export const readTempo = (project: Project): number => project.tempoMap.initialBpm;

/** The tempo changes after the start, as the measure (from 1) and offset they sit at; empty when the tempo never changes. */
export function readTempoChanges(project: Project): SetTempoResult["changes"] {
  const map = measureMapOf(project);
  return project.tempoMap.changes.map((c) => ({ ...positionOfBeat(map, c.beat), bpm: c.bpm }));
}

const EXAMPLE = `Examples: { "bpm": 66 } | { "bpm": 60, "measure": 16, "beat": 2 } | { "changes": [{ "measure": 1, "bpm": 66 }, { "measure": 16, "bpm": 60 }] }.`;

/**
 * Set the tempo: the starting tempo, a tempo from a place on, or the whole list of changes (see `SetTempoArgs`). Tempos are 30 to 240
 * quarter notes per minute. Marks that sound in time (a vibrato's speed) follow the starting tempo in the same step. Call inside
 * `project.edit` or an operation, so the tempo and the sound are one Undo step. Throws a RangeError, naming what is accepted, for
 * a tempo outside the range, a place the piece does not have, or arguments that mix the forms.
 */
export function setTempo(project: Project, env: ScoreEnv, args: SetTempoArgs): SetTempoResult {
  const map = measureMapOf(project);
  const { bpm, measure, beat, changes } = args;
  const initial = project.tempoMap.initialBpm;
  let list: { beat: number; bpm: number }[];
  if (changes !== undefined) {
    if (bpm !== undefined || measure !== undefined || beat !== undefined)
      throw new RangeError(`Give "changes" alone, or "bpm" with "measure" and "beat"; not both. ${EXAMPLE}`);
    if (!Array.isArray(changes) || !changes.length) throw new RangeError(`"changes" must be a list of { measure, beat?, bpm }. ${EXAMPLE}`);
    list = changes.map((c, i) => {
      const problem = checkBpm(c?.bpm);
      if (problem) throw new RangeError(`changes[${i}]: ${problem} ${EXAMPLE}`);
      try {
        return { beat: beatOfPosition(map, c), bpm: c.bpm };
      } catch (error) {
        throw new RangeError(`changes[${i}]: ${(error as Error).message} ${EXAMPLE}`);
      }
    });
    list.sort((a, b) => a.beat - b.beat);
    if (list.some((c, i) => i > 0 && Math.abs(c.beat - list[i - 1].beat) < 1e-9))
      throw new RangeError(`Two changes start at the same place; give each place once. ${EXAMPLE}`);
    if (list[0].beat > 1e-9) list.unshift({ beat: 0, bpm: initial });
  } else {
    const problem = checkBpm(bpm);
    if (problem) throw new RangeError(`${problem} ${EXAMPLE}`);
    if (measure === undefined && beat !== undefined) throw new RangeError(`"beat" needs "measure". ${EXAMPLE}`);
    const at = measure === undefined ? 0 : beatOfPosition(map, { measure, beat });
    const rest = [{ beat: 0, bpm: initial }, ...project.tempoMap.changes].filter((c) => Math.abs(c.beat - at) > 1e-9);
    list = [...rest, { beat: at, bpm: bpm as number }].sort((a, b) => a.beat - b.beat);
  }
  const start = list[0].bpm;
  const same =
    start === project.tempoMap.initialBpm &&
    list.length - 1 === project.tempoMap.changes.length &&
    list.slice(1).every((c, i) => c.beat === project.tempoMap.changes[i].beat && c.bpm === project.tempoMap.changes[i].bpm);
  if (!same) {
    project.setTempoChanges(list);
    if (start !== initial) syncScore(project, { ...env, beatsPerSecond: start / 60 });
  }
  return { bpm: start, changes: readTempoChanges(project) };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set the tempo. One Undo step under the caller's author. */
export function setTempoOperation(env: () => ScoreEnv, options: ScoreOperationOptions = {}) {
  return defineOperation<SetTempoArgs, SetTempoResult>({
    name: "score.setTempo",
    description:
      'Set the tempo (quarter notes per minute, 30 to 240); notes stay at their beats. { "bpm": 66 } sets the starting tempo and keeps later changes. { "bpm": 60, "measure": 16, "beat": 2 } sets 60 from measure 16, two beats in. { "changes": [{ "measure": 1, "bpm": 66 }, { "measure": 16, "bpm": 60 }] } replaces every change. score.read lists them.',
    label: options.label ?? "Tempo",
    example: {
      changes: [
        { measure: 1, bpm: 66 },
        { measure: 16, bpm: 60 },
      ],
    },
    input: {
      type: "object",
      properties: {
        bpm: { type: "number", minimum: 30, maximum: 240, description: "Quarter notes per minute." },
        measure: { type: "integer", minimum: 1, description: "With bpm: the measure the tempo starts in, counting from 1." },
        beat: { type: "number", minimum: 0, description: "With measure: quarter notes from the start of the measure. Default 0." },
        changes: {
          type: "array",
          description: "The whole list of tempo changes; replaces every change. Do not combine with bpm.",
          items: {
            type: "object",
            properties: {
              measure: { type: "integer", minimum: 1, description: "The measure, counting from 1." },
              beat: { type: "number", minimum: 0, description: "Quarter notes from the start of the measure. Default 0." },
              bpm: { type: "number", minimum: 30, maximum: 240, description: "Quarter notes per minute from there on." },
            },
            required: ["measure", "bpm"],
          },
        },
      },
    },
    run: (project, args) => setTempo(project, env(), args),
  });
}
