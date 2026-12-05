import type { AnalysisKind } from "./socket";

/** Thrown when an analyzer's output breaks the rules of its kind; `kind` and `field` name what was wrong (`times[3]`, `bpm`). */
export class AnalysisResultError extends Error {
  /** The analysis kind whose result was rejected. */
  readonly kind: AnalysisKind;
  /** The offending field, for example `times[3]` or `bpm`; `result` when the whole value has the wrong shape. */
  readonly field: string;
  constructor(kind: AnalysisKind, field: string, problem: string) {
    super(`Analysis result for "${kind}" is invalid: ${field} ${problem}.`);
    this.name = "AnalysisResultError";
    this.kind = kind;
    this.field = field;
  }
}

/** Thrown when `httpAnalyzer` could not get a valid response; `status` is the HTTP status when one arrived, `cause` the underlying error. */
export class AnalysisRequestError extends Error {
  /** The analysis kind that was requested. */
  readonly kind: AnalysisKind;
  /** The HTTP status code, or `undefined` when no response arrived (network failure). */
  readonly status: number | undefined;
  constructor(kind: AnalysisKind, message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AnalysisRequestError";
    this.kind = kind;
    this.status = options.status;
  }
}
