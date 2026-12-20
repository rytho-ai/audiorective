/** The piece's key: stored in the `score.key` extension, changed in one undo step. */
import { defineOperation, type Project } from "../project";
import { type KeyData, type KeyMode, keyName, MAX_FIFTHS, MIN_FIFTHS, validFifths } from "@audiorective/score";
import { keyExt } from "./extensions";
import type { ScoreOperationOptions } from "./options";

/** What `score.setKey` takes. */
export type SetKeyArgs = {
  /** Sharps (positive) or flats (negative) in the signature, from -7 to 7. */
  fifths: number;
  /** How the key is named; the signature is the same. Omit for major. */
  mode?: KeyMode;
};

/** The piece's key; C major when none was set. */
export const readKey = (project: Project): KeyData => project.extension(keyExt).value;

/**
 * Set the key of the whole piece. Call inside `project.edit` or an operation. Throws a RangeError for a signature
 * outside -7 (seven flats) to 7 (seven sharps) or an unknown mode.
 */
export function setKey(project: Project, args: SetKeyArgs): { key: string } {
  if (!validFifths(args.fifths))
    throw new RangeError(`Key signature ${String(args.fifths)} is outside ${MIN_FIFTHS} (seven flats) to ${MAX_FIFTHS} (seven sharps).`);
  if (args.mode !== undefined && args.mode !== "major" && args.mode !== "minor") throw new RangeError(`Mode must be "major" or "minor".`);
  const key: KeyData = { fifths: args.fifths, ...(args.mode ? { mode: args.mode } : {}) };
  project.extension(keyExt).set(key);
  return { key: keyName(key) };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set the key. One Undo step under the caller's author. */
export function setKeyOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetKeyArgs, { key: string }>({
    name: "score.setKey",
    description:
      'Set the key signature of the whole piece: fifths is the number of sharps (positive) or flats (negative), from -7 to 7. Example: { "fifths": -3, "mode": "major" } is E flat major. Notes are spelled in the key and transposing parts show their own signature; sound does not change.',
    label: options.label ?? "Key",
    example: { fifths: -3, mode: "major" },
    input: {
      type: "object",
      properties: {
        fifths: { type: "integer", minimum: MIN_FIFTHS, maximum: MAX_FIFTHS, description: "Sharps (positive) or flats (negative) in the signature." },
        mode: { type: "string", enum: ["major", "minor"], description: "How the key is named; the signature is the same. Omit for major." },
      },
      required: ["fifths"],
    },
    run: (project, args) => setKey(project, args),
  });
}
