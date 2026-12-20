/**
 * Key and meter proposed from analysis results. Pure functions, no audio and no VexFlow, and no import of the analysis
 * package: the input types below describe the fields of its `KeyResult` and `BeatsResult` (`packages/analysis/src/socket.ts`)
 * that the proposals read, so any object of those shapes is accepted.
 *
 * A proposal changes nothing. The app shows it and writes it only when the person accepts, through `score.setKey` and
 * `score.setTimeSignature`.
 */
import type { KeyData, KeyMode } from "./key";
import { keyName, MAX_FIFTHS, MIN_FIFTHS } from "./key";
import { supportedSignature } from "./meter";
import { checkBpm } from "./tempo";

/** The fields of `KeyResult` this file reads: the tonic as a pitch class name with sharps, the mode, and how far to trust it. */
export type KeyAnalysis = Readonly<{
  tonic: string;
  mode: KeyMode;
  /** From 0 to 1; 0 means no key could be found. */
  confidence: number;
  scores?: readonly Readonly<{ tonic: string; mode: KeyMode; score: number }>[];
}>;

/** The fields of `BeatsResult` this file reads: beat and downbeat times in seconds. */
export type BeatsAnalysis = Readonly<{
  beats: readonly number[];
  downbeats?: readonly number[];
  bpm?: number;
}>;

/** Why there is no proposal. `code` is for a screen to translate; `reason` is the English sentence for agents. */
export type Refusal = Readonly<{
  ok: false;
  code: "low-confidence" | "unknown-tonic" | "few-beats" | "not-increasing" | "uneven" | "bars-disagree" | "bar-length" | "unreadable";
  reason: string;
  /** Numbers the sentence quotes, by name (`confidence`, `beats`, `percent`, `perBar`). */
  detail?: Readonly<Record<string, number>>;
}>;

export type KeyProposal = Readonly<{
  ok: true;
  /** Sharps (positive) or flats (negative) in the signature, as `score.setKey` takes it. */
  fifths: number;
  mode: KeyMode;
  /** "D major", "F# minor". */
  name: string;
  /** The analysis confidence, passed through. */
  confidence: number;
  /** What the person should know: an enharmonic choice, a weak reading, a close alternative. */
  note: string;
  /** The same remarks as codes (`flat-spelling`, `six-accidentals`, `runner-up`, `weak`), for a screen to translate. */
  codes: readonly string[];
  /** The next best key, when the analysis listed one. */
  runnerUp?: string;
}>;

export type MeterProposal = Readonly<{
  ok: true;
  numerator: number;
  denominator: number;
  /** Tempo in quarter notes per minute, rounded to 0.1. */
  bpm: number;
  /** Beats the analyzer counted in one bar. */
  beatsPerBar: number;
  /** Bars the beat grid covered, from the first to the last downbeat. */
  bars: number;
  /** From 0 to 1: the share of bars that had the chosen length, lowered when the meter is a guess. */
  confidence: number;
  /** Why this meter, and what else it could be. */
  note: string;
  /** The same remarks as codes (`drift`, `no-downbeats`, `pulse`, `two`, `three`, `four`, `six-slow`, `irregular`), for a screen to translate. */
  codes: readonly string[];
  /** First and last quarter of the beats, in quarter notes per minute, when the tempo drifts. */
  drift?: Readonly<{ from: number; to: number }>;
}>;

/** A key is refused below this analysis confidence. */
export const KEY_MIN_CONFIDENCE = 0.2;
/** At least this many beats are needed for a meter and a tempo. */
export const MIN_BEATS = 8;
/** More than this share of neighbouring beat intervals differing by over `JUMP` makes the spacing too irregular. */
export const MAX_IRREGULAR = 0.25;
/** Two neighbouring beat intervals differ when one is this much longer than the other (15 per cent). */
export const JUMP = 0.15;
/** At least this share of bars must have the same beat count. */
export const MIN_BAR_AGREEMENT = 0.6;
/** At least this many downbeats (two bars) are needed to count bar lengths. */
export const MIN_DOWNBEATS = 3;
/** The tempo is called drifting when the first and last quarter of the beats differ by more than this (6 per cent). */
export const DRIFT = 0.06;
/** A beat interval under this many seconds is read as an eighth-note pulse when 6, 9 or 12 of them make a bar. */
export const PULSE_SECONDS = 0.4;

const PITCH_CLASS: Record<string, number> = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The signature of a key: sharps or flats. The analysis names a tonic with sharps ("A#" for B flat), so a minor key is
 * read through its relative major and the signature with fewer accidentals is taken: A# major is B flat major (2 flats),
 * C# major (7 sharps) is D flat major (5 flats). F sharp and G flat are six accidentals either way; the sharp name wins.
 */
export function fifthsOf(tonic: string, mode: KeyMode): number | undefined {
  const pc = PITCH_CLASS[tonic];
  if (pc === undefined) return undefined;
  const major = (mode === "minor" ? pc + 3 : pc) % 12;
  const sharp = (major * 7) % 12; // 0 to 11, counted in sharps
  const flat = sharp - 12;
  const options = [sharp, flat].filter((f) => f >= MIN_FIFTHS && f <= MAX_FIFTHS);
  return options.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
}

const asText = (key: KeyData) => keyName(key);

/** The key signature to propose from a key analysis, or why there is none. */
export function proposeKey(result: KeyAnalysis): KeyProposal | Refusal {
  if (!(result.confidence >= KEY_MIN_CONFIDENCE))
    return {
      ok: false,
      code: "low-confidence",
      reason: `The key analysis is not sure enough (confidence ${Number(result.confidence).toFixed(2)}, the least accepted is ${KEY_MIN_CONFIDENCE}).`,
      detail: { confidence: Number(result.confidence) || 0, least: KEY_MIN_CONFIDENCE },
    };
  const fifths = fifthsOf(result.tonic, result.mode);
  if (fifths === undefined) return { ok: false, code: "unknown-tonic", reason: `"${result.tonic}" is not a tonic the score knows (C, C#, D ... B).` };
  const data: KeyData = { fifths, mode: result.mode };
  const notes: string[] = [];
  const codes: string[] = [];
  const say = (code: string, text: string) => (notes.push(text), codes.push(code));
  if (fifths < 0 && result.tonic.includes("#"))
    say("flat-spelling", `The analysis names the tonic ${result.tonic}; written as ${asText(data)}, the simpler signature.`);
  else if (Math.abs(fifths) === 6) say("six-accidentals", "Six sharps and six flats sound the same; the sharp spelling follows the analysis.");
  const second = result.scores?.[1];
  let runnerUp: string | undefined;
  if (second && !(second.tonic === result.tonic && second.mode === result.mode)) {
    const other = fifthsOf(second.tonic, second.mode);
    if (other !== undefined) {
      runnerUp = asText({ fifths: other, mode: second.mode });
      say("runner-up", `Next best: ${runnerUp}.`);
    }
  }
  if (result.confidence < 0.5) say("weak", "A weak reading: check it against the notes.");
  return {
    ok: true,
    fifths,
    mode: result.mode,
    name: asText(data),
    confidence: result.confidence,
    note: notes.join(" "),
    codes,
    ...(runnerUp ? { runnerUp } : {}),
  };
}

/** Bars of a beat grid as beat counts: the beats from one downbeat up to the next. */
function barLengths(beats: readonly number[], downbeats: readonly number[]): number[] {
  const index = (t: number) => {
    let best = -1;
    let gap = Infinity;
    beats.forEach((b, i) => {
      const d = Math.abs(b - t);
      if (d < gap) [best, gap] = [i, d];
    });
    return best;
  };
  const at = downbeats.map(index);
  const out: number[] = [];
  for (let i = 0; i + 1 < at.length; i++) if (at[i] >= 0 && at[i + 1] > at[i]) out.push(at[i + 1] - at[i]);
  return out;
}

/** The time signature and tempo to propose from a beat analysis, or why there is none. */
export function proposeMeter(result: BeatsAnalysis): MeterProposal | Refusal {
  const beats = result.beats.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  if (beats.length < MIN_BEATS)
    return {
      ok: false,
      code: "few-beats",
      reason: `Only ${beats.length} beats: at least ${MIN_BEATS} are needed to read a meter and a tempo.`,
      detail: { beats: beats.length, least: MIN_BEATS },
    };
  const gaps = beats.slice(1).map((t, i) => t - beats[i]);
  if (gaps.some((g) => !(g > 0))) return { ok: false, code: "not-increasing", reason: "The beat times are not strictly increasing." };
  const jumps = gaps.slice(1).filter((g, i) => Math.max(g, gaps[i]) / Math.min(g, gaps[i]) - 1 > JUMP).length;
  if (jumps / (gaps.length - 1) > MAX_IRREGULAR)
    return {
      ok: false,
      code: "uneven",
      reason: `The beats are too uneven to count: ${Math.round((100 * jumps) / (gaps.length - 1))}% of neighbouring intervals differ by more than ${Math.round(JUMP * 100)}% (the most accepted is ${Math.round(MAX_IRREGULAR * 100)}%).`,
      detail: { percent: Math.round((100 * jumps) / (gaps.length - 1)), jump: Math.round(JUMP * 100), most: Math.round(MAX_IRREGULAR * 100) },
    };
  const interval = median(gaps);
  const notes: string[] = [];
  const codes: string[] = [];
  const say = (code: string, text: string) => (notes.push(text), codes.push(code));
  const quarter = Math.max(1, Math.floor(gaps.length / 4));
  const early = median(gaps.slice(0, quarter));
  const late = median(gaps.slice(-quarter));
  let drift: { from: number; to: number } | undefined;
  if (Math.abs(early / late - 1) > DRIFT) {
    drift = { from: round1(60 / early), to: round1(60 / late) };
    say("drift", `The tempo drifts from ${drift.from} to ${drift.to} beats per minute; the median is proposed.`);
  }

  const downbeats = (result.downbeats ?? []).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const lengths = downbeats.length >= MIN_DOWNBEATS ? barLengths(beats, downbeats) : [];
  let perBar = 4;
  let agreement = 0.3;
  if (lengths.length) {
    const counts = new Map<number, number>();
    for (const n of lengths) counts.set(n, (counts.get(n) ?? 0) + 1);
    [perBar] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    agreement = counts.get(perBar)! / lengths.length;
    if (agreement < MIN_BAR_AGREEMENT)
      return {
        ok: false,
        code: "bars-disagree",
        reason: `The bars do not agree: only ${Math.round(agreement * 100)}% have ${perBar} beats (at least ${Math.round(MIN_BAR_AGREEMENT * 100)}% must).`,
        detail: { percent: Math.round(agreement * 100), perBar, least: Math.round(MIN_BAR_AGREEMENT * 100) },
      };
  } else say("no-downbeats", `No downbeats (or fewer than ${MIN_DOWNBEATS}): 4/4 is assumed, the most common meter.`);

  const numerator = perBar;
  let denominator = 4;
  let bpm = 60 / interval;
  const pulse = interval < PULSE_SECONDS;
  if ([6, 9, 12].includes(perBar) && pulse) {
    // Many fast pulses to a bar group in threes: an eighth-note pulse of a compound meter. Two pulses make a quarter.
    denominator = 8;
    bpm = 30 / interval;
    say(
      "pulse",
      `${perBar} fast pulses to a bar in threes read as ${perBar}/8 (three pulses make a dotted-quarter beat); tempo is counted in quarter notes, two pulses each.`,
    );
  } else if (perBar === 2)
    say("two", "Two beats to a bar: 2/4. It could be 6/8 counted in dotted quarters; the result has no sub-beats to tell them apart.");
  else if (perBar === 3)
    say("three", "Three beats to a bar: 3/4. It could be 9/8 counted in dotted quarters; the result has no sub-beats to tell them apart.");
  else if (perBar === 4) say("four", "Four beats to a bar: 4/4.");
  else if (perBar === 6)
    say("six-slow", "Six slow beats to a bar: 6/4. It could also be 3/4 or 6/8; the result has no sub-beats to tell them apart.");
  if (!supportedSignature(numerator, denominator) || ![2, 3, 4, 5, 6, 7, 9, 12].includes(perBar))
    return {
      ok: false,
      code: "bar-length",
      reason: `A bar of ${perBar} beats is not a meter the score proposes (2, 3, 4, 5, 6, 7, 9 or 12 beats).`,
      detail: { perBar },
    };
  if (perBar === 5 || perBar === 7) say("irregular", `${perBar}/4 is an irregular meter; check how the bar is grouped.`);
  const confidence = lengths.length ? agreement : 0.3;
  return {
    ok: true,
    numerator,
    denominator,
    bpm: round1(bpm),
    beatsPerBar: perBar,
    bars: lengths.length,
    confidence: Math.round(confidence * 100) / 100,
    note: notes.join(" "),
    codes,
    ...(drift ? { drift } : {}),
  };
}

export type KeyAndMeterProposal = Readonly<{
  key?: KeyProposal | Refusal;
  meter?: MeterProposal | Refusal;
  /** The `score` operations that apply the accepted parts, with their arguments. */
  apply: readonly Readonly<{ operation: "score.setKey" | "score.setTimeSignature" | "score.setTempo"; args: Readonly<Record<string, unknown>> }>[];
  /** Why the input was refused outright (not JSON of the shapes above), when it was. */
  error?: string;
}>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Read a key analysis from loose JSON: the fields `proposeKey` needs, or why not. */
export function readKeyAnalysis(raw: unknown): KeyAnalysis | string {
  if (!isRecord(raw)) return "The key result must be an object { tonic, mode, confidence }.";
  const { tonic, mode, confidence } = raw;
  if (typeof tonic !== "string" || !(tonic in PITCH_CLASS)) return 'The key result needs a "tonic" such as "C", "F#" or "A#".';
  if (mode !== "major" && mode !== "minor") return 'The key result needs a "mode" of "major" or "minor".';
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1)) return 'The key result needs a "confidence" from 0 to 1.';
  const scores = Array.isArray(raw.scores)
    ? raw.scores.filter(
        (s): s is { tonic: string; mode: KeyMode; score: number } =>
          isRecord(s) && typeof s.tonic === "string" && (s.mode === "major" || s.mode === "minor") && typeof s.score === "number",
      )
    : undefined;
  return { tonic, mode, confidence, ...(scores ? { scores } : {}) };
}

/** Read a beat analysis from loose JSON: the fields `proposeMeter` needs, or why not. */
export function readBeatsAnalysis(raw: unknown): BeatsAnalysis | string {
  if (!isRecord(raw) || !Array.isArray(raw.beats) || raw.beats.some((t) => typeof t !== "number" || !Number.isFinite(t)))
    return 'The beats result must be an object with "beats", a list of times in seconds.';
  if (raw.downbeats !== undefined && (!Array.isArray(raw.downbeats) || raw.downbeats.some((t) => typeof t !== "number" || !Number.isFinite(t))))
    return 'The "downbeats" of the beats result must be a list of times in seconds.';
  return {
    beats: raw.beats as number[],
    ...(raw.downbeats ? { downbeats: raw.downbeats as number[] } : {}),
    ...(typeof raw.bpm === "number" ? { bpm: raw.bpm } : {}),
  };
}

/**
 * Propose a key and a meter from analysis results given as JSON: `{ key, beats }`, or a bare key result, or a bare
 * beats result. Reads only; `apply` lists the `score.setKey`, `score.setTimeSignature` and `score.setTempo` calls that would write it.
 */
export function proposeKeyAndMeter(input: unknown): KeyAndMeterProposal {
  const wrapped = isRecord(input) && ("key" in input || (input.beats !== undefined && !Array.isArray(input.beats)));
  const keyRaw = wrapped ? input.key : isRecord(input) && "tonic" in input ? input : undefined;
  const beatsRaw = wrapped ? input.beats : isRecord(input) && Array.isArray(input.beats) ? input : undefined;
  if (keyRaw === undefined && beatsRaw === undefined)
    return {
      apply: [],
      error:
        'Nothing to read: give a key result ({ "tonic", "mode", "confidence" }), a beats result ({ "beats", "downbeats" }), or an object holding either as "key" and "beats".',
    };
  const out: { key?: KeyProposal | Refusal; meter?: MeterProposal | Refusal; apply: KeyAndMeterProposal["apply"]; error?: string } = { apply: [] };
  const apply: { operation: "score.setKey" | "score.setTimeSignature" | "score.setTempo"; args: Record<string, unknown> }[] = [];
  if (keyRaw !== undefined) {
    const key = readKeyAnalysis(keyRaw);
    out.key = typeof key === "string" ? { ok: false, code: "unreadable", reason: key } : proposeKey(key);
    if (out.key.ok) apply.push({ operation: "score.setKey", args: { fifths: out.key.fifths, mode: out.key.mode } });
  }
  if (beatsRaw !== undefined) {
    const beats = readBeatsAnalysis(beatsRaw);
    out.meter = typeof beats === "string" ? { ok: false, code: "unreadable", reason: beats } : proposeMeter(beats);
    if (out.meter.ok) {
      apply.push({ operation: "score.setTimeSignature", args: { numerator: out.meter.numerator, denominator: out.meter.denominator } });
      // A tempo outside what the score offers is reported with the meter but not applied.
      if (checkBpm(out.meter.bpm) === null) apply.push({ operation: "score.setTempo", args: { bpm: out.meter.bpm } });
    }
  }
  return { ...out, apply };
}
