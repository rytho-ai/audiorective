/** The piece's tempo: read from the Project's tempo map, and changed through it. */
import { defineOperation, type Project } from "../project";
import { checkBpm } from "@audiorective/score";
import { syncScore, type ScoreEnv } from "./sync";
import type { ScoreOperationOptions } from "./options";

/** What `score.setTempo` takes. */
export type SetTempoArgs = {
  /** Quarter notes per minute, from 30 to 240. */
  bpm: number;
};
/** What `score.setTempo` answers. */
export type SetTempoResult = {
  /** The tempo now, in quarter notes per minute. */
  bpm: number;
};

/** The tempo the piece starts at, in quarter notes per minute. */
export const readTempo = (project: Project): number => project.tempoMap.initialBpm;

/**
 * Set the starting tempo (30 to 240 quarter notes per minute); later tempo changes stay. Marks that sound in time
 * (a vibrato's speed) follow the new tempo in the same step. Call inside `project.edit` or an operation, so the tempo
 * and the sound are one Undo step. Throws a RangeError for a tempo outside the range.
 */
export function setTempo(project: Project, env: ScoreEnv, args: SetTempoArgs): SetTempoResult {
  const problem = checkBpm(args.bpm);
  if (problem) throw new RangeError(problem);
  if (args.bpm === project.tempoMap.initialBpm) return { bpm: args.bpm };
  project.setTempoChanges([{ beat: 0, bpm: args.bpm }, ...project.tempoMap.changes]);
  syncScore(project, { ...env, beatsPerSecond: args.bpm / 60 });
  return { bpm: args.bpm };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set the tempo. One Undo step under the caller's author. */
export function setTempoOperation(env: () => ScoreEnv, options: ScoreOperationOptions = {}) {
  return defineOperation<SetTempoArgs, SetTempoResult>({
    name: "score.setTempo",
    description:
      "Set the tempo of the piece in quarter notes per minute, from 30 to 240. Notes stay at their beats; the piece plays faster or slower.",
    label: options.label ?? "Tempo",
    input: {
      type: "object",
      properties: { bpm: { type: "number", minimum: 30, maximum: 240, description: "Quarter notes per minute." } },
      required: ["bpm"],
    },
    run: (project, args) => setTempo(project, env(), args),
  });
}
