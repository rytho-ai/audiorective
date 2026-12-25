export { proposeKeyAndMeter } from "./analysis";
export type { BeatsAnalysis, KeyAndMeterProposal } from "./analysis";
export { builtinRegistry } from "./builtin";
export { GUITAR_MARK_IDS, isGuitarMark, withoutStrayGuitarMarks } from "./technique";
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
export { fingerNotes } from "./fingering";
export type { FingerNote, FingerOptions } from "./fingering";
export { INSTRUMENTS, MAX_FRET, acceptsGuitarMarks, finger, isKit, isTab, writtenKey } from "./instruments";
export type { Fret, Instrument, InstrumentId, StaffSpec } from "./instruments";
export { KEY_NAMES, MAJOR_KEYS, MAX_FIFTHS, MIN_FIFTHS, keyLabel, keyName, signatureText, tonicName, validFifths } from "./key";
export type { KeyData, KeyMode } from "./key";
export { curveHash, evalAt, fitToDuration, layerClip } from "./layers";
export type { Layer, LayerInput, LayerNote, LayerResult, Layers } from "./layers";
export { LYRIC_MARK, lineOf, lyricStep, lyricTargets, syllablesOf, verseCount, withLine } from "./lyrics";
export type { LyricCursor, LyricData, LyricKey, LyricLine } from "./lyrics";
export {
  defineMark,
  describeMarkData,
  emptyMarks,
  instancesIn,
  playbackOf,
  soundOf,
  sweepMarks,
  validateData,
  withNoteMark,
  withRangeMark,
} from "./marks";
export type {
  DynamicsMode,
  Expression,
  MarkInstance,
  MarkRegistry,
  MarksData,
  NoteLike,
  ControllerEvent,
  PlaybackContext,
  PlaybackEvent,
  TempoDipEvent,
  TempoRampEvent,
  TempoResetEvent,
  Point,
  RangeMark,
  ScoreSettings,
  Sound,
} from "./marks";
export { ACCEL_TARGET, FERMATA_HOLD, PEDAL_LIFT_BEATS, RIT_TARGET, SUSTAIN_CONTROLLER } from "./performance";
export { RAMP_STEP_BEATS, controllerPoints, playedTempo } from "./playback-events";
export type { ControllerPoint } from "./playback-events";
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
  clearVoiceSpan,
  voicesOnStaff,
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
export { jianpuHeader, layoutJianpu } from "./jianpu";
export type {
  Jianpu,
  JianpuAccidental,
  JianpuElement,
  JianpuHeader,
  JianpuMeasure,
  JianpuOptions,
  JianpuPitch,
  JianpuTuplet,
  JianpuVoice,
} from "./jianpu";
export { OVERLAP, assignVoices } from "./voices";
export type { Voice, VoiceNote } from "./voices";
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
