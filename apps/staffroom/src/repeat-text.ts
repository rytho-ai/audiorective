/** What is wrong with a repeat structure, in the words a player uses, in the language in use. One line per problem `playbackOrder` reports. */
import type { Problem, ProblemCode } from "@audiorective/score";
import { t, type MsgId } from "./i18n";

/** Written so that each one says what is wrong and what playback does about it. */
const TEXT: Record<ProblemCode, MsgId> = {
  "bad-measure-count": "repeat.problem.bad-measure-count",
  "bad-measure-key": "repeat.problem.bad-measure-key",
  "measure-out-of-range": "repeat.problem.measure-out-of-range",
  "bad-repeat-count": "repeat.problem.bad-repeat-count",
  "nested-repeat": "repeat.problem.nested-repeat",
  "start-repeat-inside-volta": "repeat.problem.start-repeat-inside-volta",
  "end-repeat-inside-volta": "repeat.problem.end-repeat-inside-volta",
  "volta-bad-passes": "repeat.problem.volta-bad-passes",
  "volta-out-of-range": "repeat.problem.volta-out-of-range",
  "volta-overlap": "repeat.problem.volta-overlap",
  "volta-numbering-gap": "repeat.problem.volta-numbering-gap",
  "volta-out-of-order": "repeat.problem.volta-out-of-order",
  "volta-no-end-repeat": "repeat.problem.volta-no-end-repeat",
  "unknown-jump": "repeat.problem.unknown-jump",
  "multiple-jumps": "repeat.problem.multiple-jumps",
  "segno-missing": "repeat.problem.segno-missing",
  "segno-duplicate": "repeat.problem.segno-duplicate",
  "segno-after-jump": "repeat.problem.segno-after-jump",
  "coda-missing": "repeat.problem.coda-missing",
  "coda-duplicate": "repeat.problem.coda-duplicate",
  "to-coda-missing": "repeat.problem.to-coda-missing",
  "to-coda-duplicate": "repeat.problem.to-coda-duplicate",
  "coda-before-to-coda": "repeat.problem.coda-before-to-coda",
  "to-coda-before-target": "repeat.problem.to-coda-before-target",
  "fine-missing": "repeat.problem.fine-missing",
  "fine-duplicate": "repeat.problem.fine-duplicate",
  "fine-before-target": "repeat.problem.fine-before-target",
  "loop-cap": "repeat.problem.loop-cap",
};

/** One line for the person: which measure, what is wrong, what playback does. */
export function problemText(problem: Problem): string {
  const where = problem.measure >= 0 ? t("repeat.problemAt", { n: problem.measure + 1 }) : "";
  return `${where}${t(TEXT[problem.code])}`;
}

export const PROBLEM_CODES = Object.keys(TEXT) as ProblemCode[];
