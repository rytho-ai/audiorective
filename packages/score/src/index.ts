export { proposeKeyAndMeter } from "./analysis";
export type { BeatsAnalysis, KeyAndMeterProposal } from "./analysis";
export { builtinRegistry } from "./builtin";
export {
  DRUM_CELLS,
  DRUM_PATTERNS,
  DRUM_RING_SECONDS,
  GM_DRUMS,
  drawDrumEvent,
  drumForKey,
  keyForShortcut,
  layoutDrumStaff,
  neighbourKey,
  parseDrumPattern,
  planDrumEntry,
} from "./drums";
export type { DrumEvent, DrumMap, DrumPiece, PatternOptions } from "./drums";
export { LEVELS, LEVEL_FACTOR } from "./dynamics";
export { INSTRUMENTS, finger, isKit, isTab, writtenKey } from "./instruments";
export type { Fret, Instrument, InstrumentId, StaffSpec } from "./instruments";
export { KEY_NAMES, MAJOR_KEYS, MAX_FIFTHS, MIN_FIFTHS, keyLabel, keyName, signatureText, tonicName, validFifths } from "./key";
export type { KeyData, KeyMode } from "./key";
export { curveHash, evalAt, fitToDuration, layerClip } from "./layers";
export type { Layer, LayerInput, LayerNote, LayerResult, Layers } from "./layers";
export { LYRIC_MARK, lineOf, lyricStep, lyricTargets, syllablesOf, verseCount, withLine } from "./lyrics";
export type { LyricCursor, LyricData, LyricKey, LyricLine } from "./lyrics";
export { defineMark, emptyMarks, instancesIn, soundOf, sweepMarks, validateData, withNoteMark, withRangeMark } from "./marks";
export type { DynamicsMode, Expression, MarkRegistry, MarksData, NoteLike, Point, RangeMark, ScoreSettings, Sound } from "./marks";
export {
  TICKS_PER_BEAT,
  beatsOf,
  buildMeasureMap,
  buildMeasureMapFor,
  describeMeter,
  isThroughout,
  locate,
  measureAtBeat,
  measureAtTick,
  measureSpan,
  meterText,
  signatureName,
  supportedSignature,
  toBeats,
  toTicks,
  uniformMap,
} from "./meter";
export type { Measure, MeasureMap, Signature, SignatureChange } from "./meter";
export {
  DURATIONS,
  alterText,
  clearSpan,
  layoutStaff,
  parseSpelledName,
  pitchForLetter,
  pitchName,
  pitchOfName,
  resolveSpelling,
  spell,
  spellingFits,
  spellingOf,
  spellingsOf,
} from "./notation";
export type { SourceNote, Spelled, SpelledName, Spelling, WrittenEvent } from "./notation";
export { planRange } from "./range";
export type { RangeNote, RangePlan, WantedNote } from "./range";
export { asciiName, readScore } from "./read";
export type { ReadPart } from "./read";
export { checkMeasureMarks, jumpText, marksAt, trimRepeats, withMeasureMarks } from "./repeat-edit";
export { playbackOrder, unrollNotes } from "./repeats";
export type { JumpKind, MeasureMarks, PlaybackResult, Problem, ProblemCode, RepeatMarks } from "./repeats";
export { commandApplies, onStaff, staffMiddle } from "./staff";
export type { StaffCommand } from "./staff";
export { sweepRecords } from "./sweep";
export { MAX_BPM, MIN_BPM, beatOfPosition, bpmText, checkBpm, clampBpm, describeTempo, positionOfBeat } from "./tempo";
export type { MeasurePosition, TempoPoint } from "./tempo";
export { firstPlayedBeat, unrollPlan, writtenAt } from "./unroll";
export type { UnrollPlan } from "./unroll";
