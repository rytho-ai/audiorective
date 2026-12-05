import { AnalysisResultError } from "./errors";
import type { AnalysisKind } from "./socket";

/** A labelled stretch of the audio, in seconds of the source: what `GateContext.spans` returns. */
export interface Span {
  /** Start in seconds; at least 0 and before `end`. */
  readonly start: number;
  /** End in seconds; at most the audio duration. */
  readonly end: number;
  /** What the stretch is, such as `"chorus"`; a non-empty string. */
  readonly label: string;
}

/** The range `GateContext.number` accepts; a missing bound is open. Both bounds are inclusive. */
export interface NumberRange {
  readonly min?: number;
  readonly max?: number;
}

/**
 * What a kind's gate gets next to the raw value: the audio's duration and the checks every result of a new kind needs. Each check returns the
 * checked (and, for lists, normalized) value, or throws `AnalysisResultError` naming the kind and `field`.
 */
export interface GateContext {
  /** Duration of the source audio in seconds. */
  readonly duration: number;
  /** Rejects the result: throws `AnalysisResultError(kind, field, problem)`; the message reads `Analysis result for "<kind>" is invalid: <field> <problem>.` */
  fail(field: string, problem: string): never;
  /** A list of times: finite numbers inside `[0, duration]`. Returns it sorted, with exact duplicates removed. */
  times(field: string, value: unknown): number[];
  /**
   * A list of `{ start, end, label }`: finite times with `0 <= start < end <= duration`, a non-empty string `label`, and no two spans overlapping
   * (a span may start exactly where the previous one ends). Returns fresh objects sorted by `start`, so the result is ascending and non-overlapping. An overlap
   * fails naming the later span's `start` by its position in the input, such as `segments[3].start`.
   */
  spans(field: string, value: unknown): Span[];
  /** A finite number, inside `range` when one is given. */
  number(field: string, value: unknown, range?: NumberRange): number;
  /** A string (it can be empty; use `spans` or your own check for labels that must not be). */
  string(field: string, value: unknown): string;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Checks a time list: finite numbers inside `[0, duration]`. Returns it sorted with duplicates removed. */
export function timeList(kind: AnalysisKind, field: string, value: unknown, duration: number): number[] {
  if (!Array.isArray(value)) throw new AnalysisResultError(kind, field, "must be an array of times in seconds");
  const times: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const time: unknown = value[i];
    const at = `${field}[${i}]`;
    if (typeof time !== "number" || !Number.isFinite(time)) throw new AnalysisResultError(kind, at, "must be a finite number");
    if (time < 0 || time > duration) throw new AnalysisResultError(kind, at, `must be within 0 and the audio duration (${duration} s)`);
    times.push(time);
  }
  times.sort((a, b) => a - b);
  return times.filter((time, i) => i === 0 || time !== times[i - 1]);
}

export function contextFor(kind: AnalysisKind, duration: number): GateContext {
  const fail = (field: string, problem: string): never => {
    throw new AnalysisResultError(kind, field, problem);
  };
  const number = (field: string, value: unknown, range?: NumberRange): number => {
    if (typeof value !== "number" || !Number.isFinite(value)) return fail(field, "must be a finite number");
    if (range?.min !== undefined && value < range.min) return fail(field, `must be at least ${range.min}`);
    if (range?.max !== undefined && value > range.max) return fail(field, `must be at most ${range.max}`);
    return value;
  };
  return {
    duration,
    fail,
    times: (field, value) => timeList(kind, field, value, duration),
    number,
    string: (field, value) => (typeof value === "string" ? value : fail(field, "must be a string")),
    spans(field, value) {
      if (!Array.isArray(value)) return fail(field, "must be an array of { start, end, label }");
      const list: { span: Span; at: number }[] = [];
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        const at = `${field}[${i}]`;
        if (!isRecord(item)) return fail(at, "must be an object { start, end, label }");
        const start = number(`${at}.start`, item.start);
        const end = number(`${at}.end`, item.end);
        if (start < 0 || start > duration) return fail(`${at}.start`, `must be within 0 and the audio duration (${duration} s)`);
        if (end > duration) return fail(`${at}.end`, `must be within 0 and the audio duration (${duration} s)`);
        if (end <= start) return fail(`${at}.end`, "must be after start");
        const { label } = item;
        if (typeof label !== "string" || label.trim() === "") return fail(`${at}.label`, "must be a non-empty string");
        list.push({ span: { start, end, label }, at: i });
      }
      list.sort((a, b) => a.span.start - b.span.start || a.span.end - b.span.end || a.at - b.at);
      for (let i = 1; i < list.length; i++) {
        const before = list[i - 1]!;
        const here = list[i]!;
        if (here.span.start < before.span.end)
          return fail(
            `${field}[${here.at}].start`,
            `must not overlap ${field}[${before.at}] (it ends at ${before.span.end} s, this one starts at ${here.span.start} s)`,
          );
      }
      return list.map(({ span }) => span);
    },
  };
}
