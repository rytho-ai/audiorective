/**
 * Editing and describing repeat marks: pure helpers around `RepeatMarks` (see repeats.ts for what the marks mean).
 * Measures count from 0 here, as in `RepeatMarks`; the agent operation counts from 1 and converts.
 */
import { playbackOrder, type JumpKind, type MeasureMarks, type RepeatMarks } from "./repeats";

export const JUMP_KINDS: readonly JumpKind[] = ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"];
/** Most plays an end repeat can ask for. */
export const MAX_REPEAT_TIMES = 16;

const FLAGS = ["startRepeat", "segno", "coda", "fine", "toCoda"] as const;
const KEYS: readonly string[] = [...FLAGS, "endRepeat", "volta", "jump"];

/** Why `marks` is not a measure's marks, or null. Structure that is legal here but does not play (a D.S. without a Segno) is not an error: `playbackOrder` reports it. */
export function checkMeasureMarks(marks: unknown): string | null {
  if (typeof marks !== "object" || marks === null || Array.isArray(marks)) return "the marks of a measure must be an object";
  const m = marks as Record<string, unknown>;
  for (const key of Object.keys(m)) if (!KEYS.includes(key)) return `unknown mark "${key}"; known: ${KEYS.join(", ")}`;
  for (const flag of FLAGS) if (m[flag] !== undefined && typeof m[flag] !== "boolean") return `"${flag}" must be true or false`;
  if (m.endRepeat !== undefined) {
    const e = m.endRepeat as { times?: unknown } | null;
    if (typeof e !== "object" || e === null || Array.isArray(e)) return '"endRepeat" must be an object such as { "times": 2 }';
    for (const key of Object.keys(e)) if (key !== "times") return `endRepeat: unknown property "${key}"`;
    if (e.times !== undefined && (!Number.isInteger(e.times) || (e.times as number) < 2 || (e.times as number) > MAX_REPEAT_TIMES))
      return `endRepeat.times must be a whole number from 2 to ${MAX_REPEAT_TIMES}`;
  }
  if (m.volta !== undefined) {
    const v = m.volta as { passes?: unknown; measures?: unknown } | null;
    if (typeof v !== "object" || v === null || Array.isArray(v)) return '"volta" must be an object such as { "passes": [1] }';
    for (const key of Object.keys(v)) if (key !== "passes" && key !== "measures") return `volta: unknown property "${key}"`;
    if (!Array.isArray(v.passes) || !v.passes.length || !v.passes.every((p) => Number.isInteger(p) && p >= 1 && p <= MAX_REPEAT_TIMES))
      return `volta.passes must be a list of pass numbers from 1 to ${MAX_REPEAT_TIMES}`;
    if (v.measures !== undefined && (!Number.isInteger(v.measures) || (v.measures as number) < 1))
      return "volta.measures must be a whole number of at least 1";
  }
  if (m.jump !== undefined && !JUMP_KINDS.includes(m.jump as JumpKind)) return `"jump" must be one of ${JUMP_KINDS.join(", ")}`;
  return null;
}

/** True when a measure's marks say nothing. */
export const isEmptyMarks = (m: MeasureMarks | undefined): boolean => !m || !Object.values(m).some((v) => v !== undefined && v !== false);

/** The marks with measure `index` (from 0) set to `next`, or cleared with null or empty marks. Other measures are untouched. */
export function withMeasureMarks(marks: RepeatMarks, index: number, next: MeasureMarks | null): RepeatMarks {
  const out: Record<string, MeasureMarks> = {};
  for (const [key, value] of Object.entries(marks)) if (Number(key) !== index && !isEmptyMarks(value)) out[key] = value;
  if (next && !isEmptyMarks(next)) {
    const kept: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(next)) if (value !== undefined && value !== false) kept[key] = value;
    out[String(index)] = kept as MeasureMarks;
  }
  return out;
}

/** The marks of one measure by number (from 0), or an empty object. */
export const marksAt = (marks: RepeatMarks, index: number): MeasureMarks => marks[index] ?? {};

/** Drop marks of measures past the end of the piece, and cut a volta that runs past it short. Returns the same object when nothing changes. */
export function trimRepeats(marks: RepeatMarks, measureCount: number): RepeatMarks {
  let changed = false;
  const out: Record<string, MeasureMarks> = {};
  for (const [key, value] of Object.entries(marks)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= measureCount) {
      changed = true;
      continue;
    }
    const v = value.volta;
    if (v && index + (v.measures ?? 1) > measureCount) {
      changed = true;
      out[key] = { ...value, volta: { ...v, measures: measureCount - index } };
    } else out[key] = value;
  }
  return changed ? out : marks;
}

const JUMP_TEXT: Record<JumpKind, string> = {
  dc: "D.C.",
  dcAlFine: "D.C. al Fine",
  dcAlCoda: "D.C. al Coda",
  ds: "D.S.",
  dsAlFine: "D.S. al Fine",
  dsAlCoda: "D.S. al Coda",
};
/** The text printed for a jump: `D.C. al Fine`, `D.S.`. */
export const jumpText = (kind: JumpKind): string => JUMP_TEXT[kind];

/** One measure's marks in words, for `score.read`: `start repeat, ending 1 (2 measures), D.S. al Coda`. */
export function describeMeasureMarks(m: MeasureMarks): string {
  const out: string[] = [];
  if (m.startRepeat) out.push("start repeat");
  if (m.volta) out.push(`ending ${m.volta.passes.join(",")}${m.volta.measures && m.volta.measures > 1 ? ` (${m.volta.measures} measures)` : ""}`);
  if (m.endRepeat) out.push(`end repeat x${m.endRepeat.times ?? 2}`);
  if (m.segno) out.push("segno");
  if (m.coda) out.push("coda");
  if (m.fine) out.push("fine");
  if (m.toCoda) out.push("to coda");
  if (m.jump) out.push(JUMP_TEXT[m.jump]);
  return out.join(", ");
}

/**
 * The repeat structure as text for `score.read`: the marks by measure (counting from 1), the order the measures play in
 * and anything wrong with the structure. Empty when there are no marks.
 */
export function describeRepeats(marks: RepeatMarks, measureCount: number): string[] {
  const entries = Object.entries(marks)
    .map(([key, value]) => [Number(key), value] as const)
    .filter(([, value]) => !isEmptyMarks(value))
    .sort((a, b) => a[0] - b[0]);
  if (!entries.length) return [];
  const { order, problems } = playbackOrder(measureCount, marks);
  const lines = [`Repeats: ${entries.map(([i, m]) => `m${i + 1} ${describeMeasureMarks(m)}`).join("; ")}.`];
  const shown = order.length <= 64 ? `: ${order.map((i) => i + 1).join(" ")}` : "";
  lines.push(`Playback order: ${order.length} measures${shown}.`);
  if (problems.length) lines.push(`Repeat problems: ${problems.map((p) => `${p.measure >= 0 ? `m${p.measure + 1} ` : ""}${p.code}`).join("; ")}.`);
  return lines;
}
