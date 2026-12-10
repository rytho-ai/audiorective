import { AnalysisResultError } from "./errors";
import { isRecord, timeList, type GateContext } from "./gate-context";
import type {
  BeatsResult,
  ChordsResult,
  KeyCandidate,
  KeyMode,
  KeyResult,
  KeyTonic,
  LoudnessResult,
  OnsetsResult,
  PitchFrame,
  PitchResult,
  Tag,
  TagsResult,
  TempoCandidate,
} from "./socket";

/** The gate of each built-in kind. Held apart from the registry's users so importing any entry seeds the registry. */
function normalizeOnsets(raw: unknown, duration: number): OnsetsResult {
  if (!isRecord(raw)) throw new AnalysisResultError("onsets", "result", "must be an object");
  return { times: timeList("onsets", "times", raw.times, duration) };
}

/** Checks the tempo candidates: finite `bpm` above 0, `weight` from 0 to 1, weights not increasing. */
function tempoCandidateList(value: unknown): TempoCandidate[] {
  if (!Array.isArray(value)) throw new AnalysisResultError("beats", "tempoCandidates", "must be an array of { bpm, weight }");
  const list: TempoCandidate[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const at = `tempoCandidates[${i}]`;
    if (!isRecord(item)) throw new AnalysisResultError("beats", at, "must be an object { bpm, weight }");
    const { bpm, weight } = item;
    if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0)
      throw new AnalysisResultError("beats", `${at}.bpm`, "must be a finite number above 0");
    if (typeof weight !== "number" || !(weight >= 0 && weight <= 1))
      throw new AnalysisResultError("beats", `${at}.weight`, "must be a number from 0 to 1");
    if (i > 0 && weight > list[i - 1].weight)
      throw new AnalysisResultError("beats", `${at}.weight`, "must not be larger than the weight before it (most likely first)");
    list.push({ bpm, weight });
  }
  return list;
}

function normalizeBeats(raw: unknown, duration: number): BeatsResult {
  if (!isRecord(raw)) throw new AnalysisResultError("beats", "result", "must be an object");
  const beats = timeList("beats", "beats", raw.beats, duration);
  const result: { beats: number[]; downbeats?: number[]; bpm?: number; tempoCandidates?: TempoCandidate[] } = { beats };
  if (raw.downbeats !== undefined) {
    const downbeats = timeList("beats", "downbeats", raw.downbeats, duration);
    const known = new Set(beats);
    const stray = downbeats.findIndex((time) => !known.has(time));
    if (stray !== -1) throw new AnalysisResultError("beats", `downbeats[${stray}]`, "must also be one of the beats");
    result.downbeats = downbeats;
  }
  if (raw.bpm !== undefined) {
    if (typeof raw.bpm !== "number" || !Number.isFinite(raw.bpm) || raw.bpm <= 0)
      throw new AnalysisResultError("beats", "bpm", "must be a finite number above 0");
    result.bpm = raw.bpm;
  }
  if (raw.tempoCandidates !== undefined) result.tempoCandidates = tempoCandidateList(raw.tempoCandidates);
  return result;
}

/** A level that is `null` for audio where it is undefined (silence), else a finite number. A missing field counts as `null`. */
function levelOrNull(field: string, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new AnalysisResultError("loudness", field, "must be null or a finite number");
  return value;
}

function normalizeLoudness(raw: unknown): LoudnessResult {
  if (!isRecord(raw)) throw new AnalysisResultError("loudness", "result", "must be an object");
  return {
    integratedLUFS: levelOrNull("integratedLUFS", raw.integratedLUFS),
    truePeakDbTP: levelOrNull("truePeakDbTP", raw.truePeakDbTP),
    samplePeakDbFS: levelOrNull("samplePeakDbFS", raw.samplePeakDbFS),
  };
}

export const PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
const KEY_TONICS: readonly string[] = PITCH_CLASSES;
const KEY_MODES: readonly string[] = ["major", "minor"];

function keyName(kind: "key", field: string, value: unknown, allowed: readonly string[], what: string): string {
  if (typeof value !== "string" || !allowed.includes(value)) throw new AnalysisResultError(kind, field, `must be ${what}`);
  return value;
}

/** Checks the candidate list: valid keys, finite scores, no key twice, scores not increasing (best first). */
function keyCandidateList(value: unknown): KeyCandidate[] {
  if (!Array.isArray(value)) throw new AnalysisResultError("key", "scores", "must be an array of { tonic, mode, score }");
  const list: KeyCandidate[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const at = `scores[${i}]`;
    if (!isRecord(item)) throw new AnalysisResultError("key", at, "must be an object { tonic, mode, score }");
    const tonic = keyName(
      "key",
      `${at}.tonic`,
      item.tonic,
      KEY_TONICS,
      'one of "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"',
    ) as KeyTonic;
    const mode = keyName("key", `${at}.mode`, item.mode, KEY_MODES, '"major" or "minor"') as KeyMode;
    const { score } = item;
    if (typeof score !== "number" || !Number.isFinite(score)) throw new AnalysisResultError("key", `${at}.score`, "must be a finite number");
    if (seen.has(`${tonic} ${mode}`)) throw new AnalysisResultError("key", at, "must not repeat a key listed before it");
    seen.add(`${tonic} ${mode}`);
    if (i > 0 && score > list[i - 1].score)
      throw new AnalysisResultError("key", `${at}.score`, "must not be larger than the score before it (best first)");
    list.push({ tonic, mode, score });
  }
  return list;
}

function normalizeKey(raw: unknown): KeyResult {
  if (!isRecord(raw)) throw new AnalysisResultError("key", "result", "must be an object");
  const tonic = keyName("key", "tonic", raw.tonic, KEY_TONICS, 'one of "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"') as KeyTonic;
  const mode = keyName("key", "mode", raw.mode, KEY_MODES, '"major" or "minor"') as KeyMode;
  const { confidence } = raw;
  if (typeof confidence !== "number" || !(confidence >= 0 && confidence <= 1))
    throw new AnalysisResultError("key", "confidence", "must be a number from 0 to 1");
  const result: { tonic: KeyTonic; mode: KeyMode; confidence: number; scores?: KeyCandidate[] } = { tonic, mode, confidence };
  if (raw.scores !== undefined) {
    const scores = keyCandidateList(raw.scores);
    if (scores.length > 0 && (scores[0].tonic !== tonic || scores[0].mode !== mode))
      throw new AnalysisResultError("key", "scores[0]", "must be the same key as tonic and mode");
    result.scores = scores;
  }
  return result;
}

function normalizeTags(raw: unknown, { fail, number, string }: GateContext): TagsResult {
  if (!isRecord(raw)) return fail("result", "must be an object");
  if (!Array.isArray(raw.tags)) return fail("tags", "must be an array of { label, id, score }");
  const tags: Tag[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.tags.length; i++) {
    const item: unknown = raw.tags[i];
    const at = `tags[${i}]`;
    if (!isRecord(item)) return fail(at, "must be an object { label, id, score }");
    const { label, id } = item;
    if (typeof label !== "string" || label === "") return fail(`${at}.label`, "must be a non-empty string");
    if (typeof id !== "string" || id === "") return fail(`${at}.id`, "must be a non-empty string");
    if (seen.has(id)) return fail(`${at}.id`, `must be unique (\`${id}\` is listed before it)`);
    seen.add(id);
    tags.push({ label, id, score: number(`${at}.score`, item.score, { min: 0, max: 1 }) });
  }
  // Array.prototype.sort is stable: equal scores keep the order they came in.
  tags.sort((a, b) => b.score - a.score);
  const vocabulary = string("vocabulary", raw.vocabulary);
  if (vocabulary === "") return fail("vocabulary", "must be a non-empty string");
  return { tags, vocabulary };
}

function normalizeChords(raw: unknown, { fail, spans, string }: GateContext): ChordsResult {
  if (!isRecord(raw)) return fail("result", "must be an object");
  const segments = spans("segments", raw.segments);
  for (let i = 1; i < segments.length; i++)
    if (segments[i].start < segments[i - 1].end) return fail(`segments[${i}].start`, "must not begin before the segment before it ends");
  const vocabulary = string("vocabulary", raw.vocabulary);
  if (vocabulary === "") return fail("vocabulary", "must be a non-empty string");
  return { segments, vocabulary };
}

function normalizePitch(raw: unknown, { fail, number, duration }: GateContext): PitchResult {
  if (!isRecord(raw)) return fail("result", "must be an object");
  const hop = number("hop", raw.hop);
  if (hop <= 0) return fail("hop", "must be above 0");
  if (!Array.isArray(raw.frames)) return fail("frames", "must be an array of { time, hz, clarity }");
  const frames: PitchFrame[] = [];
  for (let i = 0; i < raw.frames.length; i++) {
    const item: unknown = raw.frames[i];
    const at = `frames[${i}]`;
    if (!isRecord(item)) return fail(at, "must be an object { time, hz, clarity }");
    const time = number(`${at}.time`, item.time, { min: 0, max: duration });
    if (i > 0 && time <= frames[i - 1].time) return fail(`${at}.time`, "must be after the frame before it");
    const hz = item.hz === null || item.hz === undefined ? null : number(`${at}.hz`, item.hz);
    if (hz !== null && hz <= 0) return fail(`${at}.hz`, "must be null or above 0");
    frames.push({ time, hz, clarity: number(`${at}.clarity`, item.clarity, { min: 0, max: 1 }) });
  }
  const medianHz = raw.medianHz === null || raw.medianHz === undefined ? null : number("medianHz", raw.medianHz);
  if (medianHz !== null && medianHz <= 0) return fail("medianHz", "must be null or above 0");
  return { hop, frames, medianHz, voicedRatio: number("voicedRatio", raw.voicedRatio, { min: 0, max: 1 }) };
}

export const BUILTIN_GATES = {
  onsets: (raw: unknown, { duration }: GateContext) => normalizeOnsets(raw, duration),
  beats: (raw: unknown, { duration }: GateContext) => normalizeBeats(raw, duration),
  loudness: (raw: unknown) => normalizeLoudness(raw),
  key: (raw: unknown) => normalizeKey(raw),
  tags: normalizeTags,
  chords: normalizeChords,
  pitch: normalizePitch,
};
