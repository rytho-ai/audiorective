/** An inclusive numeric interval. Pure data: no DOM, no `AudioContext`. */
export type ValueRange = Readonly<{
  /** Inclusive lower bound in the value's native units. */
  min: number;
  /** Inclusive upper bound in the value's native units. */
  max: number;
}>;

/** A numeric parameter's range with its starting value and an optional editing granularity. */
export type ParamRange = ValueRange &
  Readonly<{
    /** Initial amount in the parameter's native units, within its declared bounds. */
    default: number;
    /** Editing granularity hint for views; not enforced on writes. A position write snaps to it. */
    step?: number;
  }>;

/** How a control travels through `min`..`max`: `"linear"` evenly, `"log"` by equal ratios (frequencies, times); `"log"` needs `min > 0`. */
export type ParamScale = "linear" | "log";

/** A named numeric parameter: a `ParamRange` with an `id` and an optional display `label`. */
export type ParamSpec = ParamRange &
  Readonly<{
    /** Stable string identifier used to address the parameter. */
    id: string;
    /** Optional human-readable control caption; omitted when no caption is supplied. */
    label?: string;
    /**
     * Free-text unit of the value: `"Hz"`, `"s"`, `"dB"`, `"%"`, `"st"`, `"ms"`, or the DAWproject words `"hertz"`, `"seconds"`, `"decibel"`,
     * `"normalized"`. `formatParamValue` understands both spellings; any other text is printed after the number as is. Prefer the
     * symbols, and keep the DAWproject words where a file format fixes them.
     */
    unit?: string;
    /** Control travel; defaults to `"linear"`. `"log"` needs `min > 0`, or constructing a `Param` and calling the helpers throw a `RangeError`. */
    scale?: ParamScale;
  }>;

/** What `toNormalized` and `fromNormalized` read of a `ParamSpec`: the range, with `scale` and `step` when it has them. */
export type NormalizedSpec = ValueRange &
  Readonly<{
    /** Travel from `min` to `max`; defaults to `"linear"`. */
    scale?: ParamScale;
    /** Increment `fromNormalized` snaps to, counted from `min`; absent means continuous. */
    step?: number;
  }>;

/** Throws a `RangeError` when `scale` is `"log"` and `min` is not a positive number. Shared by `Param` and the helpers so the message is one. */
export function assertScale(scale: ParamScale | undefined, min: number | undefined): void {
  if (scale === "log" && !(min !== undefined && min > 0)) throw new RangeError(`Param scale "log" needs a positive min; got ${min}.`);
}

/** True when `min` and `max` are finite with `min < max`: the range a normalized position needs. */
export const hasFiniteRange = (min: number, max: number): boolean => Number.isFinite(min) && Number.isFinite(max) && min < max;

function checkedRange(spec: NormalizedSpec): void {
  if (!hasFiniteRange(spec.min, spec.max)) throw new RangeError(`Normalized position needs a finite min below max; got ${spec.min} to ${spec.max}.`);
  assertScale(spec.scale, spec.min);
}

/**
 * Where `value` sits in `spec`, from 0 (at `min`) to 1 (at `max`), through `scale`. Values outside the range read as 0 or 1; a non-finite
 * value gives `NaN`. Throws `RangeError` for a range that is not finite and increasing, or `"log"` without `min > 0`. Pure: no `Param` needed.
 */
export function toNormalized(spec: NormalizedSpec, value: number): number {
  checkedRange(spec);
  if (!Number.isFinite(value)) return NaN;
  const { min, max } = spec;
  const t = spec.scale === "log" ? Math.log(Math.min(max, Math.max(min, value)) / min) / Math.log(max / min) : (value - min) / (max - min);
  return Math.min(1, Math.max(0, t));
}

const decimalsOf = (n: number) => {
  const [mantissa = "", exponent = "0"] = String(n).split("e");
  return Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
};

/**
 * The value at position `t` (0..1, clamped) of `spec`, through `scale`, snapped to `step` counted from `min` (never past `max`).
 * The inverse of `toNormalized` up to snapping. A non-finite `t` gives `NaN`; the same `RangeError`s as `toNormalized`.
 */
export function fromNormalized(spec: NormalizedSpec, t: number): number {
  checkedRange(spec);
  if (!Number.isFinite(t)) return NaN;
  const { min, max, step } = spec;
  const bounded = Math.min(1, Math.max(0, t));
  // The ends are exact: exp(log(x)) is not always x.
  const value =
    bounded === 0 ? min : bounded === 1 ? max : spec.scale === "log" ? min * Math.exp(bounded * Math.log(max / min)) : min + bounded * (max - min);
  if (step === undefined || !(step > 0)) return value;
  let n = Math.round((value - min) / step);
  if (min + n * step > max) n -= 1;
  return Number((min + n * step).toFixed(Math.min(20, Math.max(decimalsOf(step), decimalsOf(min)))));
}

/** Unit spellings by lower-case name: the DAWproject words and the short forms map onto one symbol each. */
const UNIT_SYMBOLS: Readonly<Record<string, string>> = {
  hz: "Hz",
  hertz: "Hz",
  s: "s",
  sec: "s",
  seconds: "s",
  ms: "ms",
  milliseconds: "ms",
  db: "dB",
  decibel: "dB",
  decibels: "dB",
  "%": "%",
  percent: "%",
  normalized: "normalized",
  st: "st",
  semitones: "st",
};

/** Three significant digits, whole numbers from 100 up, no trailing zeros. */
function digits(n: number): string {
  if (n === 0) return "0";
  return String(Math.abs(n) >= 100 ? Math.round(n) : Number(n.toPrecision(3)));
}

/**
 * A number with its unit as text: "1.2 kHz", "250 ms", "-6 dB", "50 %". Hz switches to kHz from 1000 and seconds to ms below 1; `"normalized"`
 * shows as a percentage of 1. Understands the symbols (`"Hz"`, `"s"`, `"dB"`, `"%"`, `"st"`) and the DAW words (`"hertz"`, `"seconds"`,
 * `"decibel"`, `"normalized"`, `"percent"`, `"semitones"`); any other unit text follows the number unchanged. Without a unit the number alone.
 */
export function formatParamValue(value: number, unit?: string): string {
  if (Number.isNaN(value)) return "NaN";
  const symbol = unit === undefined || unit === "" ? undefined : (UNIT_SYMBOLS[unit.toLowerCase()] ?? unit);
  if (!Number.isFinite(value)) return `${value < 0 ? "-" : ""}∞${symbol === undefined || symbol === "normalized" ? "" : ` ${symbol}`}`;
  if (symbol === undefined) return digits(value);
  if (symbol === "Hz" && Math.abs(value) >= 1000) return `${digits(value / 1000)} kHz`;
  if (symbol === "s" && Math.abs(value) < 1) return `${digits(value * 1000)} ms`;
  if (symbol === "normalized") return `${digits(value * 100)} %`;
  return `${digits(value)} ${symbol}`;
}
