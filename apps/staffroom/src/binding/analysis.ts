/** The read-only operation that proposes a key and a meter from analysis results. Applying goes through `score.setKey` and `score.setTimeSignature`. */
import { defineOperation } from "@audiorective/daw/project";
import { proposeKeyAndMeter, type KeyAndMeterProposal } from "../score/analysis";

export type ProposeKeyAndMeterArgs = { key?: Record<string, unknown>; beats?: Record<string, unknown> };

/**
 * The operation agents call (MCP `run_operation` or `project.operations.call`) to turn analysis results into a key and a
 * meter proposal. It reads only and makes no Undo step; the caller applies what it likes with the `apply` calls it returns.
 */
export function proposeKeyAndMeterOperation() {
  return defineOperation<ProposeKeyAndMeterArgs, KeyAndMeterProposal>({
    name: "score.proposeKeyAndMeter",
    description:
      "Propose the key signature, time signature and tempo from analysis results, without changing the score. Give a key result ({ tonic, mode, confidence }) as `key` and a beats result ({ beats, downbeats }, seconds) as `beats`. The answer holds each proposal or the reason for none, and `apply`: the score.setKey and score.setTimeSignature calls that would write it (the tempo is only reported).",
    readOnly: true,
    input: {
      type: "object",
      properties: {
        key: {
          type: "object",
          description: "A key analysis result: tonic as a pitch class name with sharps (A# for B flat), mode, confidence 0 to 1, optional scores.",
          properties: {
            tonic: { type: "string" },
            mode: { type: "string", enum: ["major", "minor"] },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
          required: ["tonic", "mode", "confidence"],
          additionalProperties: true,
        },
        beats: {
          type: "object",
          description: "A beats analysis result: beat times in seconds, and the downbeat times (each also a beat) that start a bar.",
          properties: {
            beats: { type: "array", items: { type: "number" } },
            downbeats: { type: "array", items: { type: "number" } },
            bpm: { type: "number" },
          },
          required: ["beats"],
          additionalProperties: true,
        },
      },
    },
    run: (_project, args) => proposeKeyAndMeter(args),
  });
}
