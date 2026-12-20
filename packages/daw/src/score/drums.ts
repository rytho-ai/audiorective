/** Writing a drum part from a one-line pattern, as one operation an agent calls. */
import { defineOperation } from "../project";
import { DRUM_CELLS, GM_DRUMS, isKit, parseDrumPattern, type PatternOptions, signatureName } from "@audiorective/score";
import { midiClip, measureMapOf, readParts } from "./parts";
import { writeRange, type WriteRangeResult } from "./range";
import type { ScoreEnv } from "./sync";
import type { ScoreOperationOptions } from "./options";

/** What `score.writeDrumPattern` answers: the range counts, and the measures it wrote (counting from 1). */
export type WriteDrumPatternResult = WriteRangeResult & {
  /** The first and last measure written, counting from 1. */
  measures: {
    /** The first measure written. */
    from: number;
    /** The last measure written. */
    to: number;
  };
};

/**
 * `score.writeDrumPattern`: replace the hits of a drum part in some measures with a pattern. The pattern syntax is the one of `parseDrumPattern`
 * (`hh: xxxxxxxx | sd: ..x...x. | bd: x...x...`: lanes of pieces, `x` a hit and `.` a rest, one cell per eighth by default). The hits that stay keep their
 * marks, as with `score.writeRange`. One Undo step under the caller's author.
 */
export function writeDrumPatternOperation(env: () => ScoreEnv, options: ScoreOperationOptions = {}) {
  return defineOperation<
    { clipId: string; fromMeasure: number; pattern: string; cell?: NonNullable<PatternOptions["cell"]>; repeat?: number },
    WriteDrumPatternResult
  >({
    name: "score.writeDrumPattern",
    description: `Write a drum part from a one-line pattern into the measures from \`fromMeasure\`, replacing the hits there. Pattern: lanes separated by "|", each "<piece>: <cells>" with x a hit and . no hit, spaces ignored, e.g. "hh: xxxxxxxx | sd: ..x...x. | bd: x...x..." (one 4/4 bar of eighths). Pieces: ${GM_DRUMS.map((d) => d.id).join(" ")}. Cells run on across bars, so 16 eighth cells are two bars. cell is "8" (default), "16", "8t" or "16t" (triplets). repeat writes the pattern that many times in a row (default 1).`,
    label: options.label ?? "Write drum pattern",
    example: { clipId: "clip3", fromMeasure: 1, pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...", repeat: 4 },
    input: {
      type: "object",
      properties: {
        clipId: { type: "string", description: "The drum part's clip." },
        fromMeasure: { type: "integer", minimum: 1, description: "First measure to write, counting from 1." },
        pattern: { type: "string", description: 'Lanes like "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...".' },
        cell: {
          type: "string",
          enum: [...DRUM_CELLS],
          description: "What one cell is: an eighth (default), a sixteenth, or an eighth or sixteenth triplet.",
        },
        repeat: { type: "integer", minimum: 1, description: "Write the pattern this many times in a row (default 1)." },
      },
      required: ["clipId", "fromMeasure", "pattern"],
    },
    run(project, { clipId, fromMeasure, pattern, cell, repeat }) {
      const part = readParts(project).find((p) => p.clipId === clipId);
      const clip = midiClip(project, clipId);
      if (!part || !clip) throw new RangeError(`No part with clip "${clipId}".`);
      if (!isKit(part.instrument))
        throw new RangeError(
          `Part ${part.instrument} is not a drum part: score.writeDrumPattern writes only drum parts (use score.writeRange for pitched notes).`,
        );
      const map = measureMapOf(project);
      const total = map.measures.length;
      if (!Number.isInteger(fromMeasure) || fromMeasure < 1 || fromMeasure > total)
        throw new RangeError(`fromMeasure ${fromMeasure} is outside the score: measures count from 1 to ${total}.`);
      const first = map.measures[fromMeasure - 1];
      const one = parseDrumPattern(pattern, { signature: [first.numerator, first.denominator], ...(cell ? { cell } : {}) });
      const times = repeat ?? 1;
      if (!Number.isInteger(times) || times < 1) throw new RangeError("repeat must be a whole number from 1.");
      const bars = one.bars * times;
      const last = fromMeasure - 1 + bars - 1;
      if (last >= total)
        throw new RangeError(
          `The pattern needs ${bars} measure${bars === 1 ? "" : "s"} from measure ${fromMeasure} but the score ends at measure ${total}. Shorten the pattern, repeat less, or add measures first.`,
        );
      for (let m = fromMeasure - 1; m <= last; m++) {
        const bar = map.measures[m];
        if (bar.numerator !== first.numerator || bar.denominator !== first.denominator)
          throw new RangeError(
            `Measure ${m + 1} is ${signatureName(bar.numerator, bar.denominator)} but the pattern starts in ${signatureName(first.numerator, first.denominator)}: write meters apart, one call each.`,
          );
      }
      const from = first.startBeat;
      const to = map.measures[last].startBeat + map.measures[last].beats;
      const span = bars * first.beats;
      const wanted = Array.from({ length: times }, (_, r) =>
        one.notes.map((n) => ({ pitch: n.pitch, start: from + r * (span / times) + n.start, duration: n.duration })),
      ).flat();
      const result = writeRange(project, clip, from, to, wanted, env());
      return { ...result, measures: { from: fromMeasure, to: last + 1 } };
    },
  });
}
