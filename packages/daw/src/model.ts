import {
  assertProjectActive,
  collidesWithProjectId,
  importedBundles,
  keptContent,
  preservedEntries,
  markProjectDisposed,
  nextProjectId,
  validateXmlText,
  validProjectId,
} from "./project-persistence";
import {
  snapParameterValue,
  mergeParameterValues,
  isEffectLaneParameter,
  effectSlotParameters,
  effectDeviceId,
  sameParameterTables,
  splitEffectDeviceId,
  splitMixerDeviceId,
  splitGeneratorDeviceId,
  withEffectParameter,
  type DeviceParameterRecord,
} from "./device-parameters";
import { normalizeTrackGenerator, type TrackGenerator } from "./generator";
import { normalizeTuning, type Tuning } from "./tuning";
import { normalizeTrackPatch, replacePatch, splitPatchDeviceId, withPatchParameter, type TrackPatch, type TrackPatchInput } from "./rack-patch";
import { isModuleId, splitRef, type ParamValue, type Patch } from "@audiorective/rack";
import { MAX_ROUTE_DEPTH, modulationAfterEffects, modulationWithPatch, noModulation, normalizeModulation, type TrackModulation } from "./modulation";
import {
  checkTrackLoops,
  SIDECHAIN_TAPS,
  sidechainSources,
  trackSidechains,
  withSidechain,
  type SidechainSource,
  type SidechainSources,
  type SidechainTap,
  type TrackSidechain,
} from "./sidechain";
import { normalizeTrackSampler, sameTrackSampler, type TrackSampler, type TrackSamplerInput } from "./track-sampler";
import {
  normalizeEffects,
  normalizeEffectPreset,
  retainEffectMacroTargets,
  type EffectSlot,
  type EffectMacroSettings,
  type EffectPreset,
} from "./effect-preset";
import type { PCMData } from "@audiorective/core";
import { batch, Cell, readonlyCell, ReadonlyCell, untracked } from "@audiorective/core";
import { AutomationCurve, type AutomationPoint } from "@audiorective/core/automation";
import { normalizeAutomationPoint } from "@audiorective/core/internal";
import { controllerLaneKey, normalizeControllerLane, type ControllerLane } from "./controller-lane";
import { compileMidiPlaybackEvents, controllerStateKey, MidiClip as MidiNotes, sliceExpression } from "@audiorective/midi";
import type { MidiNote, MidiPlaybackEvent, MidiTake, NoteInit } from "@audiorective/midi";
import { AudioMedia } from "./media";
import {
  checkOperationArguments,
  freezeJson,
  thawJson,
  type ExtensionDefinition,
  type ExtensionSummary,
  type JsonValue,
  type ProjectExtension,
  type ProjectOperation,
  type ProjectOperations,
} from "./extensions";
import { TempoMap } from "./tempo-map";
import { MeterMap, type TimeSignatureChange } from "./meter-map";
import { rippleDelete as rippleDeleteRange } from "./ripple-delete";
import type { TempoChange } from "./tempo-map";
import { ClipTimeMap, normalizeClipAnchors, type ClipStretchAnchor } from "./clip-time-map";
import {
  normalizeClipWarp,
  placeClipWarp,
  shiftClipWarp,
  warpBeatToSource,
  warpContentBeat,
  warpSourceToBeat,
  type AudioClipWarp,
  type WarpMarker,
} from "./clip-warp";
import { normalizeClipEnvelope, unityClipEnvelope, type ClipEnvelope } from "./clip-envelope";
import {
  findProjectClips,
  ProjectEditConflict,
  ProjectEditFailure,
  projectOverview,
  runProjectEdits,
  type ProjectClipQuery,
  type ProjectClipSummary,
  type ProjectEditRun,
  type HistoryEntrySummary,
  type ProjectEditReceipt,
  type ProjectEditSongPart,
  type ProjectEditRequest,
  type ProjectOverview,
  type ProjectVersion,
  type BeatRange,
  type SecondsRange,
  type TimeRange,
} from "./project-edits";
import { varispeedAudio } from "./varispeed";
import { audioLoopFrames, audioLoopSourceFrame, midiContentAt, midiPasses } from "./clip-loop";
import { emptySession, registerSessionReader, slotKey, splitSlotKey, type SessionScene, type SessionState } from "./session-state";

export type TrackKind = "audio" | "midi" | "bus";
export type BusRole = "submix" | "effect";
export type ProjectSend = Readonly<{
  /** Opaque ID of the destination bus track; routes must not form cycles. */
  busId: string;
  /** Finite post-fader send gain, 0..∞ linear with 1 for unity. */
  gain: number;
}>;
export type TrackRouting = Readonly<{
  /** Opaque destination bus ID, or null to route directly to the master. */
  outputBusId: string | null;
  /** Post-fader sends to distinct bus tracks; empty for no sends and cycles are rejected. */
  sends: readonly ProjectSend[];
}>;
const masterRouting: TrackRouting = Object.freeze({ outputBusId: null, sends: Object.freeze([]) });
/** A MIDI message in content beats, before the clip window is applied. */
export type ProjectMidiEvent = Readonly<{
  /** Non-negative position in MIDI content beats, before applying the clip source offset or loop. */
  time: number;
  /** Non-empty MIDI message bytes copied on input; velocity bytes use MIDI wire units. */
  data: Uint8Array;
  /** Opaque associated note ID when provided; omitted for unassociated events and later loop passes. */
  noteId?: string;
}>;
/** In-memory audio: PCM channels at a sample rate. `addAudioClip` copies the Float32 channels, and `saveDawProject` writes them as interleaved 32-bit float WAV, keeping the sample values. */
export type ProjectAudio = Pick<PCMData, "sampleRate" | "channels">;
export type ProjectMarker = Readonly<{
  /** Position in project seconds. */
  time: number;
  name: string;
}>;

/**
 * An in-memory source. Treat a clip's `channels` as borrowed, read-only PCM: changing its typed arrays in place bypasses Project revisions and the buffer cache.
 * A Workspace reuses one cached `AudioBuffer` for the same channel window, and moving a clip or changing its envelope keeps that buffer.
 */
export type PcmAudioSource = ProjectAudio &
  Readonly<{
    /** Excluded in this union branch; omit this field. */
    media?: never;
  }>;
export type MediaAudioSource = Readonly<{
  /** Positive integer sample rate in hertz, matching the backing media. */
  sampleRate: number;
  /** File-backed recording from which the clip reads its frame window. */
  media: AudioMedia;
  /** Inclusive zero-based sample frame per channel in the backing recording. */
  startFrame: number;
  /** Positive sample frame count per channel; the window must fit the backing media. */
  frameCount: number;
  /** Excluded in this union branch; omit this field. */
  channels?: never;
}>;
export type AudioClipSource = PcmAudioSource | MediaAudioSource;
/**
 * Where an audio window sits inside its whole recording: every audio clip is a window over a longer recording, so `resizeClip` may reveal audio from `clip.time - sourceOffset` to `clip.time - sourceOffset + sourceLength`.
 * Splitting, resizing and moving keep the recording, and a PCM clip's samples after an extension equal the original take. A file-backed clip's recording is its `AudioMedia`, and its offset comes from `startFrame`.
 * `duplicateClip` and `addAudioClip` start a new recording from the clip's current window. For a time-stretched clip `clip.stretch.source` carries the same two fields: the stretch source is a window of the original recording.
 */
export type AudioSourceSpan = Readonly<{
  /** Seconds into its recording where this audio begins. */
  sourceOffset: number;
  /** Total seconds of the recording this audio is a window of. */
  sourceLength: number;
}>;
/** What a caller supplies to stretch a clip. The project describes the stored source with `sourceOffset` and `sourceLength`. */
export type AudioClipStretchInit = Readonly<{
  /** Positive finite output-duration/source-duration ratio; 1 leaves the overall duration unchanged. */
  ratio: number;
  /** Original audio window before stretching, retained so later stretches do not compound processing. */
  source: AudioClipSource;
  /** Interior source/output sample-frame anchors; omitted for a uniform stretch with implicit endpoints. */
  anchors?: readonly ClipStretchAnchor[];
}>;
export type AudioClipStretch = Readonly<{
  /** Positive finite output-duration/source-duration ratio; 1 leaves the overall duration unchanged. */
  ratio: number;
  /** Original audio window with its offset and total length in recording seconds. */
  source: AudioClipSource & AudioSourceSpan;
  /** Interior source/output sample-frame anchors; omitted for a uniform stretch with implicit endpoints. */
  anchors?: readonly ClipStretchAnchor[];
}>;
export type AudioClipGainAutomation = Readonly<{
  /**
   * Original source seconds at the start of this clip's current window. Point times are source seconds; on a looped clip they are positions
   * in the recording, so the curve repeats with every pass of the loop.
   */
  sourceStart: number;
  /** Gain curve in original recording seconds with finite linear gains 0..∞; an empty list clears automation. */
  points: readonly AutomationPoint[];
}>;

export type AudioClipOptions = {
  /** Opaque unique clip ID; omitted to allocate a new project ID. */
  id?: string;
  /** Optional display name; omitted or blank to leave the clip unnamed. */
  name?: string;
  /** Clip gain and fades in seconds; omitted for unity gain and no fades. */
  envelope?: ClipEnvelope;
  /** Original source and stretch map; omitted for unstretched audio. */
  stretch?: AudioClipStretchInit;
  /** Gain curve in original recording seconds; omitted for no clip gain automation. */
  gainAutomation?: AudioClipGainAutomation;
  /** Put the clip on the beat grid: the markers set its shape and `time` is the project beat where its window starts (see `AudioClipWarp`). Not with `stretch`. */
  warp?: AudioClipWarp;
};

export interface AudioClipBase extends AudioSourceSpan {
  readonly kind: "audio";
  readonly id: string;
  /** Position on the project timeline, in seconds; in project beats when the clip has a `warp`. */
  readonly time: number;
  /** Length on the project timeline, in seconds (after any stretch); in project beats when the clip has a `warp`; greater than 0. */
  readonly duration: number;
  /** Clip gain and edge fades in seconds; omitted for unity gain and no fades. */
  readonly envelope?: ClipEnvelope;
  /** Gain curve in original recording seconds; omitted for no clip gain automation. */
  readonly gainAutomation?: AudioClipGainAutomation;
  /** Original source and stretch map; omitted for unstretched audio. */
  readonly stretch?: AudioClipStretch;
  /** Beat grid warp: the markers that tie recording seconds to project beats, and the playback mode. A warped clip's `time`, `duration` and `loop` are project beats. Set with `Project.setClipWarp`. */
  readonly warp?: AudioClipWarp;
  /**
   * The part of the recording that repeats. Seconds of the recording (the frame `sourceOffset` uses) for a clip without a `warp`, and beats on the
   * markers' axis for a warped clip. Set with `Project.setClipLoop`.
   */
  readonly loop?: SecondsRange | BeatRange;
}

export type PcmAudioClip = AudioClipBase & PcmAudioSource;
export type MediaAudioClip = AudioClipBase & MediaAudioSource;
export type AudioClip = PcmAudioClip | MediaAudioClip;
export const audioChannelCount = (source: AudioClipSource): number => (source.media ? source.media.channelCount : source.channels.length);
export const audioFrameCount = (source: AudioClipSource): number => (source.media ? source.frameCount : source.channels[0].length);

/** Seconds in the source before stretch, for this clip's current window. */
function audioClipSourceDuration(clip: AudioClip): number {
  return clip.stretch ? audioFrameCount(clip.stretch.source) / clip.sampleRate : clip.duration;
}

/** The `ClipTimeMap` between the clip's recording window and its place on the timeline, in clip-local seconds (0 is the clip's start); it includes stretch anchors, and without a stretch it is the identity. */
export function audioClipTimeMap(clip: AudioClip): ClipTimeMap {
  return new ClipTimeMap(audioClipSourceDuration(clip), clip.duration, clip.stretch?.anchors ?? [], clip.sampleRate);
}

/** The curve with its last point's `shape` set to `"hold"`: nothing follows it, so it has no shape of its own (a DAWproject file cannot carry one either). Frozen. */
function holdAtEnd(points: readonly AutomationPoint[]): readonly AutomationPoint[] {
  const last = points.at(-1);
  // A step has no bend: the point that ends the curve drops its `curve` with its shape.
  return Object.freeze(
    last && last.shape !== "hold" ? [...points.slice(0, -1), Object.freeze({ time: last.time, value: last.value, shape: "hold" as const })] : points,
  );
}

export function normalizeClipGainAutomation(automation: AudioClipGainAutomation | undefined): AudioClipGainAutomation | undefined {
  if (automation === undefined) return;
  if (
    !automation ||
    !validTime(automation.sourceStart) ||
    !Array.isArray(automation.points) ||
    Array.from(automation.points).some((point) => !point || !Number.isFinite(Math.fround(point.value)) || point.value < 0)
  )
    throw new RangeError("Audio clip gain automation needs a non-negative source start and non-negative finite gains.");
  if (!automation.points.length) return;
  return Object.freeze({ sourceStart: automation.sourceStart, points: holdAtEnd(new AutomationCurve(automation.points).value) });
}

/** The whole recording behind a PCM window, found from the window's first channel. */
const pcmRecordings = new WeakMap<Float32Array, { channels: readonly Float32Array[]; offset: number }>();
/** PCM arrays a caller hands over as a window of a recording, so `addAudioClip` keeps them instead of copying. */
const adoptedWindows = new WeakSet<Float32Array>();
const outsideRecording = () => new RangeError("Project clip edges must stay inside its recording.");

function recordingOf(source: AudioClipSource): { channels?: readonly Float32Array[]; offset: number; frames: number } {
  if (source.media) return { offset: source.startFrame, frames: source.media.frameCount };
  const entry = pcmRecordings.get(source.channels[0]);
  return entry
    ? { channels: entry.channels, offset: entry.offset, frames: entry.channels[0].length }
    : { channels: source.channels, offset: 0, frames: source.channels[0].length };
}

function recorded<S extends AudioClipSource>(source: S): S & AudioSourceSpan {
  const { offset, frames } = recordingOf(source);
  return Object.freeze(Object.assign({}, source, { sourceOffset: offset / source.sampleRate, sourceLength: frames / source.sampleRate }));
}

/**
 * Codec access to the whole recording behind a clip: `source` holds all of it, `offset` and `frames` place the clip's window in frames, and `key`
 * is the identity shared by every clip cut from that recording.
 */
export function audioRecording(source: AudioClipSource): { source: AudioClipSource; key: object; offset: number; frames: number } {
  const { channels, offset, frames } = recordingOf(source);
  return source.media
    ? {
        source: Object.freeze({ sampleRate: source.sampleRate, media: source.media, startFrame: 0, frameCount: source.media.frameCount }),
        key: source.media,
        offset,
        frames,
      }
    : { source: Object.freeze({ sampleRate: source.sampleRate, channels: channels! }), key: channels!, offset, frames };
}

/** Cut a window `[from, to)` frames out of a recording, or out of a window of one, keeping the whole recording behind it, for `addAudioClip`. */
export function windowOfRecording(recording: ProjectAudio, from: number, to: number): ProjectAudio {
  const window = sliceAudioSource({ sampleRate: recording.sampleRate, channels: recording.channels }, from, to) as PcmAudioSource;
  adoptedWindows.add(window.channels[0]);
  return window;
}

/** The audio of an in-memory clip for a copy of it: the same window of the same recording, so the copy can reveal what the clip was trimmed by. */
const sharedPcm = (clip: AudioClip & PcmAudioSource): ProjectAudio => windowOfRecording(clip, 0, clip.channels[0].length);

function audioMediaSource(clip: MediaAudioClip): MediaAudioSource {
  return Object.freeze({ sampleRate: clip.sampleRate, media: clip.media, startFrame: clip.startFrame, frameCount: clip.frameCount });
}

/**
 * Runtime access: the part `[start, end)` seconds of the whole recording behind `clip`, as a clip that plays it from time 0 with no fades,
 * stretch or loop. Throws a RangeError unless `0 <= start < end <= recording duration`.
 */
export function recordingWindow(clip: AudioClip, start: number, end: number): AudioClip {
  const { source, frames } = audioRecording(clip.media ? audioMediaSource(clip) : { sampleRate: clip.sampleRate, channels: clip.channels });
  const rate = clip.sampleRate;
  const first = Math.round(start * rate);
  const last = Math.round(end * rate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || first < 0 || first >= last || last > frames)
    throw new RangeError("Workspace audition range must satisfy 0 <= start < end <= the recording's duration.");
  const window = sliceAudioSource(source, first, last, true);
  return Object.freeze({ kind: "audio" as const, id: clip.id, time: 0, duration: (last - first) / rate, ...window }) as AudioClip;
}

function audioSource(clip: AudioClip): AudioClipSource & AudioSourceSpan {
  return recorded(
    clip.media
      ? Object.freeze({ sampleRate: clip.sampleRate, media: clip.media, startFrame: clip.startFrame, frameCount: clip.frameCount })
      : Object.freeze({ sampleRate: clip.sampleRate, channels: clip.channels }),
  );
}

/**
 * A window `[from, to)` in frames of this source's current audio. It may reach outside the current window while it stays inside the recording.
 * With `own`, the window is its own recording: time-stretched audio is saved as the window alone, so it never reveals more.
 */
function sliceAudioSource(source: AudioClipSource, from: number, to: number, own = false): AudioClipSource & AudioSourceSpan {
  if (from >= to) throw new RangeError("Project audio trim needs at least one sample.");
  const recording = own && !source.media ? { channels: source.channels, offset: 0, frames: source.channels[0].length } : recordingOf(source);
  const start = recording.offset + from;
  const end = recording.offset + to;
  if (start < 0 || end > recording.frames) throw outsideRecording();
  if (source.media) return recorded(Object.freeze({ sampleRate: source.sampleRate, media: source.media, startFrame: start, frameCount: to - from }));
  const channels = Object.freeze(recording.channels!.map((channel) => channel.subarray(start, end)));
  if (!own) pcmRecordings.set(channels[0], { channels: recording.channels!, offset: start });
  return recorded(Object.freeze({ sampleRate: source.sampleRate, channels }));
}

function validPcm(audio: ProjectAudio): boolean {
  return (
    Number.isInteger(audio.sampleRate) &&
    audio.sampleRate > 0 &&
    audio.channels.length > 0 &&
    audio.channels.every(
      (channel) => channel instanceof Float32Array && channel.length === audio.channels[0].length && channel.every(Number.isFinite),
    )
  );
}

/**
 * The backing buffers of audio that only stands in for a stretch's render: the varispeed audio a reader gives a clip it could not render. Pieces cut
 * from such a clip share its buffer; a copy of one is marked by `copyVarispeed`. A save stores no render for a clip that plays this audio.
 */
const varispeedBuffers = new WeakSet<object>();

/** Codec access: `clip` plays stand-in varispeed audio, not a render. */
export function markVarispeed(clip: AudioClip): void {
  for (const channel of clip.channels ?? []) varispeedBuffers.add(channel.buffer);
}

/** Codec access: whether `clip` plays stand-in varispeed audio, not a render. */
export const isVarispeed = (clip: AudioClip): boolean => !!clip.channels && varispeedBuffers.has(clip.channels[0].buffer);

/**
 * The backing buffers of stand-in audio a running song made by turning a `"stretch"` warp off: its pitch moved, and a Workspace replaces it with a
 * pitch-preserving render. A `"repitch"` warp turned off is not here, because its pitch is meant to move.
 */
const pitchlessBuffers = new WeakSet<object>();

/** Runtime access: whether `clip` still plays the changed-pitch stand-in left by turning a `"stretch"` warp off. */
export const awaitsPitchRender = (clip: ProjectClip): clip is AudioClip & { stretch: AudioClipStretch } =>
  clip.kind === "audio" && !!clip.stretch && !!clip.channels && pitchlessBuffers.has(clip.channels[0].buffer);

/** A copy of a clip plays the same stand-in audio, so it is marked like the clip. */
function copyVarispeed(from: AudioClip, to: AudioClip): void {
  if (isVarispeed(from)) markVarispeed(to);
  if (awaitsPitchRender(from)) for (const channel of to.channels ?? []) pitchlessBuffers.add(channel.buffer);
}

/** A copy of a clip shares the original window of its stretch instead of copying it, so the copy still names the original recording. */
function sharedStretch(stretch: AudioClipStretch | undefined): AudioClipStretch | undefined {
  if (stretch && !stretch.source.media) adoptedWindows.add(stretch.source.channels[0]);
  return stretch;
}

function normalizeClipStretch(
  stretch: AudioClipStretchInit | undefined,
  sampleRate: number,
  channels: number,
  outputFrames: number,
): AudioClipStretch | undefined {
  if (!stretch) return;
  const { source, ratio } = stretch;
  if (
    !Number.isFinite(ratio) ||
    ratio <= 0 ||
    source.sampleRate !== sampleRate ||
    audioChannelCount(source) !== channels ||
    (source.media
      ? !Number.isSafeInteger(source.startFrame) ||
        !Number.isSafeInteger(source.frameCount) ||
        source.startFrame < 0 ||
        source.frameCount < 1 ||
        source.startFrame + source.frameCount > source.media.frameCount ||
        !(source.media instanceof AudioMedia) ||
        source.media.sampleRate !== sampleRate
      : !validPcm(source) || audioFrameCount(source) < 1)
  )
    throw new RangeError("Project clip stretch needs a compatible original audio window and positive ratio.");
  const anchors = normalizeClipAnchors(stretch.anchors ?? [], audioFrameCount(source), outputFrames);
  // A window the codec cut out of a recording (`windowOfRecording`) stays a window of it, so a save names the recording's own file.
  const adopted = !source.media && adoptedWindows.has(source.channels[0]);
  if (adopted) adoptedWindows.delete(source.channels[0]);
  return Object.freeze({ ratio, source: recorded(adopted ? source : snapshotAudioSource(source)), ...(anchors.length ? { anchors } : {}) });
}

/** Copy a source. With a `recordings` cache the whole recording is copied once and the copy stays a window of it. */
function snapshotAudioSource(source: AudioClipSource, recordings?: Map<readonly Float32Array[], readonly Float32Array[]>): AudioClipSource {
  if (source.media)
    return Object.freeze({ sampleRate: source.sampleRate, media: source.media, startFrame: source.startFrame, frameCount: source.frameCount });
  if (!recordings)
    return Object.freeze({ sampleRate: source.sampleRate, channels: Object.freeze(source.channels.map((channel) => channel.slice())) });
  const { channels: whole, offset } = recordingOf(source);
  let copy = recordings.get(whole!);
  if (!copy) recordings.set(whole!, (copy = Object.freeze(whole!.map((channel) => channel.slice()))));
  const frames = source.channels[0].length;
  const channels = Object.freeze(copy.map((channel) => channel.subarray(offset, offset + frames)));
  pcmRecordings.set(channels[0], { channels: copy, offset });
  return Object.freeze({ sampleRate: source.sampleRate, channels });
}

function snapshotAudioClip(clip: AudioClip, recordings: Map<readonly Float32Array[], readonly Float32Array[]>): AudioClip {
  const stretch =
    clip.stretch && !clip.stretch.source.media
      ? Object.freeze({ ...clip.stretch, source: recorded(snapshotAudioSource(clip.stretch.source, recordings)) })
      : clip.stretch;
  if (clip.media && stretch === clip.stretch) return clip;
  const copy: AudioClip = Object.freeze({
    kind: "audio",
    id: clip.id,
    time: clip.time,
    duration: clip.duration,
    ...recorded(snapshotAudioSource(clip, recordings)),
    ...(clip.envelope ? { envelope: clip.envelope } : {}),
    ...(stretch ? { stretch } : {}),
    ...(clip.gainAutomation ? { gainAutomation: clip.gainAutomation } : {}),
    ...(clip.loop ? { loop: clip.loop } : {}),
    ...(clip.warp ? { warp: clip.warp } : {}),
  });
  copyVarispeed(clip, copy);
  return copy;
}

const midiClipTimes = new WeakMap<MidiClip, Cell<number>>();
/** How many live clips hold each note list: linked clips share one. */
const noteOwners = new WeakMap<MidiNotes, number>();
/** The non-note messages of a note list, shared by every clip placing it (a DAWproject `reference` points at the whole timeline). */
const sharedEvents = new WeakMap<MidiNotes, readonly ProjectMidiEvent[]>();

function normalizeClipName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  if (typeof name !== "string") throw new TypeError("Project clip name must be a string.");
  validateXmlText(name);
  return name.trim() ? name : undefined;
}

/**
 * What a MIDI clip holds: notes and non-note messages in content beats, the clip length and `sourceOffset`, the content beat where the clip's start sits
 * (default 0, may be negative: empty content before the first note).
 */
export type ProjectMidiData = Readonly<{
  /** MIDI notes placed in non-negative content beats, independent of the clip timeline position. */
  notes: readonly NoteInit[];
  /** Non-negative finite clip-window duration in beats, independent of the content length; 0 is empty. */
  duration: number;
  /** Non-note MIDI messages in content beats; omitted for no extra messages. */
  events?: readonly ProjectMidiEvent[];
  /** Content beat at the clip start; default 0, with negative values allowing empty lead-in. */
  sourceOffset?: number;
  /** `"beats"` (default): the clip's position, duration and note and event times are project beats and follow the tempo. `"seconds"`: they are project seconds and stay put when the tempo changes, like an audio clip; a seconds clip has no loop. */
  timeBase?: MidiTimeBase;
}>;
/** The unit of a MIDI clip's position, duration and content times. */
export type MidiTimeBase = "beats" | "seconds";
/** The time base of each note list: linked clips share it. */
const noteTimeBases = new WeakMap<MidiNotes, MidiTimeBase>();

/**
 * A MIDI clip of the project. Everything is in beats: `time` is the position in project beats, `duration` the clip length in beats, and note and
 * event times are content beats. `midi` owns the editable content; the clip plays the window of it from `sourceOffset` to `sourceOffset + duration`
 * (or the loop), cutting notes that cross the edges at playback only. `time`, `duration`, `sourceOffset` and `loop` change only through the project's
 * clip operations (`resizeClip`, `splitClip`, `setClipSourceRange`, ...), which replace the clip.
 */
export class MidiClip {
  /** Always `"midi"`; tells a MIDI clip from an audio clip (`"audio"`). */
  readonly kind = "midi" as const;
  /** The note model: `clip.midi.notes.value`, `clip.midi.edit(draft => ...)`, `clip.midi.setNotes(notes)`. Note selection belongs to the app, not the project. */
  readonly midi: MidiNotes;
  /** The unit of `time`, `duration`, `sourceOffset` and the note and event times: `"beats"` follow the tempo, `"seconds"` stay where they are when it changes (and have no loop). */
  readonly timeBase: MidiTimeBase;
  /** The clip length in its time base (beats by default). */
  readonly duration: number;
  /** The content beat where the clip's start sits: the clip plays content `[sourceOffset, sourceOffset + duration)`. 0 for a new clip; may be negative. */
  readonly sourceOffset: number;
  /** The part of the content that repeats until `duration`, in content beats. Set with `Project.setClipLoop`. */
  readonly loop?: BeatRange;
  private readonly sourceEvents: readonly ProjectMidiEvent[];
  private released = false;

  /** `shared` makes this clip another placement of that note list (`data.notes` and `data.events` are then ignored: the group shares both): edits to either clip are edits to both. */
  constructor(
    /** The clip's unique ID within its Project (for example `"clip-3"`); never reused after the clip is removed. */
    readonly id: string,
    time: number,
    data: ProjectMidiData,
    loop?: BeatRange,
    shared?: MidiNotes,
  ) {
    if (!Number.isFinite(data.duration) || data.duration < 0) throw new RangeError("Project MIDI duration must be finite non-negative beats.");
    midiClipTimes.set(this, new Cell(time));
    this.sourceEvents = shared
      ? (sharedEvents.get(shared) ?? Object.freeze([]))
      : Object.freeze(
          (data.events ?? []).map((event) => {
            if (!Number.isFinite(event.time) || event.time < 0 || !(event.data instanceof Uint8Array) || event.data.length === 0)
              throw new RangeError("Project MIDI events need finite non-negative times and MIDI bytes.");
            return Object.freeze({ time: event.time, data: new Uint8Array(event.data), ...(event.noteId ? { noteId: event.noteId } : {}) });
          }),
        );
    const offset = data.sourceOffset ?? 0;
    if (!Number.isFinite(offset)) throw new RangeError("Project MIDI sourceOffset must be a finite number of beats.");
    const requested = data.timeBase;
    if (requested !== undefined && requested !== "beats" && requested !== "seconds")
      throw new RangeError('Project MIDI timeBase must be "beats" or "seconds".');
    const base = shared ? (noteTimeBases.get(shared) ?? "beats") : (requested ?? "beats");
    if (shared && requested !== undefined && requested !== base)
      throw new Error(`Project can link only MIDI clips with the same time base: the linked notes are in ${base}.`);
    if (base === "seconds" && loop) throw new Error("Project seconds MIDI clips cannot loop: a clip loop is in beats.");
    this.timeBase = base;
    this.duration = data.duration;
    this.sourceOffset = offset;
    if (loop) this.loop = loop;
    this.midi = shared ?? new MidiNotes(data.notes);
    if (!shared) noteTimeBases.set(this.midi, base);
    if (!shared) sharedEvents.set(this.midi, this.sourceEvents);
    noteOwners.set(this.midi, (noteOwners.get(this.midi) ?? 0) + 1);
  }

  /** The position in project beats, or project seconds for a seconds clip. Tracked. */
  get time(): number {
    return midiClipTimes.get(this)!.value;
  }

  /** Copies preserve the clip's event owner when a caller edits returned bytes. */
  get events(): readonly ProjectMidiEvent[] {
    return this.sourceEvents.map((event) => ({ ...event, data: new Uint8Array(event.data) }));
  }

  /**
   * The clip's MIDI messages in order, `beat` in the clip's time base (beats, or seconds for a seconds clip) from the clip's start: the window `[sourceOffset, sourceOffset + duration)` of the content (or its
   * loop passes). A note crossing a window edge is shortened, the latest controller, bend, pressure and program values before the window are carried to its start and to each loop pass start (bank select, program change, controllers, then bend and pressure), and a sustain
   * pedal still down at a pass end is released there, whether or not the content goes on. The stored notes are not changed.
   */
  playbackEvents(): readonly MidiPlaybackEvent[] {
    const source = untracked(() => this.midi.notes.value);
    const notes: MidiNote[] = [];
    const events: { beat: number; data: Uint8Array; noteId?: string }[] = [];
    const isNote = (data: Uint8Array) => (data[0] & 0xf0) === 0x80 || (data[0] & 0xf0) === 0x90;
    for (const pass of midiPasses(this.sourceOffset, this.loop, this.duration)) {
      for (const note of source) {
        if (note.start >= pass.to || (!pass.first && note.start < pass.from)) continue;
        const start = Math.max(note.start, pass.from);
        const end = Math.min(note.start + note.duration, pass.to);
        if (end > start) {
          // A note cut by the window keeps only its expression inside the part that plays, with the curve value at the new start.
          const { expression, ...plain } = note;
          const kept = expression ? sliceExpression(expression, start - note.start, end - start) : undefined;
          notes.push({
            ...plain,
            ...(kept ? { expression: kept } : {}),
            ...(pass.pass ? { id: `${note.id}@${pass.pass}` } : {}),
            start: pass.local + start - pass.from,
            duration: end - start,
          });
        }
      }
      const priors = new Map<string, { data: Uint8Array; time: number; order: number }>();
      let order = 0;
      const sustain = new Map<number, number>();
      const passEvents: { beat: number; data: Uint8Array; noteId?: string }[] = [];
      const replaced = new Set<string>();
      for (const { time, data, noteId } of this.sourceEvents) {
        if ((data[0] & 0xf0) === 0xb0 && data.length >= 3 && data[1] < 120 && (time < pass.to || (pass.clipped && time <= pass.to)) && data[1] === 64)
          sustain.set(data[0] & 15, data[2]);
        const key = controllerStateKey(data);
        if (key !== undefined) {
          if (time < pass.from) {
            const held = priors.get(key);
            if (!held || time >= held.time) priors.set(key, { data, time, order: order++ });
          } else if (time === pass.from) replaced.add(key);
        }
        const inside = time >= pass.from && (time < pass.to || (pass.clipped && time <= pass.to));
        if (!inside || (pass.pass > 0 && isNote(data))) continue;
        passEvents.push({ beat: pass.local + time - pass.from, data, ...(noteId && pass.pass === 0 ? { noteId } : {}) });
      }
      // The state in force at the pass start goes first: bank select, program change, controllers, then bend and pressure.
      const group = (data: Uint8Array) => {
        const status = data[0] & 0xf0;
        return status === 0xb0 ? (data[1] === 0 || data[1] === 32 ? 0 : 2) : status === 0xc0 ? 1 : 3;
      };
      const carried = [...priors]
        .filter(([key]) => !replaced.has(key))
        .map(([, held]) => held)
        .sort((x, y) => group(x.data) - group(y.data) || x.time - y.time || x.order - y.order)
        .map(({ data }) => data);
      for (const data of carried) events.push({ beat: pass.local, data });
      events.push(...passEvents);
      for (const [channel, value] of sustain)
        if (value >= 64) events.push({ beat: pass.local + pass.to - pass.from, data: new Uint8Array([0xb0 | channel, 64, 0]) });
    }
    return compileMidiPlaybackEvents({ events }, { notes, duration: this.duration });
  }

  /** Releases this placement; the shared notes are disposed with the last clip that holds them. */
  /** Release the Project's MIDI clips and history. Safe to call twice; the Project is unusable afterwards. */
  dispose(): void {
    if (this.released) return;
    this.released = true;
    const owners = (noteOwners.get(this.midi) ?? 1) - 1;
    noteOwners.set(this.midi, owners);
    if (owners <= 0) this.midi.dispose();
  }
}

export type ProjectClip = AudioClip | MidiClip;
/** What a plug-in is to its track: `"instrument"` plays the notes, `"effect"` works on the sound that reaches it. */
export type DeviceRole = "instrument" | "effect";
export type WebClapDevice = Readonly<{
  kind: "webclap";
  id: string;
  /** Plug-in identifier used to select the plug-in inside its WebCLAP bundle. */
  pluginId: string;
  name: string;
  /** Plug-in vendor metadata stored in the project. */
  vendor: string;
  /** Plug-in version metadata, independent of the project revision. */
  version: string;
  /** Bundle location hint resolved when opening; an empty hint needs an app-supplied resolver. */
  bundleUrl: string;
  /**
   * What the plug-in says it is. A MIDI track plays its notes into its first device that is not an `"effect"`; when all of them are effects, they work on the sound of the track's built-in instrument.
   * Optional in `addDevice`: a Workspace writes it when it loads the plug-in (no Undo step, no new version), from the plug-in's own CLAP features. Until then a device without a role counts as an instrument.
   */
  role?: DeviceRole;
  /** Opaque plug-in state bytes; an empty array uses the plug-in initial state. */
  state: Uint8Array;
  /**
   * The device's parameter table: id, name, range, default and the value the song sets, for every parameter the plug-in reported. It is empty until a Workspace has loaded the plug-in
   * once (or a file carried it). The table is the authority for these values: after the Workspace loads the plug-in's `state` bytes it writes the table's values into the plug-in, so a value inside the bytes never disagrees with it, and it keeps the table equal to what the plug-in reports.
   * The table is filled from the plug-in's own report the first time a Workspace loads it (no Undo step, no new version) and again when the plug-in reports other parameters; `project.setDeviceState` empties it, and `captureDeviceState` and the plug-in's own state refresh leave it alone. Set a
   * value with `project.setDeviceParameter`.
   */
  parameters: readonly DeviceParameterRecord[];
}>;
export type ProjectDevice = WebClapDevice;
/** What `project.addDevice` takes: a device without the parts the Project assigns; `id`, `state` and `parameters` are optional. */
export type NewDevice = Omit<WebClapDevice, "id" | "state" | "parameters"> & {
  /** Opaque unique device ID; omitted to allocate a new project ID. */
  id?: string;
  /** Opaque plug-in state bytes copied into the project; omitted for an empty initial state. */
  state?: Uint8Array;
  /** Initial parameter table; omitted for an empty table populated when the plug-in is loaded. */
  parameters?: readonly DeviceParameterRecord[];
};
/**
 * One automation lane of one parameter, on the track that owns it: `deviceId` is `effectDeviceId(trackId, slotId)` of an effect on that track (any built-in or custom insert), the ID of a WebCLAP
 * device of that track, `mixerDeviceId(trackId)` (its `pan` and each send level `send:<busId>`) or `generatorDeviceId(trackId)` (a parameter of the track's generator); `parameterId` is a row of that device's parameters, and `points`
 * are in project seconds with values from the row's `min` to `max` (the same point rules as `volumeAutomation`; the last point is stored as `"hold"`). While a lane exists it plays instead of the stored value.
 */
export type ParameterLane = Readonly<{
  /** `effectDeviceId(trackId, slotId)` of an effect, a WebCLAP device ID, `mixerDeviceId(trackId)` or `generatorDeviceId(trackId)`, on the track that holds this lane. */
  deviceId: string;
  /** ID of a parameter of that device: an effect or plug-in parameter row, `pan`, or `send:<busId>`. */
  parameterId: string;
  /** Lane points in project seconds, sorted by time and never empty. */
  points: readonly AutomationPoint[];
}>;
export type ProjectTrack = Readonly<{
  id: string;
  name: string;
  /** The track's colour as lowercase `#rrggbb`, or `null` for none (the default for a new track). Set with `setTrackColor`; it is saved in the DAWproject file's `Track` `color`. Tracked. */
  color: string | null;
  /** Track role: audio clips, MIDI clips, or a routing bus without clips. */
  kind: TrackKind;
  /** Bus purpose, submix or effect; defaults to submix for buses and is absent on other tracks. */
  busRole?: BusRole;
  /** Main output and post-fader sends; new tracks go to the master with no sends. */
  routing: TrackRouting;
  /** Finite linear gain, 0..∞ with 1 for unity; new tracks start at 1. */
  volume: number;
  /** Silences this track even when soloed; new tracks start false. */
  muted: boolean;
  /** Selects this track and its audible routing paths while any solo is active; new tracks start false. */
  solo: boolean;
  /** Stereo position -1..1, left to right; new tracks start centred at 0. */
  pan: number;
  /** Track gain points in project seconds with linear gains 0..∞; empty for no automation. */
  volumeAutomation: readonly AutomationPoint[];
  /** Automation lanes of this track's effect, WebCLAP device and mixer parameters, in the order they were added; empty for none. Set with `setParameterAutomation`. */
  parameterAutomation: readonly ParameterLane[];
  /**
   * MIDI controller movement of a MIDI track (sustain, mod wheel, any controller, pitch bend, pressure, program), one lane per (expression, channel,
   * controller), points in project beats. It plays in Arrangement alongside the track's clips; empty for other tracks. Set with `setControllerLane`.
   */
  controllerLanes: readonly ControllerLane[];
  /**
   * The generator that makes this MIDI track's notes while the Arrangement plays, or `null` for none (always `null` on other tracks). Set with `setTrackGenerator`;
   * its parameter values are set with `setDeviceParameter(generatorDeviceId(trackId), ...)` and automated with `setParameterAutomation`. The notes are made by the app's `GeneratorDefinition`
   * (`WorkspaceOptions.generators`), not stored: `workspace.generatedNotes` reads them, for an app to write into a clip.
   */
  generator: TrackGenerator | null;
  /** This track's own tuning table, or `null` when it follows the song's (`project.tuning`; with neither, 12-TET). Set with `setTrackTuning`. Tracked. */
  tuning: Tuning | null;
  /**
   * The samples this MIDI track plays, saved in the song (`null` for none; always `null` on other tracks). Set with `setTrackSampler`. The track plays its first instrument plug-in (`instrumentDevice`);
   * without one, a `WorkspaceOptions.instruments` entry for the track; without that, this sampler. Tracked.
   */
  sampler: TrackSampler | null;
  /**
   * The patch this MIDI track plays as its instrument, or `null` for none (always `null` on other tracks): modules wired in a rack, with the params it exposes as device parameters
   * (`patchDeviceId(trackId)`). Set with `setTrackPatch`, edit with `editPatch`. The track plays its first instrument plug-in (`instrumentDevice`); without one, a `WorkspaceOptions.instruments` entry for it; without that, this patch; without that, its sampler. Tracked.
   */
  patch: TrackPatch | null;
  /** Ordered WebCLAP device chain; empty when no plug-ins are assigned. */
  devices: readonly ProjectDevice[];
  /** Ordered built-in insert settings; empty for a dry chain. */
  effects: readonly EffectSlot[];
  /** Normalized macro controls and their insert-parameter mappings; empty for none. */
  effectMacros: readonly EffectMacroSettings[];
  /**
   * The modulators that run beside the track's inserts and the routes that move insert parameters: modules of the app's catalog (a synth `Lfo` or `Env`, the Workspace's `song-clock`) with the cables between
   * them, and `"modulatorId.jack"` to `"effectId.parameterId"` routes with a depth. A route never writes a parameter's value; it adds to what is heard. Set with `addTrackModulator`, `addTrackModulationRoute` and the
   * other modulation verbs. Tracked.
   */
  modulation: TrackModulation;
  /** Arrangement clips in their own units: audio in project seconds, MIDI in project beats; excludes Session slots. */
  clips: readonly ProjectClip[];
}>;

/** Everything a Project persists: its structural revision plus each MIDI clip's notes, which the clip's `midi` model owns. */
export type ProjectContent = Readonly<{
  /** Structural revision counter, including live device-state captures. */
  revision: number;
  /** Each MIDI clip's notes by clip ID, with the clip's `duration` in beats. */
  midi: ReadonlyMap<
    string,
    Readonly<{
      /** Frozen note snapshots in content beats, keyed by their owning clip ID. */
      notes: readonly MidiNote[];
      /** Saved MIDI clip-window duration in beats. */
      duration: number;
    }>
  >;
}>;

export type ProjectOptions = Readonly<{
  /** Initial song title; default Untitled. */
  title?: string;
  /** Initial positive finite tempo in quarter-note beats per minute; default 120. */
  bpm?: number;
  /** Initial numerator and power-of-two denominator; default [4, 4], with MeterMap bars counted from 1. */
  signature?: readonly [number, number];
}>;

type ProjectState = Readonly<{
  revision: number;
  /** Counts content commits. A live device-state capture advances `revision` only. */
  edits: number;
  /** Display names by clip ID. Kept off the clip objects so that renaming never looks like an audio change to playback. */
  clipNames: ReadonlyMap<string, string>;
  title: string;
  masterVolume: number;
  /** The song-wide tuning table; `null` is 12-TET with A4 at 440 Hz. */
  tuning: Tuning | null;
  tempoMap: TempoMap;
  meterMap: MeterMap;
  tracks: readonly ProjectTrack[];
  markers: readonly ProjectMarker[];
  /** Extension data by extension id, kept as saved even when no definition is loaded. */
  extensions: ReadonlyMap<string, ExtensionRecord>;
  /** The Session grid: scenes and the clips in their slots. */
  session: SessionState;
}>;

/** One extension's saved data and the format version it was written with. */
export type ExtensionRecord = Readonly<{
  /** Positive integer format version used when the extension data was saved. */
  version: number;
  /** Frozen JSON payload preserved even when the app has no definition for the extension. */
  data: JsonValue;
}>;

/** Whether a clip's `time`, `duration` and loop are project beats: a MIDI clip in beats or a warped audio clip. */
const clipInBeats = (clip: ProjectClip): boolean => (clip.kind === "midi" ? clip.timeBase === "beats" : !!clip.warp);

const clipSeconds = (tempoMap: TempoMap, clip: ProjectClip, localTime = 0): number => {
  const position = clip.time + localTime;
  return clipInBeats(clip) ? tempoMap.beatToSeconds(position) : position;
};

/** A copy of `clips` in start order by project seconds under `tempoMap` (stable for equal starts), frozen. */
function clipsByStart(clips: readonly ProjectClip[], tempoMap: TempoMap): readonly ProjectClip[] {
  const start = new Map(clips.map((clip) => [clip, clipSeconds(tempoMap, clip)]));
  return Object.freeze([...clips].sort((a, b) => start.get(a)! - start.get(b)!));
}

/** What `setClipWarp` takes: a mode, and markers when the clip's own start and end (or its stretch anchors) are not the shape wanted. */
export type ClipWarpInit = Readonly<{
  /** `"stretch"` keeps the pitch; `"repitch"` lets it follow the speed. */
  mode: AudioClipWarp["mode"];
  /** The shape of the warp (see `AudioClipWarp`); only the distances between markers count, the clip keeps its start beat. Omitted to use the clip's current start and end, or its stretch anchors. */
  markers?: readonly WarpMarker[];
}>;

const normalizeWarpError = () => new RangeError('Project clip warp needs mode "stretch" or "repitch".');

/** A fade limit for a clip whose length in seconds is not fixed by its window: a looped warped clip plays as long as its beats last. */
const FADE_ANY = Number.MAX_SAFE_INTEGER;

/** The gain automation of a window that starts `seconds` later in the recording; a start before 0 moves the points instead, as a trim does. */
function shiftedGainAutomation(automation: AudioClipGainAutomation, seconds: number): AudioClipGainAutomation {
  const sourceStart = automation.sourceStart + seconds;
  return sourceStart >= 0
    ? Object.freeze({ sourceStart, points: automation.points })
    : Object.freeze({
        sourceStart: 0,
        points: Object.freeze(automation.points.map((point) => Object.freeze({ ...point, time: point.time - sourceStart }))),
      });
}

/** `track` itself when its clips are in start order under `tempoMap`, else a copy with them in order. */
function withStartOrder(track: ProjectTrack, tempoMap: TempoMap): ProjectTrack {
  const sorted = clipsByStart(track.clips, tempoMap);
  return sorted.every((clip, index) => clip === track.clips[index]) ? track : Object.freeze({ ...track, clips: sorted });
}

const SECONDS_LINK = "Project seconds MIDI clips cannot be linked: copy it without linked, or make a beats clip.";
const validTime = (time: number) => Number.isFinite(time) && time >= 0;

/** The same content (shared `midi`) under another window: a new position, `sourceOffset` or length. */
function midiWindow(clip: MidiClip, id: string, change: Readonly<{ time?: number; sourceOffset?: number; duration?: number }>): MidiClip {
  return new MidiClip(
    id,
    change.time ?? clip.time,
    { notes: [], duration: change.duration ?? clip.duration, sourceOffset: change.sourceOffset ?? clip.sourceOffset },
    clip.loop,
    clip.midi,
  );
}

/** The part `[from, to)` of a MIDI clip in local beats as a clip of its own: independent copies of the content, the loop kept, the window where it plays. */
function midiPiece(clip: MidiClip, id: string, from: number, to: number): MidiClip {
  return new MidiClip(
    id,
    clip.time + from,
    {
      notes: untracked(() => clip.midi.notes.value),
      events: clip.events,
      timeBase: clip.timeBase,
      duration: to - from,
      sourceOffset: from === 0 ? clip.sourceOffset : midiContentAt(clip.sourceOffset, clip.loop, from),
    },
    clip.loop,
  );
}

type ClipLocation = Readonly<{ clip: ProjectClip; track: ProjectTrack }> | Readonly<{ clip: ProjectClip; key: string; track?: undefined }>;

/** The same clip placed at time 0, as a Session slot holds it. */
function atZero(clip: ProjectClip): ProjectClip {
  if (clip.kind === "midi") {
    midiClipTimes.get(clip)!.value = 0;
    return clip;
  }
  return clip.time === 0 ? clip : movedAudio(clip, 0);
}

/** An audio clip at `time` in its own unit; a warped clip takes its markers and loop with it, so its window still starts where it plays. */
function movedAudio(clip: AudioClip, time: number): AudioClip {
  if (!clip.warp) return Object.freeze({ ...clip, time });
  const delta = time - clip.time;
  const loop = clip.loop as BeatRange | undefined;
  return Object.freeze({
    ...clip,
    time,
    warp: shiftClipWarp(clip.warp, delta),
    ...(loop ? { loop: Object.freeze({ startBeat: loop.startBeat + delta, endBeat: loop.endBeat + delta }) } : {}),
  });
}

const HISTORY_LIMIT = 50;
let nextProjectInstance = 1;

/** A clip's place: on a track's timeline, or (with `sceneId`) in a Session slot of that track. */
type EditPlacement = Readonly<{
  trackId: string;
  sceneId?: string;
  clip: ProjectClip;
  time: number;
  name: string | undefined;
  notes?: readonly MidiNote[];
}>;
type EditSide = Readonly<{
  clips: ReadonlyMap<string, EditPlacement>;
  tempoMap: TempoMap;
  meterMap: MeterMap;
  markers: readonly ProjectMarker[];
  automation: ReadonlyMap<string, readonly AutomationPoint[]>;
  extensions: ReadonlyMap<string, ExtensionRecord>;
  /** The Session scenes by id; slot clips are in `clips`. */
  scenes: ReadonlyMap<string, SessionScene>;
  session: SessionState;
  /** Each track's device list, by track ID. */
  devices: ReadonlyMap<string, readonly ProjectDevice[]>;
  /** The tracks in order, by ID. Clips, devices and volume automation are tracked in the maps above; this holds the rest of a track for one that comes back. */
  tracks: ReadonlyMap<string, ProjectTrack>;
  routing: ReadonlyMap<string, TrackRouting>;
  title: string;
  masterVolume: number;
  tuning: Tuning | null;
}>;
type EditEntry = {
  /** Opaque and stable for the life of the entry. */
  readonly id: string;
  readonly label: string;
  readonly author?: string;
  readonly ids: readonly string[];
  readonly tempo: boolean;
  readonly meter: boolean;
  readonly markers: boolean;
  readonly automation: readonly string[];
  readonly extensions: readonly string[];
  /** IDs of the scenes this edit added, removed or renamed. */
  readonly scenes: readonly string[];
  /** IDs of the tracks whose device list (devices added, removed, moved or given another state) this edit changed. */
  readonly devices: readonly string[];
  /** IDs of the tracks this edit added or removed. */
  readonly tracks: readonly string[];
  /** IDs of the tracks that stay and whose routing changed. */
  readonly routing: readonly string[];
  /** IDs of the tracks a reorder (`moveTrack`) moved, as `movedScenes` does for scenes: undo puts each back after its own neighbour and leaves the others alone. */
  readonly order: readonly string[];
  /** For each track that stays, the mixer keys (name, volume, mute, solo, pan, inserts, macros) this edit changed; undo and redo touch only those keys. */
  readonly shells: ReadonlyMap<string, readonly TrackShellKey[]>;
  readonly title: boolean;
  readonly masterVolume: boolean;
  readonly tuning: boolean;
  /**
   * For each MIDI clip (by ID) whose note list this edit changed while the clip kept that same list on both sides, the IDs of the notes it added, removed or changed.
   * The step checks and restores only those notes; a clip not listed here (added, removed or given another note list by the edit) is compared and restored as a whole.
   */
  readonly notes: ReadonlyMap<string, readonly string[]>;
  /**
   * For each extension whose data was a plain object before and after this edit (same format version), the top-level keys the edit changed.
   * The step checks and restores only those keys; an extension not listed here is compared and restored as a whole record.
   */
  readonly extensionKeys: ReadonlyMap<string, readonly string[]>;
  /** IDs of the devices this edit gave another state; every other device keeps the state it has now when the step is applied. */
  readonly deviceStates: ReadonlySet<string>;
  /** For each device this edit changed parameter values of, the IDs of those parameters; every other parameter keeps the value it has now when the step is applied. */
  readonly deviceParameters: ReadonlyMap<string, readonly string[]>;
  before: EditSide;
  after: EditSide;
};

/**
 * The scenes a reorder moved: among the scenes both sides have, those whose predecessor differs (the moved scene and the two that now follow its old and new gaps),
 * so undo puts each back after its own neighbour and leaves scenes it did not touch alone. Empty when the shared scenes keep their order.
 */
function movedScenes(before: readonly { id: string }[], after: readonly { id: string }[]): string[] {
  const inAfter = new Set(after.map((scene) => scene.id));
  const inBefore = new Set(before.map((scene) => scene.id));
  const was = before.filter((scene) => inAfter.has(scene.id)).map((scene) => scene.id);
  const now = after.filter((scene) => inBefore.has(scene.id)).map((scene) => scene.id);
  if (was.every((id, index) => id === now[index])) return [];
  return now.filter((id, index) => was[was.indexOf(id) - 1] !== now[index - 1]);
}

/** Whether the scenes present in both lists come in the same order. */
function sameSceneOrder(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  const inB = new Set(b.map((scene) => scene.id));
  const inA = new Set(a.map((scene) => scene.id));
  const left = a.filter((scene) => inB.has(scene.id));
  const right = b.filter((scene) => inA.has(scene.id));
  return left.every((scene, index) => scene.id === right[index].id);
}

/** Whether two device lists hold the same devices in the same order; `withState` also compares each device's saved state bytes and parameter values. */
function sameDevices(a: readonly ProjectDevice[], b: readonly ProjectDevice[], withState: boolean): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((device, index) => {
        const other = b[index];
        return (
          device === other ||
          (device.id === other.id &&
            device.pluginId === other.pluginId &&
            device.bundleUrl === other.bundleUrl &&
            device.name === other.name &&
            device.vendor === other.vendor &&
            device.version === other.version &&
            (!withState ||
              (device.state.length === other.state.length &&
                device.state.every((byte, i) => byte === other.state[i]) &&
                sameParameterTables(device.parameters, other.parameters))))
        );
      }))
  );
}

/** Whether two notes hold the same id and fields. */
const sameNote = (note: MidiNote, other: MidiNote): boolean =>
  note === other ||
  (note.id === other.id &&
    note.pitch === other.pitch &&
    note.velocity === other.velocity &&
    note.start === other.start &&
    note.duration === other.duration &&
    note.channel === other.channel &&
    note.detune === other.detune &&
    (note.expression === other.expression || sameJson(note.expression, other.expression)));
/** `MidiClip.setNotes` makes a new array, so history compares notes by content. */
const sameNotes = (a: readonly MidiNote[] | undefined, b: readonly MidiNote[] | undefined): boolean =>
  a === b || (!!a && !!b && a.length === b.length && a.every((note, index) => sameNote(note, b[index])));
/** The IDs of the notes that differ between two lists: present in only one, or present in both with other fields. */
function changedNoteIds(before: readonly MidiNote[], after: readonly MidiNote[]): string[] {
  const was = new Map(before.map((note) => [note.id, note] as const));
  const now = new Map(after.map((note) => [note.id, note] as const));
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => {
    const a = was.get(id);
    const b = now.get(id);
    return !a || !b || !sameNote(a, b);
  });
}
/** Whether every note in `ids` is in `current` as it is in `side` (equal fields, or absent from both). */
function noteIdsMatch(current: readonly MidiNote[], side: readonly MidiNote[], ids: readonly string[]): boolean {
  const wanted = new Set(ids);
  const here = new Map(current.filter((note) => wanted.has(note.id)).map((note) => [note.id, note] as const));
  const there = new Map(side.filter((note) => wanted.has(note.id)).map((note) => [note.id, note] as const));
  if (here.size !== there.size) return false;
  for (const [id, note] of there) {
    const other = here.get(id);
    if (!other || !sameNote(other, note)) return false;
  }
  return true;
}
const sameNoteSlot = (a: MidiNote, b: MidiNote): boolean => a.pitch === b.pitch && a.channel === b.channel && Math.abs(a.start - b.start) < 1e-6;
/**
 * Whether taking the notes in `ids` from `from` to `to` would put one where another note has since arrived (same pitch, channel and start): the step would double it.
 * A note that already shared the place in `from` does not count, so doubled notes in the song keep stepping.
 */
function noteSlotTaken(current: readonly MidiNote[], from: readonly MidiNote[], to: readonly MidiNote[], ids: readonly string[]): boolean {
  const wanted = new Set(ids);
  const was = new Map(from.map((note) => [note.id, note] as const));
  const others = current.filter((note) => !wanted.has(note.id));
  return to.some((note) => {
    if (!wanted.has(note.id)) return false;
    const left = was.get(note.id);
    if (left && sameNoteSlot(left, note)) return false;
    return others.some((other) => {
      if (!sameNoteSlot(other, note)) return false;
      const before = was.get(other.id);
      return !before || !sameNoteSlot(before, note);
    });
  });
}
/**
 * `current` with the notes in `ids` taken from `side`: one `side` holds is put in place (a changed one where it stands, a missing one appended), one it lacks is dropped,
 * and every other note stays as it is. Returns `current` itself when nothing changes.
 */
function patchNotes(current: readonly MidiNote[], side: readonly MidiNote[], ids: readonly string[]): readonly MidiNote[] {
  if (noteIdsMatch(current, side, ids)) return current;
  const wanted = new Set(ids);
  const target = new Map(side.filter((note) => wanted.has(note.id)).map((note) => [note.id, note] as const));
  const next = current.flatMap((note) => (!wanted.has(note.id) ? [note] : target.has(note.id) ? [target.get(note.id)!] : []));
  const here = new Set(current.map((note) => note.id));
  for (const [id, note] of target) if (!here.has(id)) next.push(note);
  return next;
}
const plainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** The top-level keys whose value differs between two plain objects, or that only one holds. */
function changedKeys(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => Object.hasOwn(before, key) !== Object.hasOwn(after, key) || !sameJson(before[key], after[key]),
  );
}
/** Whether `current` holds every key in `keys` as `side` does (equal value, or absent from both). */
function keysMatch(current: Readonly<Record<string, unknown>>, side: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  return keys.every((key) => Object.hasOwn(current, key) === Object.hasOwn(side, key) && sameJson(current[key], side[key]));
}
/** The same clip, or an audio clip record rebuilt with identical fields (a move to its own place rebuilds the record). */
const sameClipRecord = (a: ProjectClip, b: ProjectClip): boolean => {
  if (a === b) return true;
  if (a instanceof MidiClip || b instanceof MidiClip) return false;
  const left = Object.entries(a);
  return left.length === Object.keys(b).length && left.every(([key, value]) => Object.is((b as unknown as Record<string, unknown>)[key], value));
};
/** Whether two placements agree on everything; `withNotes: false` leaves the note list out (a per-note check judges it). */
const samePlacement = (a: EditPlacement | undefined, b: EditPlacement | undefined, withNotes = true): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.trackId === b.trackId &&
    a.sceneId === b.sceneId &&
    sameClipRecord(a.clip, b.clip) &&
    a.time === b.time &&
    a.name === b.name &&
    (!withNotes || sameNotes(a.notes, b.notes)));
const clipFrameTolerance = (clip: ProjectClip) => (clip.kind === "audio" ? 1 / clip.sampleRate : 1e-9);
/** Whether two plain data values have the same content (key order included, which the Project's own normalisers keep stable). */
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Parameters of a slot that an automation lane can drive: every row of `effectSlotParameters` except the switches `enabled` and a filter's `mode` and a reverb's `decay` (not audio-rate). */
const effectAutomationRow = (slot: EffectSlot, parameterId: string) =>
  isEffectLaneParameter(slot, parameterId) ? effectSlotParameters(slot).find((item) => item.id === parameterId) : undefined;
/** The kind of target a lane of `track` has: its mixer strip, an effect slot (the ID holds a `:`, which a Project ID never does), or a WebCLAP device. */
const laneKindOf = (trackId: string, deviceId: string): "mixer" | "generator" | "patch" | "effect" | "device" =>
  splitMixerDeviceId(deviceId)?.trackId === trackId
    ? "mixer"
    : splitGeneratorDeviceId(deviceId)?.trackId === trackId
      ? "generator"
      : splitPatchDeviceId(deviceId)?.trackId === trackId
        ? "patch"
        : deviceId.includes(":")
          ? "effect"
          : "device";
/**
 * The lanes of `track` that remain once its patch instrument becomes `next`: a lane on an exposed parameter follows it, so one whose parameter is no longer exposed is dropped.
 * A lane whose parameter keeps its row but with a range that excludes one of its points is refused. Returns `track.parameterAutomation` itself when nothing changes.
 */
function lanesAfterPatch(track: ProjectTrack, next: TrackPatch | null): readonly ParameterLane[] {
  const kept = track.parameterAutomation.filter((lane) => {
    if (laneKindOf(track.id, lane.deviceId) !== "patch") return true;
    const row = next?.parameters.find((item) => item.id === lane.parameterId);
    if (!row) return false;
    const outside = lane.points.find((point) => point.value < row.min || point.value > row.max);
    if (outside)
      throw new RangeError(
        `Project patch parameter "${row.id}" cannot change its range to ${row.min}..${row.max} while its automation lane has ${outside.value} at ${outside.time} s; change or remove the lane first.`,
      );
    return true;
  });
  return kept.length === track.parameterAutomation.length ? track.parameterAutomation : Object.freeze(kept);
}
/**
 * The lanes of `track` that remain once its generator becomes `next`: a lane on a generator parameter follows it, so one whose generator is gone, is another definition or no longer has the parameter is dropped.
 * A lane whose parameter keeps its row but with a range that excludes one of its points is refused. Returns `track.parameterAutomation` itself when nothing changes.
 */
function lanesAfterGenerator(track: ProjectTrack, next: TrackGenerator | null): readonly ParameterLane[] {
  const kept = track.parameterAutomation.filter((lane) => {
    if (laneKindOf(track.id, lane.deviceId) !== "generator") return true;
    if (!next || !track.generator || next.generator !== track.generator.generator) return false;
    const row = next.parameters.find((item) => item.id === lane.parameterId);
    if (!row) return false;
    const outside = lane.points.find((point) => point.value < row.min || point.value > row.max);
    if (outside)
      throw new RangeError(
        `Project generator parameter "${row.id}" cannot change its range to ${row.min}..${row.max} while its automation lane has ${outside.value} at ${outside.time} s; change or remove the lane first.`,
      );
    return true;
  });
  return kept.length === track.parameterAutomation.length ? track.parameterAutomation : Object.freeze(kept);
}
/**
 * The lanes of `track` that remain once its effects becomes `effects`: a lane on an effect follows its slot, so one whose slot is gone, now holds another effect, or no longer has the parameter is dropped.
 * A lane whose parameter keeps its row but with a range that excludes one of its points is refused (nothing is clamped silently). Lanes of the mixer and of WebCLAP devices are untouched.
 * Returns `track.parameterAutomation` itself when nothing changes.
 */
function lanesAfterEffects(track: ProjectTrack, effects: readonly EffectSlot[]): readonly ParameterLane[] {
  const kept = track.parameterAutomation.filter((lane) => {
    if (laneKindOf(track.id, lane.deviceId) !== "effect") return true;
    const slotId = splitEffectDeviceId(lane.deviceId)?.slotId;
    const was = track.effects.find((item) => item.id === slotId);
    const slot = effects.find((item) => item.id === slotId);
    if (!slot || !was || slot.type !== was.type || (slot.type === "custom" && was.type === "custom" && slot.effect !== was.effect)) return false;
    const row = effectAutomationRow(slot, lane.parameterId);
    if (!row) return false;
    const outside = lane.points.find((point) => point.value < row.min || point.value > row.max);
    if (outside)
      throw new RangeError(
        `Project effect "${slot.id}" parameter "${row.id}" cannot change its range to ${row.min}..${row.max} while its automation lane has ${outside.value} at ${outside.time} s; change or remove the lane first.`,
      );
    return true;
  });
  return kept.length === track.parameterAutomation.length ? track.parameterAutomation : Object.freeze(kept);
}
/** `lanes` without the ones `drop` names; `lanes` itself when none is dropped. */
const withoutLanes = (lanes: readonly ParameterLane[], drop: (lane: ParameterLane) => boolean): readonly ParameterLane[] => {
  const kept = lanes.filter((lane) => !drop(lane));
  return kept.length === lanes.length ? lanes : Object.freeze(kept);
};
/** The lanes of `track` once its sends are `sends`: the level lane of a send that went goes with it. */
const lanesAfterSends = (track: ProjectTrack, sends: readonly ProjectSend[]): readonly ParameterLane[] =>
  withoutLanes(
    track.parameterAutomation,
    (lane) =>
      laneKindOf(track.id, lane.deviceId) === "mixer" &&
      lane.parameterId.startsWith(SEND_PREFIX) &&
      !sends.some(({ busId }) => lane.parameterId === `${SEND_PREFIX}${busId}`),
  );
/** The range and name of the parameter a lane drives, with the track that holds the lane. */
type LaneTarget = Readonly<{ track: ProjectTrack; min: number; max: number }>;
const rangeText = (min: number, max: number) => (max === Infinity ? `of ${min} or more` : `from ${min} to ${max}`);
/**
 * Where a lane for `deviceId` and `parameterId` lives and what values it takes, or the reason it cannot exist. `deviceId` is a WebCLAP device's ID (a row of its parameter table),
 * `effectDeviceId(trackId, slotId)` (a row of `effectSlotParameters` except `enabled`, a filter's `mode` and a reverb's `decay`, and not one a macro drives) or `mixerDeviceId(trackId)` (`pan`, or `send:<busId>` for a send of that track).
 */
function laneTargetOf(tracks: readonly ProjectTrack[], deviceId: string, parameterId: string): LaneTarget {
  const mixer = typeof deviceId === "string" ? splitMixerDeviceId(deviceId) : undefined;
  const mixerTrack = mixer && tracks.find((item) => item.id === mixer.trackId);
  if (mixerTrack) {
    if (parameterId === "pan") return { track: mixerTrack, min: -1, max: 1 };
    if (parameterId === "volume")
      throw new Error(`Project parameter automation: the volume of "${deviceId}" has its own curve; use setVolumeAutomation.`);
    if (
      typeof parameterId === "string" &&
      parameterId.startsWith(SEND_PREFIX) &&
      mixerTrack.routing.sends.some(({ busId }) => parameterId === `${SEND_PREFIX}${busId}`)
    )
      return { track: mixerTrack, min: 0, max: Infinity };
    throw new Error(
      `Project mixer "${deviceId}" has no parameter "${parameterId}" to automate; it has ${["pan", ...mixerTrack.routing.sends.map(({ busId }) => `${SEND_PREFIX}${busId}`)].map((id) => `"${id}"`).join(", ")}.`,
    );
  }
  const generated = typeof deviceId === "string" ? splitGeneratorDeviceId(deviceId) : undefined;
  if (generated) {
    const generatorTrack = tracks.find((item) => item.id === generated.trackId);
    if (!generatorTrack?.generator)
      throw new Error(`Project parameter automation needs an existing device; "${deviceId}" does not exist because the track has no generator.`);
    const row = generatorTrack.generator.parameters.find((item) => item.id === parameterId);
    if (!row)
      throw new Error(
        `Project generator "${generatorTrack.generator.generator}" has no parameter "${parameterId}" to automate; it has ${generatorTrack.generator.parameters.map(({ id }) => `"${id}"`).join(", ")}.`,
      );
    return { track: generatorTrack, min: row.min, max: row.max };
  }
  const patched = typeof deviceId === "string" ? splitPatchDeviceId(deviceId) : undefined;
  if (patched) {
    const patchTrack = tracks.find((item) => item.id === patched.trackId);
    if (!patchTrack?.patch)
      throw new Error(
        `Project parameter automation needs an existing device; "${deviceId}" does not exist because the track has no patch instrument.`,
      );
    const row = patchTrack.patch.parameters.find((item) => item.id === parameterId);
    if (!row)
      throw new Error(
        `Project patch has no exposed parameter "${parameterId}" to automate; it exposes ${patchTrack.patch.parameters.map(({ id }) => `"${id}"`).join(", ") || "none"}.`,
      );
    return { track: patchTrack, min: row.min, max: row.max };
  }
  const owner = tracks.find((item) => item.devices.some((device) => device.id === deviceId));
  if (owner) {
    const device = owner.devices.find((item) => item.id === deviceId)!;
    if (!device.parameters.length)
      throw new Error(`Project device "${deviceId}" has no parameter table yet; a Workspace lists it once the plug-in has loaded.`);
    const row = device.parameters.find((item) => item.id === parameterId);
    if (!row) throw new Error(`Project device "${deviceId}" has no parameter "${parameterId}" to automate.`);
    if (row.normalized)
      throw new Error(
        `Project device "${deviceId}" parameter "${parameterId}" has no known range until the plug-in has loaded; a Workspace lists it then.`,
      );
    return { track: owner, min: row.min, max: row.max };
  }
  const at = typeof deviceId === "string" ? splitEffectDeviceId(deviceId) : undefined;
  const track = at && tracks.find((item) => item.id === at.trackId);
  const slot = track?.effects.find((item) => item.id === at!.slotId);
  if (!track || !slot) {
    const hint = tracks.flatMap((item) => item.effects.filter(({ id }) => id === deviceId).map(({ id }) => effectDeviceId(item.id, id)));
    throw new Error(
      `Project parameter automation needs an existing device; "${deviceId}" does not exist${hint.length ? `; an effect is addressed as ${hint.map((id) => `"${id}"`).join(" or ")}` : ""}.`,
    );
  }
  if (parameterId === "enabled" || (slot.type === "filter" && parameterId === "mode"))
    throw new Error(
      `Project effect "${slot.id}" parameter "${parameterId}" is a switch and cannot take an automation lane; set it with setDeviceParameter.`,
    );
  if (!isEffectLaneParameter(slot, parameterId))
    throw new Error(
      `Project effect "${slot.id}" parameter "${parameterId}" is not audio-rate (changing it regenerates the reverb's impulse response) and cannot take an automation lane; set it with setDeviceParameter.`,
    );
  const row = effectAutomationRow(slot, parameterId);
  if (!row)
    throw new Error(
      `Project effect "${slot.id}" has no parameter "${parameterId}" to automate; it has ${effectSlotParameters(slot)
        .filter(({ id }) => isEffectLaneParameter(slot, id))
        .map(({ id }) => `"${id}"`)
        .join(", ")}.`,
    );
  const macro = track.effectMacros.find(({ targets }) => targets.some((target) => target.slotId === slot.id && target.parameter === parameterId));
  if (macro)
    throw new Error(
      `Project effect parameter "${parameterId}" is driven by macro "${macro.id}" and cannot take an automation lane; move the macro's target first.`,
    );
  return { track, min: row.min, max: row.max };
}
/** `color` as the stored `#rrggbb` (lowercase), `null` for none; anything else throws a `RangeError`. */
function normalizeTrackColor(color: unknown): string | null {
  if (color === null) return null;
  if (typeof color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(color))
    throw new RangeError("Project track colour needs a #rrggbb string (such as #e5484d) or null.");
  return color.toLowerCase();
}
/** The parameter ID of one send's level lane on the mixer device: `send:` and the bus ID. */
const SEND_PREFIX = "send:";
/** The mixer-facing fields of a track that an edit records for Undo (routing has its own record). */
const trackShellKeys = [
  "name",
  "color",
  "volume",
  "muted",
  "solo",
  "pan",
  "effects",
  "effectMacros",
  "modulation",
  "generator",
  "tuning",
  "sampler",
  "patch",
] as const;
/** A shell field, or one controller lane of the track (`lane:` + its `controllerLaneKey`): lanes are recorded one by one, so an edit to one lane does not conflict with a later change to another. */
type TrackShellKey = (typeof trackShellKeys)[number] | `lane:${string}` | `effect:${string}` | `plane:${string}`;
/** The shell key of one parameter automation lane (`plane:` + device ID + NUL + parameter ID; a parameter ID may hold `:`, as `send:<busId>` does), so lanes are recorded one by one like controller lanes. */
const laneKey = (deviceId: string, parameterId: string): TrackShellKey => `plane:${deviceId}\u0000${parameterId}`;
const splitLaneKey = (key: string) => {
  const at = key.indexOf("\u0000");
  return { deviceId: key.slice(6, at), parameterId: key.slice(at + 1) };
};
const parameterLaneOf = (track: ProjectTrack, key: string) => {
  const { deviceId, parameterId } = splitLaneKey(key);
  return track.parameterAutomation.find((lane) => lane.deviceId === deviceId && lane.parameterId === parameterId);
};
/** The shell key of one parameter of one effect slot (`effect:` + slot ID + `:` + parameter ID; parameter IDs hold no `:`). */
const effectKey = (slotId: string, parameterId: string): TrackShellKey => `effect:${slotId}:${parameterId}`;
const splitEffectKey = (key: string) => {
  const at = key.lastIndexOf(":");
  return { slotId: key.slice("effect:".length, at), parameterId: key.slice(at + 1) };
};
const effectValue = (track: ProjectTrack | undefined, key: string): number | undefined => {
  const { slotId, parameterId } = splitEffectKey(key);
  const slot = track?.effects.find((item) => item.id === slotId);
  return slot && effectSlotParameters(slot).find((item) => item.id === parameterId)?.value;
};
const laneOf = (track: ProjectTrack, key: string) => track.controllerLanes.find((lane) => controllerLaneKey(lane) === key);
/** The shell keys of `now` that differ from `was`: changed fields, and the lanes added, removed or replaced. */
const changedShellKeys = (was: ProjectTrack, now: ProjectTrack, effectSet?: ReadonlySet<TrackShellKey>): TrackShellKey[] => {
  const keys: TrackShellKey[] = trackShellKeys.filter((key) => was[key] !== now[key]);
  // Parameter values of effects that `setDeviceParameter` set are recorded one by one, so a later change to another parameter of the effects does not conflict.
  // A change of the effects that is anything else (slots added, moved, retyped, or a whole-chain replace) stays under `effects`.
  const changed = was.effects !== now.effects && effectSet?.size ? effectParameterKeys(was, now) : undefined;
  if (changed && changed.every((key) => effectSet!.has(key))) keys.splice(keys.indexOf("effects"), 1, ...changed);
  if (was.controllerLanes !== now.controllerLanes)
    for (const key of new Set([...was.controllerLanes, ...now.controllerLanes].map(controllerLaneKey)))
      if (laneOf(was, key) !== laneOf(now, key)) keys.push(`lane:${key}`);
  if (was.parameterAutomation !== now.parameterAutomation)
    for (const lane of [...was.parameterAutomation, ...now.parameterAutomation]) {
      const key = laneKey(lane.deviceId, lane.parameterId);
      if (!keys.includes(key) && parameterLaneOf(was, key) !== parameterLaneOf(now, key)) keys.push(key);
    }
  return keys;
};
/** The effect parameter keys `now` differs from `was` in when that is the only difference between their effects, else `undefined`. */
const effectParameterKeys = (was: ProjectTrack, now: ProjectTrack): TrackShellKey[] | undefined => {
  if (was.effects.length !== now.effects.length) return undefined;
  const keys: TrackShellKey[] = [];
  try {
    for (const [index, before] of was.effects.entries()) {
      const after = now.effects[index];
      if (before === after) continue;
      if (before.id !== after.id || before.type !== after.type) return undefined;
      const wasRows = effectSlotParameters(before);
      const nowRows = effectSlotParameters(after);
      if (wasRows.length !== nowRows.length) return undefined;
      let rebuilt = before;
      for (const [row, next] of nowRows.entries()) {
        if (wasRows[row].id !== next.id) return undefined;
        if (wasRows[row].value === next.value) continue;
        keys.push(effectKey(before.id, next.id));
        rebuilt = withEffectParameter(rebuilt, next.id, next.value);
      }
      if (!sameJson(rebuilt, after)) return undefined;
    }
  } catch {
    return undefined;
  }
  return keys;
};
/** Whether `a` and `b` hold the same value for every one of `keys`; false when either track is missing. */
const sameShellKeys = (a: ProjectTrack | undefined, b: ProjectTrack | undefined, keys: readonly TrackShellKey[]) =>
  !!a &&
  !!b &&
  keys.every((key) =>
    key.startsWith("effect:")
      ? effectValue(a, key) === effectValue(b, key)
      : key.startsWith("plane:")
        ? parameterLaneOf(a, key) === parameterLaneOf(b, key)
        : key.startsWith("lane:")
          ? laneOf(a, key.slice(5)) === laneOf(b, key.slice(5))
          : a[key as keyof ProjectTrack] === b[key as keyof ProjectTrack],
  );
/** `track` with the fields and lanes `keys` name taken from `shell`; a lane `shell` lacks is removed, a new one is added after the others. */
const withShellKeys = (track: ProjectTrack, shell: ProjectTrack, keys: readonly TrackShellKey[]): ProjectTrack => {
  let lanes = track.controllerLanes;
  let parameterLanes = track.parameterAutomation;
  let effects = track.effects;
  const fields: Record<string, unknown> = {};
  for (const key of keys) {
    if (key.startsWith("effect:")) {
      const { slotId, parameterId } = splitEffectKey(key);
      const value = effectValue(shell, key);
      if (value !== undefined)
        effects = Object.freeze(effects.map((slot) => (slot.id === slotId ? withEffectParameter(slot, parameterId, value) : slot)));
      continue;
    }
    if (key.startsWith("plane:")) {
      const { deviceId, parameterId } = splitLaneKey(key);
      const next = parameterLaneOf(shell, key);
      const list = parameterLanes.filter((lane) => lane.deviceId !== deviceId || lane.parameterId !== parameterId);
      const at = parameterLanes.findIndex((lane) => lane.deviceId === deviceId && lane.parameterId === parameterId);
      if (next) list.splice(at < 0 ? list.length : at, 0, next);
      parameterLanes = Object.freeze(list);
      continue;
    }
    if (!key.startsWith("lane:")) {
      fields[key] = shell[key as keyof ProjectTrack];
      continue;
    }
    const name = key.slice(5);
    const next = laneOf(shell, name);
    const at = lanes.findIndex((lane) => controllerLaneKey(lane) === name);
    const list = [...lanes];
    if (!next) list.splice(at, at < 0 ? 0 : 1);
    else if (at < 0) list.push(next);
    else list[at] = next;
    lanes = Object.freeze(list);
  }
  return Object.freeze({ ...track, effects, ...fields, controllerLanes: lanes, parameterAutomation: parameterLanes });
};

/** Validates and copies a device's parameter table: unique non-empty IDs, finite ranges with `min <= max`, and a value inside the range. */
function checkedParameters(table: readonly DeviceParameterRecord[] | undefined): readonly DeviceParameterRecord[] {
  if (table === undefined) return Object.freeze([]);
  const invalid = () => new Error("Project WebCLAP device parameters need unique IDs, names and finite ranges with the value inside.");
  if (!Array.isArray(table)) throw invalid();
  const ids = new Set<string>();
  return Object.freeze(
    table.map((item) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !item.id ||
        ids.has(item.id) ||
        typeof item.name !== "string" ||
        ![item.min, item.max, item.default, item.value].every(Number.isFinite) ||
        item.min > item.max ||
        item.value < item.min ||
        item.value > item.max ||
        (item.step !== undefined && item.step !== 1) ||
        (item.normalized !== undefined && (item.normalized !== true || item.min !== 0 || item.max !== 1))
      )
        throw invalid();
      validateXmlText(item.name);
      ids.add(item.id);
      return Object.freeze({
        id: item.id,
        name: item.name,
        min: item.min,
        max: item.max,
        default: item.default,
        value: item.value,
        ...(item.step === undefined ? {} : { step: item.step }),
        ...(item.normalized === true ? { normalized: true as const } : {}),
      });
    }),
  );
}

type DeviceCapture = Readonly<{
  state?: Uint8Array;
  parameters?: readonly DeviceParameterRecord[];
  role?: DeviceRole;
  laneDriven?: ReadonlySet<string>;
}>;
let captureDeviceHook: (project: Project, deviceId: string, capture: DeviceCapture) => void;
let borrowSnapshotHook: (project: Project) => Project;
let extensionRecordsHook: (project: Project, records?: ReadonlyMap<string, ExtensionRecord>) => ReadonlyMap<string, ExtensionRecord>;
let sessionBridgeHook: (project: Project) => SessionBridge;
let restoreScenesHook: (project: Project, scenes: readonly Readonly<{ id?: string; name?: string }>[]) => void;
let adoptSlotHook: (project: Project, clipId: string, sceneId: string) => void;
let adoptRenderHook: (project: Project, expected: AudioClip, rendered: ProjectAudio) => void;

/** What `ProjectSession` needs from its Project: reads of the Session grid and the writes that keep ids, names, history and the version in step. */
export type SessionBridge = Readonly<{
  /** The grid, read tracked. */
  state(): SessionState;
  /** The grid, read untracked. */
  peek(): SessionState;
  /** Returns the role of an opaque track ID, or undefined if it is absent. */
  trackKind(trackId: string): TrackKind | undefined;
  /** Reserves and returns a fresh opaque project-wide scene ID. */
  newSceneId(): string;
  /** A clip made for a slot, at time 0, with its ID reserved. */
  midi(
    data: ProjectMidiData,
    name: string | undefined,
  ): {
    /** Detached MIDI clip at project beat 0, with its project ID reserved. */
    clip: MidiClip;
    /** Optional display name to store separately; undefined leaves the clip unnamed. */
    name: string | undefined;
  };
  /** Builds a detached audio clip at project second 0 with a reserved ID and optional name. */
  audio(
    audio: ProjectAudio,
    name: string | undefined,
  ): {
    /** Detached audio clip at project second 0, with its project ID reserved. */
    clip: AudioClip;
    /** Optional display name to store separately; undefined leaves the clip unnamed. */
    name: string | undefined;
  };
  /** A copy of a clip with its own ID, name, loop and envelope; `linked` makes a MIDI copy share the source's notes. */
  clone(
    clip: ProjectClip,
    time: number,
    linked?: boolean,
  ): {
    /** Detached copy with a new ID at the requested project time, in its audio or MIDI unit. */
    clip: ProjectClip;
    /** Optional copied display name; undefined when the source is unnamed. */
    name: string | undefined;
  };
  /** A clip on the timeline or in a slot, by ID. */
  find(clipId: string): ProjectClip | undefined;
  /** Replace the grid. `named` clips take their names; `dropped` clips and `droppedIds` leave the project. */
  write(
    next: SessionState,
    change?: Readonly<{
      /** Display names keyed by opaque clip ID; omitted when no names change. */
      named?: ReadonlyMap<string, string>;
      /** Clips removed from the grid and project ownership; omitted when none are removed. */
      dropped?: readonly ProjectClip[];
      /** Additional opaque clip IDs to remove; omitted when none are removed. */
      droppedIds?: readonly string[];
    }>,
  ): void;
  /** Put a detached clip on a track of its kind. */
  place(trackId: string, clip: ProjectClip, name: string | undefined): void;
  /** Returns a clip display name, or undefined when it has no stored name. */
  clipName(clipId: string): string | undefined;
  /** Returns the current map between project beats and project seconds. */
  tempoMap(): TempoMap;
}>;

/** Headless project content. AudioContext and UI state are not part of the file. */
export class Project {
  static {
    captureDeviceHook = (project, deviceId, capture) => project.captureDevice(deviceId, capture);
    borrowSnapshotHook = (project) => untracked(() => project.snapshotUntracked(true));
    extensionRecordsHook = (project, records) => {
      if (records) project.commit({ extensions: records }, false);
      return project.s.extensions;
    };
    sessionBridgeHook = (project) => project.sessionBridge();
    restoreScenesHook = (project, scenes) => project.restoreScenes(scenes);
    adoptSlotHook = (project, clipId, sceneId) => project.adoptSlot(clipId, sceneId);
    adoptRenderHook = (project, expected, rendered) => project.adoptRenderedStretch(expected, rendered);
  }

  /** The only store for observable content. Written by `commit`, read tracked by the public getters. */
  private readonly store: Cell<ProjectState>;
  private readonly ids = new Set<string>();
  /**
   * `revision` counts structural commits. `content` also re-runs for note edits made through a
   * `MidiClip.midi`, which owns its notes.
   */
  readonly cells: Readonly<{
    /** Counts structural commits. A note edit belongs to `MidiClip.midi` and does not advance it; read `content` to notice every saved change. */
    revision: ReadonlyCell<number>;
    /** Arrangement and Session clip IDs waiting for media. Delivery changes this list without creating an edit or advancing the version. */
    pendingClipIds: ReadonlyCell<readonly string[]>;
    /** One version across structure and individual note edits, and every mixer change made inside an edit. Pass it to `applyEdits` as `expectedVersion`. A mixer value written directly (a fader, pan, mute, solo, macro, device parameter or master level moved outside `edit` and `applyEdits`) and a live plug-in state capture during a save do not advance it, so a continuous fader sweep does not make another writer's `expectedVersion` stale. */
    version: ReadonlyCell<ProjectVersion>;
    /** The labels of the next undo and redo, when there is one. */
    history: ReadonlyCell<Readonly<{ undo?: string; redo?: string }>>;
    /** Every undo step (newest edit first) and then every redo step (the most recently undone first), with the author each one names. The first `"undo"` row is what `undo()` takes next and the first `"redo"` row is what `redo()` takes next; with `author`, the first row of that author. JSON-safe `{ id, label, author?, side }` rows, `side` being `"undo"` or `"redo"`. Authors are history only: they are not saved in the file, and not in `cells.version`. */
    historyEntries: ReadonlyCell<readonly HistoryEntrySummary[]>;
    /** Re-runs for structural commits and note edits, so it suits a dirty flag; `content.value.midi.get(clipId)` holds that clip's current `notes` and `duration`. Commands such as `duplicateClip`, `resizeClip` and `splitClip` read content untracked, so calling one inside an `effect` does not subscribe it. */
    content: ReadonlyCell<ProjectContent>;
  }>;
  private readonly historyLabels = new Cell<Readonly<{ undo?: string; redo?: string }>>(Object.freeze({}));
  private readonly entrySummaries = new Cell<readonly HistoryEntrySummary[]>(Object.freeze([]));
  private nextEntry = 1;
  private undoStack: EditEntry[] = [];
  private redoStack: EditEntry[] = [];
  private editing?: { retired: Set<MidiClip>; effectParams: Map<string, Set<TrackShellKey>> };
  /** The read-only operation running now; any Project change while it runs throws. */
  private queryName: string | undefined;
  /** Note revisions spent by rolled-back edits, so a failed edit leaves the version unchanged. */
  private spentNoteRevisions = 0;
  private readonly extensionHandles = new Map<ExtensionDefinition<unknown>, ProjectExtension<unknown>>();
  private readonly operationTable = new Map<string, ProjectOperation<never, unknown>>();
  /** Named operations an app registers on this song, for its own buttons and for agents: `register`, `list`, `call`. */
  readonly operations: ProjectOperations;

  /** Untracked read of the current snapshot, for the owner's own logic. */
  private get s(): ProjectState {
    return untracked(() => this.store.value);
  }

  /** Replace part of the snapshot and advance the revision in one write. */
  private commit(patch: Partial<Omit<ProjectState, "revision" | "edits">>, isEdit = true): void {
    if (this.queryName !== undefined) throw new Error(`Operation "${this.queryName}" is read-only and cannot change the project.`);
    const current = this.s;
    this.store.value = Object.freeze({ ...current, ...patch, revision: current.revision + 1, edits: current.edits + (isEdit ? 1 : 0) });
  }

  private noteRevisions(state: ProjectState): number {
    let total = 0;
    for (const track of state.tracks) for (const clip of track.clips) if (clip instanceof MidiClip) total += clip.midi.revision.value;
    for (const clip of state.session.slots.values()) if (clip instanceof MidiClip) total += clip.midi.revision.value;
    return total;
  }

  /** A clip leaving the arrangement stays alive while an edit in progress or the history may bring it back. */
  private retire(clip: ProjectClip): void {
    if (!(clip instanceof MidiClip)) return;
    if (this.editing) this.editing.retired.add(clip);
    else clip.dispose();
  }

  constructor(options: ProjectOptions = {}) {
    validateXmlText(options.title ?? "Untitled");
    const bpm = options.bpm ?? 120;
    const signature = Object.freeze([...(options.signature ?? [4, 4])] as [number, number]);
    if (
      !Number.isFinite(bpm) ||
      bpm <= 0 ||
      !Number.isInteger(signature[0]) ||
      signature[0] <= 0 ||
      !Number.isInteger(signature[1]) ||
      signature[1] <= 0 ||
      (signature[1] & (signature[1] - 1)) !== 0
    )
      throw new RangeError("Project needs positive BPM and a valid time signature.");
    this.store = new Cell<ProjectState>(
      Object.freeze({
        revision: 0,
        edits: 0,
        clipNames: new Map(),
        title: options.title ?? "Untitled",
        masterVolume: 1,
        tuning: null,
        tempoMap: new TempoMap(bpm),
        meterMap: new MeterMap(signature),
        tracks: Object.freeze([]),
        markers: Object.freeze([]),
        extensions: new Map(),
        session: emptySession,
      }),
    );
    const store = this.store;
    registerSessionReader(this, () => untracked(() => store.value.session));
    const instance = `${(nextProjectInstance++).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.cells = Object.freeze({
      revision: readonlyCell(() => store.value.revision),
      pendingClipIds: readonlyCell(() => {
        const state = store.value;
        const ids: string[] = [];
        const collect = (clip: ProjectClip) => {
          if (clip.kind === "audio" && clip.media?.pending) ids.push(clip.id);
        };
        for (const track of state.tracks) track.clips.forEach(collect);
        state.session.slots.forEach(collect);
        return Object.freeze(ids);
      }),
      version: readonlyCell(() => {
        const state = store.value;
        return `${instance}:${state.edits}:${this.noteRevisions(state) - this.spentNoteRevisions}` as ProjectVersion;
      }),
      history: readonlyCell(this.historyLabels),
      historyEntries: readonlyCell(this.entrySummaries),
      content: readonlyCell<ProjectContent>(() => {
        const state = store.value;
        const midi = new Map<string, { notes: readonly MidiNote[]; duration: number }>();
        for (const track of state.tracks)
          for (const clip of track.clips) if (clip instanceof MidiClip) midi.set(clip.id, { notes: clip.midi.notes.value, duration: clip.duration });
        for (const clip of state.session.slots.values())
          if (clip instanceof MidiClip) midi.set(clip.id, { notes: clip.midi.notes.value, duration: clip.duration });
        return Object.freeze({ revision: state.revision, midi });
      }),
    });
    const table = this.operationTable;
    this.operations = Object.freeze({
      register: (operation: ProjectOperation<never, unknown>) => {
        assertProjectActive(this);
        if (typeof operation?.name !== "string" || typeof operation.run !== "function" || operation.input?.type !== "object")
          throw new TypeError("Project operations take an operation from defineOperation.");
        if (table.has(operation.name)) throw new Error(`Project already has an operation named "${operation.name}".`);
        table.set(operation.name, operation);
        return () => {
          if (table.get(operation.name) === operation) table.delete(operation.name);
        };
      },
      list: () =>
        Object.freeze(
          [...table.values()].map(({ name, description, input, readOnly, example }) =>
            Object.freeze({ name, description, input, readOnly: readOnly === true, ...(example !== undefined ? { example } : {}) }),
          ),
        ),
      call: <Result = unknown>(name: string, args: object = {}, options: Readonly<{ author?: string }> = {}): Result => {
        assertProjectActive(this);
        const operation = table.get(name) as ProjectOperation<object, Result> | undefined;
        if (!operation) throw new Error(`Project has no operation named "${name}".`);
        checkOperationArguments(operation, args);
        if (operation.readOnly === true) return this.runQuery(name, () => operation.run(this, args));
        return this.edit(operation.label ?? operation.description, () => operation.run(this, args), options);
      },
    });
  }

  /**
   * This song's data for an app extension, created on first use: `const chain = project.extension(chainDefinition)`; `chain.value`, `chain.update((scenes) => { scenes.push(1); })`.
   * Data the file holds for it is checked with the definition's `validate`; data that fails falls back to `defaultValue()` and stays in the file until changed.
   */
  extension<T>(definition: ExtensionDefinition<T>): ProjectExtension<T> {
    assertProjectActive(this);
    const known = this.extensionHandles.get(definition as ExtensionDefinition<unknown>);
    if (known) return known as ProjectExtension<T>;
    const { id } = definition;
    const parsed = new WeakMap<ExtensionRecord, T>();
    let fallback: T | undefined;
    const read = (record: ExtensionRecord | undefined): T => {
      // Data from a newer version of the extension reads as the default; `set` refuses to overwrite it.
      if (!record || record.version > definition.version)
        return (fallback ??= freezeJson(definition.defaultValue(), `Extension "${id}" default value`) as T);
      const hit = parsed.get(record);
      if (hit !== undefined) return hit;
      let value: T;
      try {
        value = freezeJson(
          definition.validate ? definition.validate(thawJson(record.data), record.version) : record.data,
          `Extension "${id}" data`,
        ) as T;
      } catch {
        value = read(undefined);
      }
      parsed.set(record, value);
      return value;
    };
    const cell = readonlyCell(() => read(this.store.value.extensions.get(id)));
    const set = (value: T) => {
      assertProjectActive(this);
      const current = this.s.extensions.get(id);
      if (current && current.version > definition.version)
        throw new Error(
          `Extension "${id}" data was saved by its version ${current.version}; this app has version ${definition.version} and cannot change it.`,
        );
      const data = freezeJson(value, `Extension "${id}" data`);
      if (JSON.stringify(data) === JSON.stringify(untracked(() => cell.value))) return;
      const record: ExtensionRecord = Object.freeze({ version: definition.version, data });
      parsed.set(record, record.data as T);
      const extensions = new Map(this.s.extensions);
      extensions.set(id, record);
      this.commit({ extensions });
    };
    const handle: ProjectExtension<T> = Object.freeze({
      definition,
      get value() {
        return cell.value;
      },
      subscribe: cell.subscribe.bind(cell),
      set,
      update: (recipe: (draft: never) => unknown) => {
        const draft = thawJson(untracked(() => cell.value));
        const returned = recipe(draft as never);
        set((returned === undefined ? draft : returned) as T);
      },
    }) as ProjectExtension<T>;
    this.extensionHandles.set(definition as ExtensionDefinition<unknown>, handle as unknown as ProjectExtension<unknown>);
    return handle;
  }

  /** Run a read-only operation: every Project change inside it throws, and so does a write through `clip.midi` (refused before it changes anything). */
  private runQuery<T>(name: string, action: () => T): T {
    const outer = this.queryName;
    if (outer === undefined) this.queryName = name;
    // Direct writes through `clip.midi` throw before they change anything; the version check below stays as the backstop.
    const guard = () => {
      throw new Error(`Operation "${this.queryName ?? name}" is read-only and cannot change the project.`);
    };
    const guarded = new Map<MidiNotes, (() => void) | null>();
    const watchNotes = (clip: ProjectClip) => {
      if (clip instanceof MidiClip && !guarded.has(clip.midi)) guarded.set(clip.midi, clip.midi.setWriteGuard(guard));
    };
    for (const track of this.s.tracks) for (const clip of track.clips) watchNotes(clip);
    for (const clip of this.s.session.slots.values()) watchNotes(clip);
    try {
      const before = untracked(() => this.cells.version.value);
      const result = untracked(action);
      if (typeof (result as { then?: unknown } | null | undefined)?.then === "function") {
        (result as unknown as Promise<unknown>).then(undefined, () => undefined);
        throw new TypeError(`Operation "${name}" must be synchronous.`);
      }
      if (untracked(() => this.cells.version.value) !== before)
        throw new Error(`Operation "${name}" is read-only but changed the project (a note edit made outside Project methods).`);
      return result;
    } finally {
      this.queryName = outer;
      for (const [notes, previous] of guarded) notes.setWriteGuard(previous);
    }
  }

  /**
   * The agent-facing view (`summary`) of each extension this song has opened with `project.extension` and whose definition has one, in the order they were opened.
   * It is JSON, frozen, and tracked by an effect through each extension's data; a summary that is not JSON throws. Extensions without a `summary` are left out.
   */
  extensionSummaries(): readonly ExtensionSummary[] {
    assertProjectActive(this);
    return Object.freeze(
      [...this.extensionHandles.values()].flatMap((handle) => {
        const { id, summary } = handle.definition;
        if (!summary) return [];
        return [Object.freeze({ id, summary: freezeJson(summary(handle.value), `Extension "${id}" summary`) })];
      }),
    );
  }

  private sessionBridge(): SessionBridge {
    return Object.freeze({
      state: () => this.store.value.session,
      peek: () => this.s.session,
      trackKind: (trackId: string) => this.s.tracks.find((track) => track.id === trackId)?.kind,
      newSceneId: () => this.reserve(undefined, "scene"),
      midi: (data: ProjectMidiData, name: string | undefined) => this.buildMidiClip(data, 0, { name }),
      audio: (audio: ProjectAudio, name: string | undefined) => this.buildAudioClip(audio, 0, { name }),
      clone: (clip: ProjectClip, time: number, linked = false) => untracked(() => this.cloneClip(clip, time, linked)),
      find: (clipId: string) => this.findClip(clipId),
      write: (
        next: SessionState,
        change: Readonly<{ named?: ReadonlyMap<string, string>; dropped?: readonly ProjectClip[]; droppedIds?: readonly string[] }> = {},
      ) => {
        const dropped = change.dropped ?? [];
        for (const clip of dropped) {
          this.ids.delete(clip.id);
          this.retire(clip);
        }
        for (const id of change.droppedIds ?? []) this.ids.delete(id);
        const names = new Map(this.s.clipNames);
        for (const clip of dropped) names.delete(clip.id);
        for (const [id, name] of change.named ?? []) names.set(id, name);
        this.commit({ session: next, clipNames: names });
      },
      place: (trackId: string, clip: ProjectClip, name: string | undefined) => {
        const track = this.s.tracks.find((item) => item.id === trackId)!;
        this.replace(track, { clips: this.sortClips([...track.clips, clip]) }, this.namedClip(clip.id, name));
      },
      clipName: (clipId: string) => this.s.clipNames.get(clipId),
      tempoMap: () => this.s.tempoMap,
    });
  }

  /** Opening a file: the saved scenes, empty, with their IDs reserved. Not an Undo step. */
  private restoreScenes(scenes: readonly Readonly<{ id?: string; name?: string }>[]): void {
    const made: SessionScene[] = [];
    for (const [index, scene] of scenes.entries()) {
      const id = this.reserve(scene.id, "scene");
      const name = scene.name ?? `Scene ${index + 1}`;
      validateXmlText(name);
      made.push(Object.freeze({ id, name }));
    }
    this.commit({ session: Object.freeze({ scenes: Object.freeze(made), slots: new Map() }) }, false);
  }

  /** Opening a file: a clip read onto the timeline moves into a slot of its track. Not an Undo step. */
  private adoptSlot(clipId: string, sceneId: string): void {
    const { track, clip } = this.clipAndTrack(clipId);
    const session = this.s.session;
    this.commit(
      {
        tracks: Object.freeze(
          this.s.tracks.map((item) =>
            item.id === track.id ? Object.freeze({ ...item, clips: Object.freeze(item.clips.filter((c) => c !== clip)) }) : item,
          ),
        ),
        session: Object.freeze({ scenes: session.scenes, slots: new Map(session.slots).set(slotKey(sceneId, track.id), atZero(clip)) }),
      },
      false,
    );
  }

  /** A copy of `clip` at `time` with its own ID, name, loop and envelope, not placed anywhere. */
  private cloneClip(clip: ProjectClip, time: number, linked = false): { clip: ProjectClip; name: string | undefined } {
    const name = this.s.clipNames.get(clip.id);
    if (clip.kind === "audio") {
      if (linked) throw new Error("Project can link only MIDI clips; an audio clip cannot share content.");
      // A warped clip's `time` is in beats, and its markers and loop move with it.
      const moved = clip.warp ? movedAudio(clip, time) : undefined;
      const options: AudioClipOptions = {
        name,
        envelope: clip.envelope,
        stretch: sharedStretch(clip.stretch),
        gainAutomation: clip.gainAutomation,
        ...(moved?.warp ? { warp: moved.warp } : {}),
      };
      const built = clip.media
        ? this.buildMediaClip(clip.media, time, { ...options, startFrame: clip.startFrame, frameCount: clip.frameCount })
        : this.buildAudioClip(sharedPcm(clip), time, options);
      if (!clip.loop) return built;
      return { clip: Object.freeze({ ...built.clip, duration: clip.duration, loop: Object.freeze({ ...(moved?.loop ?? clip.loop) }) }), name };
    }
    if (linked && clip.timeBase === "seconds") throw new Error(SECONDS_LINK);
    const id = this.reserve(undefined, "clip");
    const loop = clip.loop && Object.freeze({ ...clip.loop });
    return {
      clip: new MidiClip(
        id,
        time,
        { notes: clip.midi.notes.value, duration: clip.duration, events: clip.events, sourceOffset: clip.sourceOffset, timeBase: clip.timeBase },
        loop,
        linked ? clip.midi : undefined,
      ),
      name,
    };
  }

  /**
   * Read a compact, JSON-serializable view and the version it describes: the tracks with their timeline clips, and `session`, the scenes in order, each with the clips of its filled slots
   * (`id`, `name?`, `kind`, `trackId`, `trackName`, `duration` and its `unit`, seconds for audio and beats for MIDI; a MIDI clip also lists `sourceOffset` and its `loop`).
   */
  overview(): ProjectOverview {
    return projectOverview(this, this.cells.version.value);
  }

  /** Return the named marker by chronological occurrence, starting at 1. */
  findMarker(query: Readonly<{ name: string; occurrence?: number }>): ProjectMarker | undefined {
    const occurrence = query.occurrence ?? 1;
    if (!Number.isInteger(occurrence) || occurrence < 1) throw new RangeError("Project marker occurrence must be a positive integer.");
    return this.markers.filter((marker) => marker.name === query.name)[occurrence - 1];
  }

  /** Match clips by exact track and half-open beat range (a `name` also filters); the default relation is `"overlaps"`. */
  findClips(query: ProjectClipQuery = {}): readonly ProjectClipSummary[] {
    return findProjectClips(this, query);
  }

  /**
   * Apply JSON-serializable operations in order as one undoable edit. A stale `expectedVersion` returns `conflict`;
   * a step that cannot run returns `rejected` with a `code` and its `opIndex`. Either way the Project is left as it was. The request is plain JSON, and the operations publish together.
   * An operation with a field its type does not take (`{ type: "moveClip", clip, position, by: 2 }`) is rejected with `invalid-operation` naming the allowed fields, instead of being ignored.
   * A position may give `atBeat`, `atSeconds` or both when they name the same moment at the tempo map as it is at that step (within 1e-6 s); both that disagree are rejected, so put tempo changes first in `ops`.
   * `copyRange` with `placement: "insert"` opens room at `atBeat` on every track: later clips, tempo changes, markers and volume automation move later and keep their musical position, and a clip crossing `atBeat` is split.
   * `copyRange` also copies the tempo changes inside the range: copying beats 32-48 to 48 where the range holds a change to 90 BPM at beat 40 leaves a second change to 90 BPM at beat 56, so the copy plays at its own tempo.
   * A request whose final arrangement puts a clip it moved, resized or created (`moveClip`, `duplicateClip`, `addMidiClip`, `copyToArrangement`, the pieces of `copyRange`) on top of another clip is rejected with `code: "overlap"`, so adjacent clips can move together in any order;
   * audio positions that round to the same frame are not an overlap, and `rippleDelete` overlaps the pieces it joins for its crossfade on purpose.
   * An operation that makes clips, tracks or scenes takes `as: "name"`; a later step selects the clips as `{ fromCopy: "name" }` in `clip`, and a track or scene as `{ fromCopy: "name" }` in `trackId` or `sceneId`, so one request can add a track, put a MIDI clip on it and add notes.
   * A request that changes nothing returns `status: "applied"` with no `id`, empty change lists and the same `version`, and records no history entry: a volume set to its current value or a clip moved to its own position leaves `cells.version` and history as they were,
   * so another writer holding that version is not in conflict (`apply_edits` reports it as `noop`). A whole-list operation (`setTempoChanges`, `setTimeSignatureChanges`, `setMarkers`, `setVolumeAutomation`, `setTrackEffects`, `setTrackRouting`) that gets the list the Project already has changes nothing.
   * `author` names who made the edit (see `edit`); anything but a non-empty string is `invalid-request`.
   */
  applyEdits(request: ProjectEditRequest): ProjectEditReceipt {
    assertProjectActive(this);
    const version = untracked(() => this.cells.version.value);
    if (!request || typeof request !== "object")
      return { status: "rejected", version, code: "invalid-request", reason: "applyEdits needs { expectedVersion, label, ops }." };
    if (request.expectedVersion !== version)
      return { status: "conflict", version, reason: "The project changed since this version was read. Read it again and rebuild the edit." };
    if (typeof request.label !== "string" || !request.label.trim())
      return { status: "rejected", version, code: "invalid-request", reason: "applyEdits needs a non-empty label." };
    if (request.author !== undefined && (typeof request.author !== "string" || !request.author.trim()))
      return { status: "rejected", version, code: "invalid-request", reason: "applyEdits author must be a non-empty string when given." };
    try {
      // A rehearsal on a borrowed copy finds a failing step before any listener of this Project can observe it.
      const rehearsal = untracked(() => this.snapshotUntracked(true));
      try {
        rehearsal.runEdit(request.label, () => runProjectEdits(rehearsal, request.ops), request.author);
      } finally {
        rehearsal.dispose();
      }
      let run: ProjectEditRun = { copies: {}, createdNotes: [], createdTracks: [], createdScenes: [], deviceParameters: [] };
      if (this.editing) {
        // Inside an open edit the ops join its Undo step; the rehearsal above already proved they apply.
        run = runProjectEdits(this, request.ops);
        return this.appliedReceipt(undefined, "after", run);
      }
      const entry = this.runEdit(
        request.label,
        () => {
          run = runProjectEdits(this, request.ops);
        },
        request.author,
      ).entry;
      return this.appliedReceipt(entry, "after", run);
    } catch (error) {
      if (error instanceof ProjectEditConflict) return { status: "conflict", version, reason: error.message };
      if (error instanceof ProjectEditFailure)
        return {
          status: "rejected",
          version,
          code: error.code,
          reason: error.message,
          ...(error.opIndex === undefined ? {} : { opIndex: error.opIndex }),
        };
      throw error;
    }
  }

  /**
   * Group synchronous calls to this Project's clip, note, tempo, marker and volume-automation methods into one undoable edit.
   * If `action` throws, every step is rolled back and the error is rethrown.
   * `options.author` names who made the edit (non-empty after trimming, else a `RangeError`); the history entry records it and `undo({ author })` can pick it out. An edit without an author is the person's.
   * It is the entry for gestures that need PCM or other non-JSON data. Methods called outside `edit` or `applyEdits` apply immediately but are not recorded in undo. Everything the song holds joins the step: clips, notes, tempo, meter, markers, scenes, devices, volume automation,
   * adding and removing tracks (with their clips, devices, volume automation and the routes that pointed at a removed bus), and the mixer (title, master volume, tuning tables, track name, volume, mute, solo, pan, routing, inserts and macros).
   * The mixer value setters (`setTrackVolume`, `setTrackPan`, `setTrackMuted`, `setTrackSolo`, `setTrackMacroValue`, `setDeviceParameter` and `setMasterVolume`) called directly make no Undo step and no new `cells.version` (a running Workspace still applies them and `cells.revision` still advances);
   * inside `edit` or `applyEdits` they are part of that edit and the version advances, so an edit that sets the same value overwrites a direct move without a conflict.
   */
  edit<T>(label: string, action: () => T, options: Readonly<{ author?: string }> = {}): T {
    assertProjectActive(this);
    if (this.editing) {
      // Inside an open edit (an operation or another edit) the steps join that edit's Undo step.
      const result = action();
      if (typeof (result as { then?: unknown } | null | undefined)?.then === "function") {
        (result as unknown as Promise<unknown>).then(undefined, () => undefined);
        throw new TypeError("Project edit action must be synchronous.");
      }
      return result;
    }
    return this.runEdit(label, action, options.author).result;
  }

  /**
   * Undo the latest edit as one step. Returns `conflict` and changes nothing if something it touched has changed since.
   * With `expectedVersion`, any later change to the Project is a conflict.
   * With `author`, undo that author's newest edit instead, even when others edited after it; an edit that touches anything a later edit also touched is a `conflict`,
   * as is one that added or removed a track a later edit used, or moved kept file content (a `rippleDelete` or inserting `copyRange` on a song opened from a `.dawproject` that keeps content the model does not carry): undo those from the top. With no edit by that author, `rejected` with `nothing-to-undo`.
   * Notes are judged per note: an edit that added, removed or changed notes of a MIDI clip conflicts only when a later change touched one of those notes (every one must still be as the edit left it), and undo puts back only those notes, with their ids,
   * so other notes of the same clip, changed by anyone since, stay as they are (also in clips that share the note list). It is also a `conflict` when a note would come back
   * where someone has since put another one (same pitch, channel and start), so the step never doubles a note. The rest of the clip (position, length, name, loop, track) is still compared whole.
   * An edit that did not change a note but replaced the clip (a loop or range change), one that added or removed the clip, and one that gave it another note list are compared with the whole note list.
   * Extension data is judged per key when it is a plain JSON object before and after the edit (same format version): the edit conflicts only when a later change touched a top-level key it changed, and undo restores only those keys; a nested value is one unit, and an array or other data is compared whole.
   * The history is shared by every caller and holds up to 50 edits. An unrelated change, such as a fader move, does not block an undo, and a mixer edit is judged per value: an edit that set a track's level conflicts with a later change to that level only, not with a later mute, macro or insert change on the same track, which Undo leaves in place (the same for the title and the master level).
   * An entry undone out of order goes to the top of the redo stack. A new edit clears the redo stack.
   */
  undo(options: Readonly<{ author?: string; expectedVersion?: ProjectVersion }> = {}): ProjectEditReceipt {
    return this.stepHistory("undo", options.expectedVersion, options.author);
  }

  /** Redo the latest undone edit (with `author`, that author's newest undone edit), under the same conflict rules as `undo`. */
  redo(options: Readonly<{ author?: string; expectedVersion?: ProjectVersion }> = {}): ProjectEditReceipt {
    return this.stepHistory("redo", options.expectedVersion, options.author);
  }

  /** Forget undo and redo, for example after loading unrelated content into this Project. */
  clearHistory(): void {
    assertProjectActive(this);
    if (this.editing) throw new Error("Project history cannot change during an edit.");
    const dropped = [...this.undoStack, ...this.redoStack];
    this.undoStack = [];
    this.redoStack = [];
    this.releaseClips(dropped);
    this.publishHistory();
  }

  private publishHistory(): void {
    const undo = this.undoStack.at(-1)?.label;
    const redo = this.redoStack.at(-1)?.label;
    this.historyLabels.value = Object.freeze({ ...(undo === undefined ? {} : { undo }), ...(redo === undefined ? {} : { redo }) });
    const summary = (entry: EditEntry, side: "undo" | "redo"): HistoryEntrySummary =>
      Object.freeze({ id: entry.id, label: entry.label, ...(entry.author === undefined ? {} : { author: entry.author }), side });
    this.entrySummaries.value = Object.freeze([
      ...[...this.undoStack].reverse().map((entry) => summary(entry, "undo")),
      ...[...this.redoStack].reverse().map((entry) => summary(entry, "redo")),
    ]);
  }

  private captureSide(): EditSide {
    const state = this.s;
    const clips = new Map<string, EditPlacement>();
    const automation = new Map<string, readonly AutomationPoint[]>();
    for (const track of state.tracks) {
      automation.set(track.id, track.volumeAutomation);
      for (const clip of track.clips)
        clips.set(clip.id, {
          trackId: track.id,
          clip,
          time: clip.time,
          name: state.clipNames.get(clip.id),
          ...(clip instanceof MidiClip ? { notes: clip.midi.notes.value } : {}),
        });
    }
    for (const [key, clip] of state.session.slots) {
      const { sceneId, trackId } = splitSlotKey(key);
      clips.set(clip.id, {
        trackId,
        sceneId,
        clip,
        time: clip.time,
        name: state.clipNames.get(clip.id),
        ...(clip instanceof MidiClip ? { notes: clip.midi.notes.value } : {}),
      });
    }
    const scenes = new Map(state.session.scenes.map((scene) => [scene.id, scene] as const));
    const devices = new Map(state.tracks.map((track) => [track.id, track.devices] as const));
    return {
      clips,
      tempoMap: state.tempoMap,
      meterMap: state.meterMap,
      markers: state.markers,
      automation,
      extensions: state.extensions,
      scenes,
      session: state.session,
      devices,
      tracks: new Map(state.tracks.map((track) => [track.id, track] as const)),
      routing: new Map(state.tracks.map((track) => [track.id, track.routing] as const)),
      title: state.title,
      masterVolume: state.masterVolume,
      tuning: state.tuning,
    };
  }

  private runEdit<T>(label: string, action: () => T, author?: string): { result: T; entry: EditEntry | undefined } {
    if (this.editing) throw new Error("Project edits cannot be nested.");
    if (typeof label !== "string" || !label.trim()) throw new RangeError("Project edit needs a non-empty label.");
    if (author !== undefined && (typeof author !== "string" || !author.trim()))
      throw new RangeError("Project edit author must be a non-empty string when given.");
    return untracked(() =>
      batch(() => {
        const previous = this.s;
        const previousIds = new Set(this.ids);
        const previousNextId = nextProjectId.get(this);
        const previousRevisions = this.noteRevisions(previous);
        const before = this.captureSide();
        const editing = { retired: new Set<MidiClip>(), effectParams: new Map<string, Set<TrackShellKey>>() };
        this.editing = editing;
        try {
          const result = action();
          if (typeof (result as { then?: unknown } | null | undefined)?.then === "function") {
            (result as unknown as Promise<unknown>).then(undefined, () => undefined);
            throw new TypeError("Project edit action must be synchronous.");
          }
          this.editing = undefined;
          const after = this.captureSide();
          for (const clip of editing.retired) if (before.clips.get(clip.id)?.clip !== clip && after.clips.get(clip.id)?.clip !== clip) clip.dispose();
          const ids = [...new Set([...before.clips.keys(), ...after.clips.keys()])].filter(
            (id) => !samePlacement(before.clips.get(id), after.clips.get(id)),
          );
          const notes = new Map<string, readonly string[]>();
          for (const id of ids) {
            const was = before.clips.get(id);
            const now = after.clips.get(id);
            if (!was?.notes || !now?.notes || !(was.clip instanceof MidiClip) || !(now.clip instanceof MidiClip) || was.clip.midi !== now.clip.midi)
              continue;
            const touched = changedNoteIds(was.notes, now.notes);
            // An edit that replaced the clip object without touching a note (a loop or range change) keeps the whole-list check: later note edits stay a conflict for it.
            if (touched.length || was.clip === now.clip) notes.set(id, Object.freeze(touched));
          }
          const trackIds = [...new Set([...before.tracks.keys(), ...after.tracks.keys()])].filter(
            (id) => before.tracks.has(id) !== after.tracks.has(id),
          );
          const order = movedScenes([...before.tracks.values()], [...after.tracks.values()]);
          const routing = [...after.routing.keys()].filter((id) => before.routing.has(id) && before.routing.get(id) !== after.routing.get(id));
          const automation = [...after.automation.keys()].filter(
            (id) => before.automation.has(id) && before.automation.get(id) !== after.automation.get(id),
          );
          const shells = new Map<string, readonly TrackShellKey[]>();
          for (const [id, now] of after.tracks) {
            const was = before.tracks.get(id);
            const keys = was ? changedShellKeys(was, now, editing.effectParams.get(id)) : [];
            if (keys.length) shells.set(id, keys);
          }
          const title = before.title !== after.title;
          const masterVolume = before.masterVolume !== after.masterVolume;
          const tuning = before.tuning !== after.tuning;
          const tempo = before.tempoMap !== after.tempoMap;
          const meter = before.meterMap !== after.meterMap;
          const markers = before.markers !== after.markers;
          const extensions = [...new Set([...before.extensions.keys(), ...after.extensions.keys()])].filter(
            (id) => before.extensions.get(id) !== after.extensions.get(id),
          );
          const extensionKeys = new Map<string, readonly string[]>();
          for (const id of extensions) {
            const was = before.extensions.get(id);
            const now = after.extensions.get(id);
            if (was && now && was.version === now.version && plainObject(was.data) && plainObject(now.data))
              extensionKeys.set(id, Object.freeze(changedKeys(was.data, now.data)));
          }
          const scenes = [
            ...new Set([
              ...[...before.scenes.keys(), ...after.scenes.keys()].filter((id) => before.scenes.get(id) !== after.scenes.get(id)),
              ...movedScenes(before.session.scenes, after.session.scenes),
            ]),
          ];
          const devices = [...before.devices.keys()].filter((id) => {
            const now = after.devices.get(id);
            return now !== undefined && !sameDevices(before.devices.get(id)!, now, true);
          });
          if (
            !ids.length &&
            !automation.length &&
            !tempo &&
            !meter &&
            !markers &&
            !extensions.length &&
            !scenes.length &&
            !devices.length &&
            !trackIds.length &&
            !routing.length &&
            !order.length &&
            !shells.size &&
            !title &&
            !masterVolume &&
            !tuning
          ) {
            keptContent.commit(this, undefined);
            // The version follows the history decision: an edit that records no entry leaves `cells.version` where it found it, so a
            // redundant edit never stales another writer's `expectedVersion`. `revision` may have advanced (a Workspace re-applies, harmlessly).
            const now = this.s;
            if (now.edits !== previous.edits) this.store.value = Object.freeze({ ...now, edits: previous.edits });
            this.spentNoteRevisions += this.noteRevisions(this.s) - previousRevisions;
            return { result, entry: undefined };
          }
          const deviceStates = new Set<string>();
          const deviceParameters = new Map<string, readonly string[]>();
          for (const [trackId, list] of before.devices) {
            const next = after.devices.get(trackId) ?? [];
            for (const device of list) {
              const other = next.find((item) => item.id === device.id);
              if (!other) continue;
              // A table that came or went with the state (setDeviceState empties it) belongs to the state bytes: the step puts both back.
              if (!sameDevices([{ ...device, parameters: other.parameters }], [other], true) || device.parameters.length !== other.parameters.length)
                deviceStates.add(device.id);
              const changed = other.parameters
                .filter((item) => device.parameters.find(({ id }) => id === item.id)?.value !== item.value)
                .map(({ id }) => id);
              if (changed.length) deviceParameters.set(device.id, Object.freeze(changed));
            }
          }
          const entry: EditEntry = {
            id: `h${(this.nextEntry++).toString(36)}`,
            label: label.trim(),
            ...(author === undefined ? {} : { author: author.trim() }),
            ids,
            tempo,
            meter,
            markers,
            automation,
            extensions,
            scenes,
            devices,
            tracks: trackIds,
            routing,
            order,
            shells,
            title,
            masterVolume,
            tuning,
            notes,
            extensionKeys,
            deviceStates,
            deviceParameters,
            before,
            after,
          };
          this.pushHistory(entry);
          keptContent.commit(this, entry);
          return { result, entry };
        } catch (error) {
          this.editing = undefined;
          keptContent.discard(this);
          for (const track of this.s.tracks)
            for (const clip of track.clips) if (clip instanceof MidiClip && before.clips.get(clip.id)?.clip !== clip) clip.dispose();
          for (const clip of this.s.session.slots.values()) if (clip instanceof MidiClip && before.clips.get(clip.id)?.clip !== clip) clip.dispose();
          for (const clip of editing.retired) if (!before.clips.has(clip.id) || before.clips.get(clip.id)!.clip !== clip) clip.dispose();
          for (const { clip, time, notes } of before.clips.values()) {
            if (!(clip instanceof MidiClip)) continue;
            midiClipTimes.get(clip)!.value = time;
            if (!sameNotes(clip.midi.notes.value, notes)) clip.midi.setNotes(notes!);
          }
          this.store.value = previous;
          this.ids.clear();
          for (const id of previousIds) this.ids.add(id);
          if (previousNextId === undefined) nextProjectId.delete(this);
          else nextProjectId.set(this, previousNextId);
          this.spentNoteRevisions += this.noteRevisions(previous) - previousRevisions;
          throw error;
        }
      }),
    );
  }

  private pushHistory(entry: EditEntry): void {
    const dropped = this.redoStack;
    this.redoStack = [];
    this.undoStack.push(entry);
    if (this.undoStack.length > HISTORY_LIMIT) dropped.push(this.undoStack.shift()!);
    this.releaseClips(dropped);
    this.publishHistory();
  }

  /** Dispose MIDI clips held only by history entries that were just dropped. */
  private releaseClips(dropped: readonly EditEntry[]): void {
    const reachable = new Set<ProjectClip>([...this.s.tracks.flatMap((track) => track.clips), ...this.s.session.slots.values()]);
    for (const entry of [...this.undoStack, ...this.redoStack])
      for (const side of [entry.before, entry.after]) for (const { clip } of side.clips.values()) reachable.add(clip);
    for (const entry of dropped)
      for (const side of [entry.before, entry.after])
        for (const { clip } of side.clips.values()) if (clip instanceof MidiClip && !reachable.has(clip)) clip.dispose();
  }

  private appliedReceipt(
    entry: EditEntry | undefined,
    side: "before" | "after",
    run: ProjectEditRun = { copies: {}, createdNotes: [], createdTracks: [], createdScenes: [], deviceParameters: [] },
  ): ProjectEditReceipt {
    const { copies, createdNotes, createdTracks, createdScenes, deviceParameters } = run;
    const version = untracked(() => this.cells.version.value);
    const none = { changedTracks: [], removedTracks: [], changedScenes: [], removedScenes: [], song: [] };
    if (!entry)
      return {
        status: "applied",
        version,
        created: [],
        createdNotes,
        createdTracks,
        createdScenes,
        deviceParameters,
        changed: [],
        removed: [],
        ...none,
        copies,
      };
    const target = entry[side];
    const source = side === "after" ? entry.before : entry.after;
    const removedTracks = entry.tracks.filter((id) => !target.tracks.has(id));
    const addedTracks = new Set(entry.tracks.filter((id) => target.tracks.has(id)));
    const changedTracks = [...new Set([...entry.shells.keys(), ...entry.routing, ...entry.devices, ...entry.automation, ...entry.order])].filter(
      (id) => target.tracks.has(id) && !addedTracks.has(id),
    );
    const song: ProjectEditSongPart[] = [];
    if (entry.tempo) song.push("tempo");
    if (entry.meter) song.push("timeSignature");
    if (entry.markers) song.push("markers");
    if (entry.title) song.push("title");
    if (entry.masterVolume) song.push("masterVolume");
    if (entry.tuning) song.push("tuning");
    return {
      status: "applied",
      version,
      id: entry.id,
      ...(entry.author === undefined ? {} : { author: entry.author }),
      created: entry.ids.filter((id) => target.clips.has(id) && !source.clips.has(id)),
      createdNotes,
      createdTracks,
      createdScenes,
      deviceParameters,
      changed: entry.ids.filter((id) => target.clips.has(id) && source.clips.has(id)),
      removed: entry.ids.filter((id) => !target.clips.has(id)),
      changedTracks,
      removedTracks,
      changedScenes: entry.scenes.filter((id) => target.scenes.has(id) && source.scenes.has(id)),
      removedScenes: entry.scenes.filter((id) => !target.scenes.has(id)),
      song,
      copies,
    };
  }

  private stepHistory(kind: "undo" | "redo", expectedVersion: ProjectVersion | undefined, author?: string): ProjectEditReceipt {
    assertProjectActive(this);
    const version = untracked(() => this.cells.version.value);
    if (this.editing) throw new Error("Project history cannot change during an edit.");
    if (author !== undefined && (typeof author !== "string" || !author.trim()))
      return { status: "rejected", version, code: "invalid-request", reason: `${kind} author must be a non-empty string when given.` };
    if (expectedVersion !== undefined && expectedVersion !== version)
      return { status: "conflict", version, reason: "The project changed since this version was read." };
    const stack = kind === "undo" ? this.undoStack : this.redoStack;
    const wanted = author?.trim();
    const index = wanted === undefined ? stack.length - 1 : stack.findLastIndex((item) => item.author === wanted);
    const entry = stack[index];
    if (!entry)
      return {
        status: "rejected",
        version,
        code: kind === "undo" ? "nothing-to-undo" : "nothing-to-redo",
        reason: wanted === undefined ? `Nothing to ${kind}.` : `Nothing to ${kind} by "${wanted}".`,
      };
    const from = kind === "undo" ? "after" : "before";
    const to = kind === "undo" ? "before" : "after";
    if (
      !this.sideIsCurrent(entry, entry[from]) ||
      !this.noteSlotsFree(entry, entry[from], entry[to]) ||
      !this.sharersUnchanged(entry, entry[to]) ||
      !this.sideCanApply(entry, entry[to]) ||
      !this.outOfOrderSafe(stack, index)
    )
      return { status: "conflict", version, reason: `A later change touched what "${entry.label}" edited, so it was left in place.` };
    untracked(() =>
      batch(() => {
        this.applySide(entry, entry[to]);
        entry[to] = this.captureSide();
        keptContent.step(this, entry, kind === "redo");
        stack.splice(index, 1);
        (kind === "undo" ? this.redoStack : this.undoStack).push(entry);
        this.publishHistory();
      }),
    );
    return this.appliedReceipt(entry, to);
  }

  /**
   * Extra refusals for a step that is not the top of its stack (the entries above it were made, or undone, after it).
   * The conflict checks above compare only what the entry touched, which is enough when nothing else touched it. Two cases need more:
   * an entry that added or removed a track, when an entry above it used that track (the track would go or come back without that entry's changes);
   * and an entry whose kept file content moved, because those moves are absolute positions that only compose in stack order.
   */
  private outOfOrderSafe(stack: readonly EditEntry[], index: number): boolean {
    const above = stack.slice(index + 1);
    if (!above.length) return true;
    const entry = stack[index];
    if (keptContent.owns(this, entry) || above.some((other) => keptContent.owns(this, other))) return false;
    if (!entry.tracks.length) return true;
    const trackIds = new Set(entry.tracks);
    return above.every((other) => {
      const used = [...other.shells.keys(), ...other.routing, ...other.devices, ...other.automation, ...other.tracks];
      if (used.some((id) => trackIds.has(id))) return false;
      for (const side of [other.before, other.after]) for (const id of other.ids) if (trackIds.has(side.clips.get(id)?.trackId ?? "")) return false;
      return !other.routing.some(
        (id) =>
          trackIds.has(other.after.routing.get(id)?.outputBusId ?? "") || other.after.routing.get(id)?.sends.some(({ busId }) => trackIds.has(busId)),
      );
    });
  }

  /**
   * Clips outside `entry.ids` that share a note list with a touched clip are not part of the entry, but applying `side` rewrites that list.
   * They must still hold the notes `side` captured for them, or the step would overwrite a later edit.
   */
  private sharersUnchanged(entry: EditEntry, side: EditSide): boolean {
    const touched = new Set(entry.ids);
    const lists = new Set<MidiNotes>();
    for (const id of touched) {
      const clip = side.clips.get(id)?.clip;
      if (clip instanceof MidiClip) lists.add(clip.midi);
    }
    if (!lists.size) return true;
    for (const [id, placement] of side.clips) {
      const clip = placement.clip;
      if (touched.has(id) || !(clip instanceof MidiClip) || !lists.has(clip.midi)) continue;
      if (
        !sameNotes(
          untracked(() => clip.midi.notes.value),
          placement.notes,
        )
      )
        return false;
    }
    return true;
  }

  /**
   * Whether the clip `id` still holds what `side` captured for it. When the edit changed the notes of a clip that kept its note list, only the notes it touched are compared
   * (each must be present and equal, or absent, as in `side`) and the rest of the placement is compared whole; otherwise the whole placement is compared, notes included.
   */
  private placementCurrent(entry: EditEntry, id: string, current: EditPlacement | undefined, side: EditPlacement | undefined): boolean {
    const touched = entry.notes.get(id);
    if (!touched) return samePlacement(current, side);
    if (!current?.notes || !side?.notes) return false;
    return samePlacement(current, side, false) && noteIdsMatch(current.notes, side.notes, touched);
  }

  /** Whether every note the step puts back or moves lands where no later note has arrived. */
  private noteSlotsFree(entry: EditEntry, from: EditSide, to: EditSide): boolean {
    for (const [id, touched] of entry.notes) {
      const was = from.clips.get(id);
      const next = to.clips.get(id);
      if (!was?.notes || !next?.notes || !(was.clip instanceof MidiClip)) continue;
      const { midi } = was.clip;
      if (
        noteSlotTaken(
          untracked(() => midi.notes.value),
          was.notes,
          next.notes,
          touched,
        )
      )
        return false;
    }
    return true;
  }

  /** Whether an extension still holds what `side` captured: the keys the edit changed when it has them listed, the whole record otherwise. */
  private extensionCurrent(entry: EditEntry, id: string, current: ExtensionRecord | undefined, side: ExtensionRecord | undefined): boolean {
    const keys = entry.extensionKeys.get(id);
    // Whole record: by content, not identity or key order, because a per-key restore of a later edit rebuilds the record object and may reorder its keys.
    if (!keys) {
      if (current === side) return true;
      if (!current || !side || current.version !== side.version) return false;
      if (!plainObject(current.data) || !plainObject(side.data)) return sameJson(current.data, side.data);
      const all = Object.keys(side.data);
      return Object.keys(current.data).length === all.length && keysMatch(current.data, side.data, all);
    }
    if (!current || !side || current.version !== side.version || !plainObject(current.data) || !plainObject(side.data)) return false;
    return keysMatch(current.data, side.data, keys);
  }

  private sideIsCurrent(entry: EditEntry, side: EditSide): boolean {
    const current = this.captureSide();
    return (
      entry.ids.every((id) => this.placementCurrent(entry, id, current.clips.get(id), side.clips.get(id))) &&
      (!entry.tempo || current.tempoMap === side.tempoMap) &&
      (!entry.meter || current.meterMap === side.meterMap) &&
      (!entry.markers || current.markers === side.markers) &&
      entry.automation.every((id) => current.automation.get(id) === side.automation.get(id)) &&
      entry.routing.every((id) => current.routing.get(id) === side.routing.get(id)) &&
      [...entry.shells].every(([id, keys]) => sameShellKeys(current.tracks.get(id), side.tracks.get(id), keys)) &&
      (!entry.title || current.title === side.title) &&
      (!entry.masterVolume || current.masterVolume === side.masterVolume) &&
      (!entry.tuning || sameJson(current.tuning, side.tuning)) &&
      entry.tracks.every((id) => {
        const there = current.tracks.get(id);
        if (!there) return !side.tracks.has(id);
        if (!side.tracks.has(id)) return false;
        // A track this step is about to take away must hold nothing a later change put there.
        return (
          [...current.clips.values()].every((placement) => placement.trackId !== id || entry.ids.includes(placement.clip.id)) &&
          sameDevices(current.devices.get(id) ?? [], side.devices.get(id) ?? [], false) &&
          [...current.tracks.values()].every(
            (other) =>
              other.id === id ||
              entry.tracks.includes(other.id) ||
              entry.routing.includes(other.id) ||
              (other.routing.outputBusId !== id && !other.routing.sends.some(({ busId }) => busId === id)),
          )
        );
      }) &&
      entry.extensions.every((id) => this.extensionCurrent(entry, id, current.extensions.get(id), side.extensions.get(id))) &&
      entry.scenes.every((id) => current.scenes.get(id) === side.scenes.get(id)) &&
      // A scene moved outside history leaves the order this step captured; undoing would put it back over that move.
      (!entry.scenes.length || sameSceneOrder(current.session.scenes, side.session.scenes)) &&
      // The same for tracks: a track moved outside history leaves the order this step captured.
      (!entry.order.length || sameSceneOrder([...current.tracks.values()], [...side.tracks.values()])) &&
      // A plug-in's saved state refreshes while it runs, so only the list of devices must match.
      entry.devices.every((id) => {
        const now = current.devices.get(id);
        const there = side.devices.get(id);
        return now !== undefined && there !== undefined && sameDevices(now, there, false);
      }) &&
      // A parameter this step set must still hold the value the step left; one the plug-in moved by itself since belongs to someone else's change.
      [...entry.deviceParameters].every(([deviceId, ids]) => {
        const find = (devices: ReadonlyMap<string, readonly ProjectDevice[]>) =>
          [...devices.values()].flat().find((device) => device.id === deviceId);
        const now = find(current.devices);
        const there = find(side.devices);
        return (
          !now ||
          !there ||
          ids.every((id) => now.parameters.find((item) => item.id === id)?.value === there.parameters.find((item) => item.id === id)?.value)
        );
      })
    );
  }

  /** The clips coming back need their tracks, and must not land on content that arrived after this side was captured. */
  private sideCanApply(entry: EditEntry, side: EditSide): boolean {
    const touched = new Set(entry.ids);
    const tracks = new Map(this.s.tracks.map((track) => [track.id, track]));
    // A track coming back keeps its ID and its devices' IDs only if nothing else has taken them since, and the buses it uses must exist.
    for (const id of entry.tracks) {
      const shell = side.tracks.get(id);
      if (!shell || tracks.has(id)) continue;
      if (this.ids.has(id) || (side.devices.get(id) ?? []).some((device) => this.ids.has(device.id))) return false;
      tracks.set(id, Object.freeze({ ...shell, clips: Object.freeze([]) }));
    }
    for (const id of entry.tracks) if (!side.tracks.has(id)) tracks.delete(id);
    for (const id of entry.shells.keys()) if (!tracks.has(id)) return false;
    for (const id of new Set([...entry.tracks, ...entry.routing])) {
      const routing = side.routing.get(id);
      if (!routing || !tracks.has(id)) continue;
      if ((routing.outputBusId !== null && !tracks.has(routing.outputBusId)) || routing.sends.some(({ busId }) => !tracks.has(busId))) return false;
    }
    const current = this.s.session.scenes;
    // A scene or clip coming back keeps its ID only if nothing else has taken it since.
    const here = new Set(current.map((scene) => scene.id));
    if (entry.scenes.some((id) => side.scenes.has(id) && !here.has(id) && this.ids.has(id))) return false;
    // A device coming back needs its track, and keeps its ID only if no other device took it since.
    for (const id of entry.devices) {
      const track = tracks.get(id);
      if (!track) return false;
      const keep = new Set(track.devices.map((device) => device.id));
      if ((side.devices.get(id) ?? []).some((device) => !keep.has(device.id) && this.ids.has(device.id))) return false;
    }
    const live = new Set(this.s.session.slots.values());
    const present = new Set([...live].map((clip) => clip.id));
    for (const track of this.s.tracks) for (const clip of track.clips) present.add(clip.id);
    return entry.ids.every((id) => {
      const placement = side.clips.get(id);
      if (!placement) return true;
      if (!present.has(id) && this.ids.has(id)) return false;
      const track = tracks.get(placement.trackId);
      if (track?.kind !== placement.clip.kind) return false;
      // A slot clip has no neighbours: the Session grid holds one clip per slot, and its scene must be there or come back with this step.
      if (placement.sceneId !== undefined)
        return here.has(placement.sceneId) ? true : entry.scenes.includes(placement.sceneId) && side.scenes.has(placement.sceneId);
      const { clip, time } = placement;
      const tolerance = clipFrameTolerance(clip);
      return track.clips.every(
        (other) =>
          touched.has(other.id) ||
          side.clips.get(other.id)?.clip === other ||
          other.time >= time + clip.duration - tolerance ||
          other.time + other.duration <= time + tolerance,
      );
    });
  }

  private applySide(entry: EditEntry, side: EditSide): void {
    const ids = new Set(entry.ids);
    // A name or note change leaves the arrangement array alone, so playback and auditions do not see a clip edit.
    const moved = new Set(
      entry.ids.filter((id) => {
        const placement = side.clips.get(id);
        return placement?.clip instanceof MidiClip && placement.clip.time !== placement.time;
      }),
    );
    for (const id of ids) {
      const placement = side.clips.get(id);
      if (placement?.clip instanceof MidiClip) {
        midiClipTimes.get(placement.clip)!.value = placement.time;
        const touched = entry.notes.get(id);
        const now = placement.clip.midi.notes.value;
        const next = touched ? patchNotes(now, placement.notes!, touched) : placement.notes!;
        if (touched ? next !== now : !sameNotes(now, next)) placement.clip.midi.setNotes(next);
      }
      if (placement) this.ids.add(id);
      else this.ids.delete(id);
    }
    let present: readonly ProjectTrack[] = this.s.tracks;
    if (entry.tracks.length) {
      const wanted = new Set(entry.tracks);
      const next = present.filter((track) => !wanted.has(track.id) || side.tracks.has(track.id));
      for (const track of present)
        if (wanted.has(track.id) && !side.tracks.has(track.id)) {
          this.ids.delete(track.id);
          for (const device of track.devices) this.ids.delete(device.id);
        }
      const order = [...side.tracks.keys()];
      for (const [index, id] of order.entries()) {
        if (!wanted.has(id) || next.some((track) => track.id === id)) continue;
        const shell = side.tracks.get(id)!;
        const devices = side.devices.get(id) ?? shell.devices;
        const restored: ProjectTrack = Object.freeze({
          ...shell,
          devices,
          volumeAutomation: side.automation.get(id) ?? shell.volumeAutomation,
          clips: Object.freeze([]),
        });
        const before = order[index - 1];
        next.splice(before === undefined ? 0 : next.findIndex((track) => track.id === before) + 1, 0, restored);
        this.ids.add(id);
        for (const device of devices) this.ids.add(device.id);
      }
      present = next;
    }
    if (entry.order.length) {
      // Tracks this step did not move stay as they are; the ones it moved go after the track that precedes each in `side`.
      const moved = new Set(entry.order);
      const next = present.filter((track) => !moved.has(track.id));
      const wanted = [...side.tracks.keys()];
      for (const [index, id] of wanted.entries()) {
        const track = present.find((item) => item.id === id);
        if (!moved.has(id) || !track) continue;
        let at = 0;
        for (let back = index - 1; back >= 0; back--) {
          const found = next.findIndex((item) => item.id === wanted[back]);
          if (found >= 0) {
            at = found + 1;
            break;
          }
        }
        next.splice(at, 0, track);
      }
      present = next;
    }
    const tracks = present.map((track) => {
      const touchesAutomation = entry.automation.includes(track.id);
      const incomingRouting = entry.routing.includes(track.id) ? side.routing.get(track.id) : undefined;
      const incomingDevices = entry.devices.includes(track.id) ? side.devices.get(track.id) : undefined;
      // A plug-in's saved state and parameter table keep refreshing while it runs: only a device this step added, removed or gave another state takes the side's bytes,
      // and a device that stays takes back only the parameters this step set.
      const devices = incomingDevices?.map((device) => {
        const now = track.devices.find((other) => other.id === device.id);
        if (!now || !entry.before.devices.get(track.id)?.some((other) => other.id === device.id)) return device;
        const state = entry.deviceStates.has(device.id) ? device.state : now.state;
        const parameters = entry.deviceStates.has(device.id)
          ? device.parameters
          : mergeParameterValues(now.parameters, device.parameters, entry.deviceParameters.get(device.id) ?? []);
        const role = now.role ?? device.role; // learned from the plug-in, not part of the step
        if (state === device.state && parameters === device.parameters && role === device.role) return device;
        return Object.freeze({ ...device, ...(role ? { role } : {}), state, parameters });
      });
      if (devices) {
        for (const device of track.devices) this.ids.delete(device.id);
        for (const device of devices) this.ids.add(device.id);
      }
      const incoming = entry.ids.flatMap((id) => {
        const placement = side.clips.get(id);
        return placement?.trackId === track.id && placement.sceneId === undefined ? [placement.clip] : [];
      });
      const outgoing = track.clips.filter((clip) => ids.has(clip.id));
      const sameClips = outgoing.length === incoming.length && outgoing.every((clip) => incoming.includes(clip) && !moved.has(clip.id));
      const shellKeys = entry.shells.get(track.id);
      const shell = shellKeys ? side.tracks.get(track.id) : undefined;
      if (!touchesAutomation && sameClips && !devices && !incomingRouting && !shell) return track;
      return Object.freeze({
        ...(shell && shellKeys ? withShellKeys(track, shell, shellKeys) : track),
        ...(devices ? { devices } : {}),
        ...(incomingRouting ? { routing: incomingRouting } : {}),
        clips: sameClips ? track.clips : this.sortClips([...track.clips.filter((clip) => !ids.has(clip.id)), ...incoming]),
        ...(touchesAutomation ? { volumeAutomation: side.automation.get(track.id) ?? track.volumeAutomation } : {}),
      });
    });
    const clipNames = new Map(this.s.clipNames);
    for (const id of ids) {
      const name = side.clips.get(id)?.name;
      if (name === undefined) clipNames.delete(id);
      else clipNames.set(id, name);
    }
    let session: SessionState | undefined;
    const slotted = [...ids].some((id) => entry.before.clips.get(id)?.sceneId !== undefined || entry.after.clips.get(id)?.sceneId !== undefined);
    if (entry.scenes.length || slotted) {
      const now = this.s.session;
      const touchedScenes = new Set(entry.scenes);
      // Scenes this step did not touch stay as they are; the ones it did come from `side`, each after the scene that precedes it there.
      const scenes = now.scenes.filter((scene) => !touchedScenes.has(scene.id));
      for (const [index, scene] of side.session.scenes.entries()) {
        if (!touchedScenes.has(scene.id)) continue;
        const before = side.session.scenes[index - 1];
        scenes.splice(before ? scenes.findIndex((other) => other.id === before.id) + 1 : 0, 0, scene);
      }
      const slots = new Map([...now.slots].filter(([, clip]) => !ids.has(clip.id)));
      for (const id of ids) {
        const placement = side.clips.get(id);
        if (placement?.sceneId !== undefined) slots.set(slotKey(placement.sceneId, placement.trackId), placement.clip);
      }
      for (const id of entry.scenes) {
        if (touchedScenes.has(id) && !side.scenes.has(id)) this.ids.delete(id);
        else if (side.scenes.has(id)) this.ids.add(id);
      }
      const dropped = new Set(scenes.map(({ id }) => id));
      for (const key of [...slots.keys()]) if (!dropped.has(splitSlotKey(key).sceneId)) slots.delete(key);
      session = Object.freeze({ scenes: Object.freeze(scenes), slots });
    }
    // A tempo step that comes back can change which clip starts first when a track mixes beats and seconds.
    const ordered = entry.tempo ? tracks.map((track) => withStartOrder(track, side.tempoMap)) : tracks;
    this.commit({
      clipNames,
      tracks: Object.freeze(ordered),
      ...(session ? { session } : {}),
      ...(entry.title ? { title: side.title } : {}),
      ...(entry.masterVolume ? { masterVolume: side.masterVolume } : {}),
      ...(entry.tuning ? { tuning: side.tuning } : {}),
      ...(entry.tempo ? { tempoMap: side.tempoMap } : {}),
      ...(entry.meter ? { meterMap: side.meterMap } : {}),
      ...(entry.markers ? { markers: side.markers } : {}),
      ...(entry.extensions.length ? { extensions: this.withExtensions(entry, side.extensions) } : {}),
    });
  }

  private withExtensions(entry: EditEntry, from: ReadonlyMap<string, ExtensionRecord>): ReadonlyMap<string, ExtensionRecord> {
    const extensions = new Map(this.s.extensions);
    for (const id of entry.extensions) {
      const record = from.get(id);
      const keys = entry.extensionKeys.get(id);
      const now = extensions.get(id);
      if (keys && record && now && plainObject(record.data) && plainObject(now.data)) {
        // Only the keys this edit changed come from `from`; the others keep what they hold now.
        const data: Record<string, unknown> = { ...now.data };
        for (const key of keys) {
          if (Object.hasOwn(record.data, key)) data[key] = record.data[key];
          else delete data[key];
        }
        extensions.set(id, Object.freeze({ version: now.version, data: Object.freeze(data) as ExtensionRecord["data"] }));
      } else if (record) extensions.set(id, record);
      else extensions.delete(id);
    }
    return extensions;
  }

  /**
   * True when any clip (timeline or Session slot) plays from a file-backed `AudioMedia` (a long take on disk, a clip read from a `.dawproject`) instead of in-memory PCM. Tracked.
   * Such a song cannot be written by `saveDawProject` (it throws): save it with `saveDawProjectTo` (or `saveWorkspaceTo`), which streams the audio, or `saveWorkspace`, which reads it into bytes.
   */
  get hasFileBackedAudio(): boolean {
    const fileBacked = (clip: ProjectClip) => clip.kind === "audio" && !!(clip.media || clip.stretch?.source.media);
    const state = this.store.value;
    return state.tracks.some(({ clips }) => clips.some(fileBacked)) || [...state.session.slots.values()].some(fileBacked);
  }

  /** The tracks in order, each with its clips (timeline only), mixer settings and devices. Tracked. */
  get tracks(): readonly ProjectTrack[] {
    return this.store.value.tracks;
  }

  /** The master level as linear gain: 0 or more, default 1 (unity). Tracked. */
  get masterVolume(): number {
    return this.store.value.masterVolume;
  }

  /** Set the master level as linear gain: a finite number, 0 or more (1 is unity). A running Workspace applies it in the same task turn. Inside `project.edit` it joins that Undo step and the version; outside it makes neither. */
  setMasterVolume(volume: number): void {
    assertProjectActive(this);
    if (!Number.isFinite(volume) || volume < 0) throw new RangeError("Project master volume needs a finite non-negative value.");
    if (volume === this.s.masterVolume) return;
    this.commit({ masterVolume: volume }, this.valueWriteIsEdit);
  }

  /**
   * The song-wide tuning table, used by every track without its own (`ProjectTrack.tuning`); `null` is 12-TET with A4 (key 69) at 440 Hz. Tracked.
   * A track sounds `track.tuning ?? project.tuning`.
   */
  get tuning(): Tuning | null {
    return this.store.value.tuning;
  }

  /**
   * Set the song's tuning table, or clear it (`null`, 12-TET). Notes keep their keys; only what the keys sound like changes. Validated like `Tuning` says
   * (integer `reference.key` 0-127, `reference.hz` > 0, `period` > 0, `degrees` from 0, strictly ascending, each below `period`); an invalid table throws a RangeError and changes nothing.
   * Writing the table the song already has changes nothing, so it makes no version and no history entry. One Undo step and a new version, like any song edit (recorded for Undo inside `project.edit` or as an `applyEdits` operation, which takes an `author`); Undo conflicts when a later change touched the same table. Through `applyEdits` an invalid table is rejected with `edit-failed`. Operation `setTuning`.
   */
  setTuning(tuning: Tuning | null): void {
    assertProjectActive(this);
    const next = tuning === null ? null : normalizeTuning(tuning);
    if (sameJson(this.s.tuning, next)) return;
    this.commit({ tuning: next });
  }

  /** Beat to seconds conversion for the current tempo changes. Tracked. */
  get tempoMap(): TempoMap {
    return this.store.value.tempoMap;
  }

  /** Convert a clip's native position and offset (seconds for audio, beats for MIDI and warped audio) to project seconds. Tracks tempo changes. */
  clipTimeSeconds(clip: ProjectClip, localTime = 0): number {
    return clipSeconds(this.store.value.tempoMap, clip, localTime);
  }

  /** Where a clip starts and ends on the timeline in project seconds under the current tempo map, whatever unit the clip is in. Tracks tempo changes. */
  clipSpanSeconds(clip: ProjectClip): Readonly<{ start: number; end: number }> {
    const tempoMap = this.store.value.tempoMap;
    return Object.freeze({ start: clipSeconds(tempoMap, clip), end: clipSeconds(tempoMap, clip, clip.duration) });
  }

  /** Clips in start order, by project seconds: a track can hold clips in several units (beats and seconds MIDI, warped and plain audio). */
  private sortClips(clips: ProjectClip[]): readonly ProjectClip[] {
    return untracked(() => clipsByStart(clips, this.s.tempoMap));
  }

  /** The tempo at beat 0. Tracked. */
  get bpm(): number {
    return this.store.value.tempoMap.initialBpm;
  }

  /** The time signature at beat 0. Tracked. */
  get signature(): readonly [number, number] {
    return this.store.value.meterMap.initial;
  }

  /** The time signatures and bar arithmetic (`beatToBar`, `barToBeat`). Tracked. */
  get meterMap(): MeterMap {
    return this.store.value.meterMap;
  }

  /** Replace the time signature changes. Each is `{ beat, numerator, denominator }`: beat 0 or more (unique), an integer numerator and a power-of-two denominator. A change at beat 0 sets the starting signature; without one the starting signature stays. A change starts a new bar where it sits. Changes are saved as `Arrangement/TimeSignatureAutomation` and are part of `project.edit` history. */
  setTimeSignatureChanges(changes: readonly TimeSignatureChange[]): void {
    assertProjectActive(this);
    const starts = changes.filter(({ beat }) => beat === 0);
    if (starts.length > 1)
      throw new RangeError("Project time signatures need unique positive beats, an integer numerator and a power-of-two denominator.");
    const initial = starts.length ? ([starts[0].numerator, starts[0].denominator] as const) : this.s.meterMap.initial;
    const meterMap = new MeterMap(
      initial,
      changes.filter(({ beat }) => beat !== 0),
    );
    const now = this.s.meterMap;
    if (now.initial[0] === meterMap.initial[0] && now.initial[1] === meterMap.initial[1] && sameJson(now.changes, meterMap.changes)) return;
    this.commit({ meterMap });
  }

  /** Replace the tempo changes. Each is `{ beat, bpm }`: beat 0 or more (unique), `bpm` at least 1. A change at beat 0 sets the starting tempo; without one the starting tempo stays. A running Workspace rebases Clock's absolute AudioContext tempo events itself; await `workspace.flush()` when a following operation depends on the change. The map is saved as `Arrangement/TempoAutomation` with `hold` points. */
  setTempoChanges(changes: readonly TempoChange[]): void {
    assertProjectActive(this);
    const starts = changes.filter(({ beat }) => beat === 0);
    if (starts.length > 1) throw new RangeError("Project tempo changes need unique positive beats and BPM.");
    const bpm = starts[0]?.bpm ?? this.s.tempoMap.initialBpm;
    if (starts.length && (!Number.isFinite(bpm) || bpm < 1)) throw new RangeError("Project BPM must be a finite number of at least 1.");
    const tempoMap = new TempoMap(
      bpm,
      changes.filter(({ beat }) => beat !== 0),
    );
    if (this.s.tempoMap.initialBpm === tempoMap.initialBpm && sameJson(this.s.tempoMap.changes, tempoMap.changes)) return;
    // Clips in beats and clips in seconds can swap places when the tempo moves, and a track keeps its clips in start order.
    const tracks = this.s.tracks.map((track) => withStartOrder(track, tempoMap));
    this.commit(tracks.some((track, index) => track !== this.s.tracks[index]) ? { tempoMap, tracks: Object.freeze(tracks) } : { tempoMap });
  }

  /** The markers in time order; each `time` is in project seconds from 0. Tracked. */
  get markers(): readonly ProjectMarker[] {
    return this.store.value.markers;
  }

  /** Stable content snapshot for a separate render runtime. File-backed media remains borrowed. */
  snapshot(): Project {
    return untracked(() => this.snapshotUntracked());
  }

  private snapshotUntracked(borrowAudio = false): Project {
    assertProjectActive(this);
    const state = this.s;
    const copy = new Project({ title: state.title, bpm: state.tempoMap.initialBpm, signature: state.meterMap.initial });
    const recordings = new Map<readonly Float32Array[], readonly Float32Array[]>();
    // Linked clips stay linked in the copy.
    const shares = new Map<MidiNotes, MidiNotes>();
    const mirror = (clip: MidiClip): MidiClip => {
      const shared = shares.get(clip.midi);
      const next = new MidiClip(
        clip.id,
        clip.time,
        { notes: clip.midi.notes.value, duration: clip.duration, events: clip.events, sourceOffset: clip.sourceOffset, timeBase: clip.timeBase },
        clip.loop,
        shared,
      );
      if (!shared) shares.set(clip.midi, next.midi);
      return next;
    };
    const tracks = Object.freeze(
      state.tracks.map((track) =>
        Object.freeze({
          ...track,
          devices: Object.freeze(track.devices.map((device) => Object.freeze({ ...device, state: new Uint8Array(device.state) }))),
          clips: Object.freeze(
            track.clips.map((clip) => (clip instanceof MidiClip ? mirror(clip) : borrowAudio ? clip : snapshotAudioClip(clip, recordings))),
          ),
        }),
      ),
    );
    const slots = new Map<string, ProjectClip>();
    for (const [key, clip] of state.session.slots)
      slots.set(key, clip instanceof MidiClip ? mirror(clip) : borrowAudio ? clip : snapshotAudioClip(clip, recordings));
    copy.commit({
      masterVolume: state.masterVolume,
      tuning: state.tuning,
      tempoMap: state.tempoMap,
      meterMap: state.meterMap,
      markers: state.markers,
      clipNames: state.clipNames,
      tracks,
      extensions: state.extensions,
      session: slots.size || state.session.scenes.length ? Object.freeze({ scenes: state.session.scenes, slots }) : emptySession,
    });
    for (const scene of state.session.scenes) copy.ids.add(scene.id);
    for (const clip of slots.values()) copy.ids.add(clip.id);
    for (const track of tracks) {
      copy.ids.add(track.id);
      for (const device of track.devices) copy.ids.add(device.id);
      for (const clip of track.clips) copy.ids.add(clip.id);
    }
    nextProjectId.set(copy, nextProjectId.get(this) ?? 1);
    const untrusted = importedBundles.get(this);
    if (untrusted) importedBundles.set(copy, new Set(untrusted));
    const preserved = preservedEntries.get(this);
    if (preserved) preservedEntries.set(copy, preserved);
    return copy;
  }

  /** Replace all markers. Each has a `time` in project seconds (0 or more, unique) and a non-empty `name`; the list is stored sorted by time. */
  setMarkers(markers: readonly ProjectMarker[]): void {
    assertProjectActive(this);
    if (markers.some((marker) => typeof marker.name !== "string")) throw new RangeError("Project markers need unique non-negative times and names.");
    for (const marker of markers) validateXmlText(marker.name);
    const sorted = markers.map((marker) => Object.freeze({ time: marker.time, name: marker.name.trim() })).sort((a, b) => a.time - b.time);
    if (sorted.some((marker, index) => !validTime(marker.time) || !marker.name || (index > 0 && sorted[index - 1].time === marker.time)))
      throw new RangeError("Project markers need unique non-negative times and names.");
    if (sameJson(this.s.markers, sorted)) return;
    this.commit({ markers: Object.freeze(sorted) });
  }

  /** The song title: a non-empty string. Tracked. */
  get title(): string {
    return this.store.value.title;
  }

  /** Set the song title: a non-empty string after trimming, XML-safe characters only. */
  setTitle(title: string): void {
    assertProjectActive(this);
    validateXmlText(title);
    if (!title.trim()) throw new RangeError("Project title must not be empty.");
    this.commit({ title: title.trim() });
  }

  private reserve(id: string | undefined, prefix: string): string {
    const chosen =
      id ??
      (() => {
        let candidate: string;
        let next = nextProjectId.get(this) ?? 1;
        do candidate = `${prefix}${next++}`;
        while (collidesWithProjectId(candidate, this.ids));
        nextProjectId.set(this, next);
        return candidate;
      })();
    if (!validProjectId(chosen) || collidesWithProjectId(chosen, this.ids)) throw new Error("Project IDs must be unique XML IDs.");
    const suffix = /^(?:clip|device|track|scene)(\d+)$/.exec(chosen);
    const number = suffix && Number(suffix[1]);
    if (number && Number.isSafeInteger(number + 1)) nextProjectId.set(this, Math.max(number + 1, nextProjectId.get(this) ?? 1));
    this.ids.add(chosen);
    return chosen;
  }

  /** Add a track at the end. `volume` is linear gain, 0 or more (default 1); `pan` is -1 to 1 (default 0); `muted` and `solo` default false; `busRole` (bus tracks only) defaults to "submix"; `color` is `#rrggbb` or `null` (default none); `id` defaults to `trackN`. */
  addTrack(
    name: string,
    kind: TrackKind,
    options: { id?: string; volume?: number; muted?: boolean; solo?: boolean; pan?: number; busRole?: BusRole; color?: string | null } = {},
  ): ProjectTrack {
    assertProjectActive(this);
    validateXmlText(name);
    if (!name || (kind !== "audio" && kind !== "midi" && kind !== "bus") || !Number.isFinite(options.volume ?? 1) || (options.volume ?? 1) < 0)
      throw new RangeError("Project tracks need a name, kind and non-negative volume.");
    if (
      typeof (options.muted ?? false) !== "boolean" ||
      typeof (options.solo ?? false) !== "boolean" ||
      !Number.isFinite(options.pan ?? 0) ||
      Math.abs(options.pan ?? 0) > 1
    )
      throw new RangeError("Project track mixer options need boolean mute/solo and pan from -1 to 1.");
    if (options.busRole !== undefined && (kind !== "bus" || (options.busRole !== "submix" && options.busRole !== "effect")))
      throw new Error("Project bus roles need a bus track and a supported role.");
    const track: ProjectTrack = Object.freeze({
      id: this.reserve(options.id, "track"),
      name,
      color: options.color === undefined ? null : normalizeTrackColor(options.color),
      kind,
      ...(kind === "bus" ? { busRole: options.busRole ?? "submix" } : {}),
      routing: masterRouting,
      volume: options.volume ?? 1,
      muted: options.muted ?? false,
      solo: options.solo ?? false,
      pan: options.pan ?? 0,
      volumeAutomation: Object.freeze([]),
      parameterAutomation: Object.freeze([]),
      controllerLanes: Object.freeze([]),
      generator: null,
      tuning: null,
      sampler: null,
      patch: null,
      devices: Object.freeze([]),
      effects: Object.freeze([]),
      effectMacros: Object.freeze([]),
      modulation: noModulation,
      clips: Object.freeze([]),
    });
    this.commit({ tracks: Object.freeze([...this.s.tracks, track]) });
    return track;
  }

  private track(id: string, kind: TrackKind): ProjectTrack {
    const track = this.s.tracks.find((item) => item.id === id);
    if (!track || track.kind !== kind) throw new Error("Project clip needs a matching track.");
    return track;
  }

  private replace(track: ProjectTrack, patch: Partial<ProjectTrack>, state: Partial<Pick<ProjectState, "clipNames">> = {}, isEdit = true): void {
    this.commit(
      {
        ...state,
        tracks: Object.freeze(this.s.tracks.map((item) => (item.id === track.id ? Object.freeze({ ...item, ...patch }) : item))),
      },
      isEdit,
    );
  }

  /** Whether a mixer value write counts as a song edit: only inside `project.edit` or `applyEdits`. A direct write advances `revision` but not the song version. */
  private get valueWriteIsEdit(): boolean {
    return this.editing !== undefined;
  }

  /** Set a track's level as linear gain: a finite number, 0 or more (default 1 is unity; there is no upper limit). Called outside `project.edit` it makes no Undo step and no new `cells.version`; inside one it is part of that edit. */
  setTrackVolume(trackId: string, volume: number): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track || !Number.isFinite(volume) || volume < 0)
      throw new RangeError("Project track volume needs an existing track and non-negative value.");
    this.replace(track, { volume }, {}, this.valueWriteIsEdit);
  }

  /** Rename a track: a non-empty string after trimming, XML-safe characters only. Names need not be unique. */
  setTrackName(trackId: string, name: string): void {
    assertProjectActive(this);
    validateXmlText(name);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track || !name.trim()) throw new RangeError("Project track name needs an existing track and non-empty name.");
    const renamed = name.trim();
    // a sidechain entry keeps its source's name (for the warning when that track is deleted): follow the rename in the same edit
    const tracks = this.s.tracks.map((item) => {
      if (item.id === trackId) return Object.freeze({ ...item, name: renamed });
      if (!item.effects.some((slot) => Object.values(slot.sidechain ?? {}).some((source) => source.trackId === trackId && source.label !== renamed)))
        return item;
      const effects = item.effects.map((slot) => {
        if (!slot.sidechain) return slot;
        const sidechain = Object.fromEntries(
          Object.entries(slot.sidechain).map(([jack, source]) => [
            jack,
            source.trackId === trackId ? Object.freeze({ ...source, label: renamed }) : source,
          ]),
        );
        return Object.freeze({ ...slot, sidechain: Object.freeze(sidechain) }) as EffectSlot;
      });
      return Object.freeze({ ...item, effects: Object.freeze(effects) });
    });
    this.commit({ tracks: Object.freeze(tracks) });
  }

  /** Set a track's colour: `#rrggbb` in either case (stored lowercase) or `null` for none. Anything else throws a `RangeError` and changes nothing. Names and colours need not be unique. It is tracked, joins the surrounding `project.edit` as one Undo step, and carries the author like `setTrackName`. `read_project` lists each track's `color` (empty for none). */
  setTrackColor(trackId: string, color: string | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new RangeError("Project track colour needs an existing track.");
    const next = normalizeTrackColor(color);
    if (next === track.color) return;
    this.replace(track, { color: next });
  }

  /**
   * Move a track so it sits at position `index` of `project.tracks` once the move is done (0 is first; the other tracks shift). Audio, MIDI and bus tracks all move; the master is not in the list.
   * The same position is no change. Throws a `RangeError` for an unknown track or an `index` that is not an integer from 0 to `tracks.length - 1`, and changes nothing.
   * Only the order changes: routing, sends and sidechains follow track IDs, not positions. It is tracked, joins the surrounding `project.edit` as one Undo step, and carries the author like `setTrackName`.
   * Undo of a move puts the track back after its own neighbour and is refused (`conflict`) when someone else has reordered the tracks since.
   */
  moveTrack(trackId: string, index: number): void {
    assertProjectActive(this);
    const from = this.s.tracks.findIndex((item) => item.id === trackId);
    if (from < 0) throw new RangeError("Project moveTrack needs an existing track.");
    if (!Number.isInteger(index) || index < 0 || index >= this.s.tracks.length)
      throw new RangeError(`Project moveTrack needs a position from 0 to ${this.s.tracks.length - 1}.`);
    if (from === index) return;
    const tracks = this.s.tracks.filter((item) => item.id !== trackId);
    tracks.splice(index, 0, this.s.tracks[from]);
    this.commit({ tracks: Object.freeze(tracks) });
  }

  /** Mute or unmute a track. Mute wins over solo. Default unmuted. Outside `project.edit` it makes no Undo step and no new `cells.version`. A running Workspace applies it in the task turn that made the edit, so no `flush()` is needed for the sound to change; a burst of fader moves is applied in order without a click. */
  setTrackMuted(trackId: string, muted: boolean): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track || typeof muted !== "boolean") throw new RangeError("Project track mute needs an existing track and boolean value.");
    this.replace(track, { muted }, {}, this.valueWriteIsEdit);
  }

  /** Solo or unsolo a track; while any track is soloed the others are silent. Solo follows the graph to and from a bus. Default off. Outside `project.edit` it makes no Undo step and no new `cells.version`. */
  setTrackSolo(trackId: string, solo: boolean): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track || typeof solo !== "boolean") throw new RangeError("Project track solo needs an existing track and boolean value.");
    this.replace(track, { solo }, {}, this.valueWriteIsEdit);
  }

  /**
   * Set a track's stereo position from -1 (left) to 1 (right); 0 is centre, the default. Outside `project.edit` it makes no Undo step and no new `cells.version`.
   * A channel pans a mono input with the equal-power law (about -3 dB per side at center). It pans a stereo input with the stereo law, which plays the same signal 1.41 times louder at center and 2 times louder at the sides.
   * A track with a plug-in, an effect or a stereo clip uses the stereo law; a track of mono clips alone uses the mono law. When a device change switches a track between mono and stereo, the level glides over the 25 ms crossfade.
   */
  setTrackPan(trackId: string, pan: number): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track || !Number.isFinite(pan) || Math.abs(pan) > 1)
      throw new RangeError("Project track pan needs an existing track and a value from -1 to 1.");
    this.replace(track, { pan }, {}, this.valueWriteIsEdit);
  }

  /**
   * Atomically replace the dry output and post-fader sends for one track. The model rejects unknown targets and feedback cycles before changing the graph. It works with or without a live Workspace;
   * a running Workspace rewires in the task turn that made the edit, without replacing devices or stopping the transport, and `flush()` gives a deterministic routing readback.
   * Removing a destination restores incoming main outputs to master and drops sends to the removed bus. Soloing a return keeps its inputs and suppresses their parallel dry outputs.
   */
  setTrackRouting(trackId: string, routing: TrackRouting): void {
    assertProjectActive(this);
    const tracks = new Map(this.s.tracks.map((track) => [track.id, track]));
    const track = tracks.get(trackId);
    if (!track) throw new Error("Project track routing needs an existing track.");
    const targets = routing.sends.map(({ busId }) => busId);
    if (
      new Set(targets).size !== targets.length ||
      routing.sends.some(({ gain }) => !Number.isFinite(gain) || gain < 0) ||
      [...targets, ...(routing.outputBusId === null ? [] : [routing.outputBusId])].some((id) => tracks.get(id)?.kind !== "bus")
    ) {
      throw new Error("Project routes need existing buses, unique sends and non-negative send gain.");
    }
    const loops = checkTrackLoops(
      this.s.tracks.map((item) =>
        item.id === trackId
          ? { ...item, routing: { outputBusId: routing.outputBusId, sends: routing.sends.map(({ busId, gain }) => ({ busId, gain })) } }
          : item,
      ),
      trackId,
    );
    if (!loops.ok) throw new Error(`Project track routing cannot form a cycle: ${loops.message}`);
    const next = Object.freeze({
      outputBusId: routing.outputBusId,
      sends: Object.freeze(routing.sends.map(({ busId, gain }) => Object.freeze({ busId, gain }))),
    });
    if (sameJson(track.routing, next)) return;
    this.replace(track, { routing: next, parameterAutomation: lanesAfterSends(track, next.sends) });
  }

  /**
   * Set the level of one existing send of a track as linear gain (a finite number, 0 or more, 1 is unity). Called outside `project.edit` it makes no Undo step and no new `cells.version`; inside one it is part of that edit.
   * Throws for an unknown track, a track with no send to `busId`, or a gain that is not 0 or more.
   */
  setTrackSendGain(trackId: string, busId: string, gain: number): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track?.routing.sends.some((send) => send.busId === busId) || !Number.isFinite(gain) || gain < 0)
      throw new RangeError("Project send gain needs an existing send and a non-negative value.");
    const sends = Object.freeze(track.routing.sends.map((send) => (send.busId === busId ? Object.freeze({ busId, gain }) : send)));
    this.replace(track, { routing: Object.freeze({ outputBusId: track.routing.outputBusId, sends }) }, {}, this.valueWriteIsEdit);
  }

  /**
   * Replace the ordered inserts (built-in filter, delay, EQ, compressor, limiter, reverb, or app-defined custom effects) after the track's WebCLAP devices. Use it for headless project edits and await `workspace.flush()` when you need to wait for the effects to reflect the edit.
   * A running Workspace applies the edit to the effects in the task turn that made it, preserving transport and loaded WebCLAP hosts. Apply editor mutations with it so the controls, audio and saved settings share one owner.
   */
  setTrackEffects(trackId: string, effects: readonly EffectSlot[]): void {
    this.writeTrackEffects(trackId, effects, true);
  }

  private writeTrackEffects(trackId: string, effects: readonly EffectSlot[], isEdit: boolean): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project effects need an existing track.");
    const checked = normalizeEffects(effects);
    this.assertNoSidechainLoop(track, checked);
    const effectMacros = retainEffectMacroTargets(checked, track.effectMacros);
    const parameterAutomation = lanesAfterEffects(track, checked);
    const modulation = modulationAfterEffects(track.modulation, checked);
    if (
      sameJson(track.effects, checked) &&
      sameJson(track.effectMacros, effectMacros) &&
      parameterAutomation === track.parameterAutomation &&
      modulation === track.modulation
    )
      return;
    this.replace(
      track,
      {
        effects: checked,
        effectMacros,
        ...(parameterAutomation === track.parameterAutomation ? {} : { parameterAutomation }),
        ...(modulation === track.modulation ? {} : { modulation }),
      },
      {},
      isEdit,
    );
  }

  /** Throws when `effects` on `track` would close a delay-free loop through the sidechains (the tracks' buses and sends included). Costs nothing for inserts with no sidechain. */
  private assertNoSidechainLoop(track: ProjectTrack, effects: readonly EffectSlot[]): void {
    if (!effects.some((slot) => slot.sidechain)) return;
    const loops = checkTrackLoops(this.s.tracks.map((item) => (item.id === track.id ? { ...item, effects } : item)));
    if (!loops.ok) throw new Error(`Project sidechain refused: ${loops.message}`);
  }

  /**
   * Feed the extra input `jack` of insert `slotId` (on `trackId`) from another track's signal, or clear it with `null`. `source` is `{ trackId, tap }`; `tap` is `"pre-fader"` (after the source's inserts, before its
   * fader, pan and mute; the default) or `"post-fader"`. The key steers the insert without passing through it, and is saved on the slot by input name: `"sidechain"` on a `Ducker`, a `Compressor` (it detects from the
   * key only while its `external` is on) and a rack insert with a Sidechain In module. The source is the track's ID, so a rename changes nothing, and deleting the track leaves the entry in place (the input goes
   * silent and the Workspace reports it; Undo of the delete restores the sound). One Undo step and a new version, like any song edit; writing what the slot already has changes nothing. Throws for an unknown track,
   * insert or source track, an invalid tap, and a source that would close a delay-free loop (the message names the tracks in order, such as `"Pad" sends to "Bus", "Bus" keys "Pad"`; a later send cannot close a loop through an existing sidechain): see `sidechainSources` for the tracks that can be chosen.
   * A built-in compressor slot detects from its key while the slot names a `sidechain` source, and from its own audio otherwise; with a source that is gone the key is silence, so it does not compress. `Limiter` takes no key.
   * The key lines up with the audio it steers and is never late. A key from a faster source than the audio at the insert is delayed to match. A key from a slower source (a kick track that reports latency) would arrive late, so the keyed track's audio is held back just enough before its inserts (a delay made only when needed), and the mix lags by that much like any latency; `cells.latency` includes it. Key delays and leads count against the 1 second limit of latency compensation.
   * Connecting or clearing a key fades it over 15 ms; the key never reaches an output, so no click comes from the edit itself. A change that makes a track newly need compensation (a source that gains latency) steps its delay like any compensation edit. Offline renders wire the keys the same way, and a render does not refuse a song whose sidechain has no source: it renders the silent key.
   */
  setEffectSidechain(trackId: string, slotId: string, jack: string, source: Readonly<{ trackId: string; tap?: SidechainTap }> | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    const slot = track?.effects.find((item) => item.id === slotId);
    if (!track || !slot) throw new Error("Project sidechain needs an existing track and insert.");
    if (typeof jack !== "string" || !jack) throw new RangeError('Project sidechain needs the name of the insert\'s input, such as "sidechain".');
    let next: SidechainSource | null = null;
    if (source !== null) {
      const tap = source?.tap ?? "pre-fader";
      if (!source || typeof source.trackId !== "string" || !SIDECHAIN_TAPS.includes(tap))
        throw new RangeError(`Project sidechain needs a source { trackId, tap } with tap ${SIDECHAIN_TAPS.join(" or ")}, or null to clear.`);
      if (!this.s.tracks.some((item) => item.id === source.trackId)) throw new Error("Project sidechain needs an existing source track.");
      next = Object.freeze({ trackId: source.trackId, tap, label: this.s.tracks.find((item) => item.id === source.trackId)!.name });
    }
    if (sameJson(slot.sidechain?.[jack] ?? null, next)) return;
    const tracks = withSidechain(this.s.tracks, trackId, slotId, jack, next);
    const loops = checkTrackLoops(tracks, next?.trackId);
    if (!loops.ok) throw new Error(`Project sidechain refused: ${loops.message}`);
    const effects = normalizeEffects(tracks.find((item) => item.id === trackId)!.effects);
    this.replace(track, { effects });
  }

  /** Every sidechain on a track's inserts, in insert order: the insert, its input name and where it is fed from. Throws for an unknown track. Tracked. */
  trackSidechains(trackId: string): readonly TrackSidechain[] {
    const track = this.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project sidechains need an existing track.");
    return trackSidechains(track);
  }

  /** The tracks input `jack` of insert `slotId` on `trackId` can be fed from, and the ones that would close a delay-free loop with the sentence that says why. Throws for an unknown track or insert. Tracked. */
  sidechainSources(trackId: string, slotId: string, jack: string): SidechainSources {
    const tracks = this.tracks;
    const track = tracks.find((item) => item.id === trackId);
    if (!track?.effects.some((slot) => slot.id === slotId)) throw new Error("Project sidechain sources need an existing track and insert.");
    return sidechainSources(tracks, trackId, slotId, jack);
  }

  /** Apply both the ordered inserts and their macro settings as one Project edit. Macro settings are in `track.effectMacros`. Await `workspace.flush()` after structural effects edits. The rendered audio fallback carries the audible settings to other DAWs. */
  setTrackEffectPreset(trackId: string, preset: EffectPreset): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project effects need an existing track.");
    const { effects, macros } = normalizeEffectPreset(preset);
    this.assertNoSidechainLoop(track, effects);
    const parameterAutomation = lanesAfterEffects(track, effects);
    for (const macro of macros)
      for (const { slotId, parameter } of macro.targets)
        if (parameterAutomation.some((lane) => lane.deviceId === effectDeviceId(track.id, slotId) && lane.parameterId === parameter))
          throw new Error(
            `Project macro "${macro.id}" cannot drive effect parameter "${parameter}" of "${slotId}" while it has an automation lane; remove the lane first.`,
          );
    const modulation = modulationAfterEffects(track.modulation, effects);
    this.replace(track, {
      effects,
      effectMacros: macros,
      ...(parameterAutomation === track.parameterAutomation ? {} : { parameterAutomation }),
      ...(modulation === track.modulation ? {} : { modulation }),
    });
  }

  /** Set one effect macro of a track to a value from 0 to 1; its mapped effect parameters follow. Outside `project.edit` it makes no Undo step and no new `cells.version`. A running Workspace moves the native macro timeline and every mapped parameter on the audio thread in the task turn that made the edit, without stopping transport; bind a UI knob to `workspace.trackMacroValue` for reads. Project archives preserve mappings and positions in Audiorective metadata. */
  setTrackMacroValue(trackId: string, macroId: string, value: number): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    const macro = track?.effectMacros.find((item) => item.id === macroId);
    if (!track || !macro) throw new Error("Project macro needs an existing track and macro.");
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("TrackEffects macro value needs a number from 0 to 1.");
    if (macro.value === value) return;
    this.replace(
      track,
      { effectMacros: Object.freeze(track.effectMacros.map((item) => (item === macro ? Object.freeze({ ...item, value }) : item))) },
      {},
      this.valueWriteIsEdit,
    );
  }

  /**
   * Give a MIDI track a generator, replace its settings or remove it (`null`): the track's notes are then made while the Arrangement plays, by the `GeneratorDefinition` named by `settings.generator`
   * (`definition.settings({ seed, values })` builds valid settings). One Undo step and a new version, like any song edit; the same settings change nothing. A parameter lane follows the generator: replacing it with
   * another definition, or removing it, removes the lanes of its parameters in the same edit, and a table whose new range excludes a lane's point is refused. Throws for an unknown track, a track that is not a MIDI track
   * (`null` on any track clears nothing and is accepted) and invalid settings.
   */
  setTrackGenerator(trackId: string, settings: TrackGenerator | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project track generator needs an existing track.");
    if (settings !== null && track.kind !== "midi") throw new Error("Project track generator needs a MIDI track.");
    const next = settings === null ? null : normalizeTrackGenerator(settings);
    if (sameJson(track.generator, next)) return;
    const parameterAutomation = lanesAfterGenerator(track, next);
    this.replace(track, { generator: next, ...(parameterAutomation === track.parameterAutomation ? {} : { parameterAutomation }) });
  }

  /**
   * Give a track its own tuning table, or `null` to make it follow the song's again. A track's own table wins over the song's; an unknown track or an invalid table throws and changes nothing
   * (same rules as `setTuning`). Writing what the track already has changes nothing. One Undo step and a new version, like any song edit; operation `setTrackTuning`.
   */
  setTrackTuning(trackId: string, tuning: Tuning | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project track tuning needs an existing track.");
    const next = tuning === null ? null : normalizeTuning(tuning);
    if (sameJson(track.tuning, next)) return;
    this.replace(track, { tuning: next });
  }

  /**
   * Give a MIDI track a sampler saved in the song, or remove it (`null`). `sampler` is `{ zones }`, 1 to 128 zones, each `{ id?, name?, audio, rootNote?, lowNote?, highNote?, release?, volume?, chokeGroup?, loopStart?, loopEnd?, lowVelocity?, highVelocity?, tune? }`
   * (see `SamplerZoneInput`); a drum kit is one zone per key (`lowNote` equal to `highNote`). The audio is copied. Without an instrument plug-in and without a `WorkspaceOptions.instruments` entry for the
   * track, a note sounds every zone whose `lowNote`..`highNote` holds its key and whose `lowVelocity`..`highVelocity` holds its velocity (ends included), layered; each zone plays like a core `Sampler` with those options, repeating `loopStart`..`loopEnd` for the note's whole length when the zone has them. The samples are saved in the `.dawproject` as WAV entries.
   * A zone whose `id` the track already has may leave `audio` out and keeps its sample, so a range or level changes without sending the audio again. An unknown or non-MIDI track, or an invalid
   * zone (the message names the zone and the field), throws and changes nothing. Writing what the track already has changes nothing, so it makes no version and no history entry. It replaces the whole sampler: a zone you leave out is removed, and a zone you give takes defaults for the fields you omit.
   * A pitched instrument is one zone over a key range; a drum kit is one zone per key (`rootNote` is then that key and the sample plays unshifted). Overlapping zones all sound: a key and velocity in two zones is two voices (a layered sound), and one in no zone is silent. Velocity layers switch at their boundary: there is no crossfade between them, no round robin and no release samples; the engine does not crossfade a loop seam either (bake a smooth loop into the sample).
   * A new version like any song edit, recorded for Undo only inside `project.edit(label, …)` or as an `applyEdits` operation (one Undo step there, taking an `author`); called alone it cannot be undone. It conflicts on Undo when a later change touched the track's sampler.
   * The `applyEdits` operation takes the same shape with `audio.channels` as plain arrays of numbers (suited to short sounds; set long ones through `project.setTrackSampler`). A running Workspace applies it as a light edit: notes already sounding on the old sampler end, and the next note plays the new one; Undo and Redo do the same.
   * The saved sampler plays in the Arrangement, in Session clips, for generated notes and in every offline render, through the track's volume, pan, sends and inserts; it plays like the built-in sampler, so a tuning table moves each key's pitch, a note's `detune` and `expression` bend and shape it, and every zone gets the same note, so a layered key bends together.
   * `project.overview()` and `read_project` list each track's zones (`id`, `name`, `lowNote`, `highNote`, `rootNote`, `release`, `volume`, `tune` when set, `sampleRate`, `channels`, `frames`, `seconds`) and never the samples. Operation `setTrackSampler`.
   */
  setTrackSampler(trackId: string, sampler: TrackSamplerInput | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project track sampler needs an existing track.");
    if (sampler !== null && track.kind !== "midi") throw new Error("Project track sampler needs a MIDI track.");
    const next = sampler === null ? null : normalizeTrackSampler(sampler, track.sampler);
    if (sameTrackSampler(track.sampler, next)) return;
    this.replace(track, { sampler: next });
  }

  /**
   * Give a MIDI track a patch as its instrument, or remove it (`null`). `patch` is a `Patch` of `@audiorective/rack` (a `midi-to-cv` module plays the track's notes, an `audio-out` module sends the sound to the track's inserts),
   * `parameters` the params it exposes as device parameters (`patchDeviceId(trackId)`; omitted for none) and `voices` how many voices its modules carry (1 to 16, default 8). Without an instrument plug-in and without a
   * `WorkspaceOptions.instruments` entry for the track, the track plays this patch. A lane on an exposed parameter that is no longer exposed goes in the same edit. An unknown or non-MIDI track or an invalid patch
   * throws and changes nothing; writing what the track already has changes nothing. Like any song edit it is part of the surrounding `project.edit`; to change the patch of a track that has one, use `editPatch`.
   * A `midi-to-cv` module takes the track's notes (clips, a generator, `workspace.playNote` and Session clips all play into it: note on and off, pitch bend, the mod wheel, two controllers, the sustain pedal and all-notes-off) and an `audio-out` module sends the sound into the track's inserts (its `voices` jack sums the voices).
   * The track plays its first instrument plug-in, else its `WorkspaceOptions.instruments` entry, else its patch, else its saved sampler. A note's detune and expression curves (pitch, velocity gain and timbre) move only the `midi-to-cv` voice that plays it, and the patch's own latency is not added to the track's.
   */
  setTrackPatch(trackId: string, patch: TrackPatchInput | null): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project track patch needs an existing track.");
    if (patch !== null && track.kind !== "midi") throw new Error("Project track patch needs a MIDI track.");
    const next = patch === null ? null : normalizeTrackPatch(patch);
    if (sameJson(track.patch, next)) return;
    const parameterAutomation = lanesAfterPatch(track, next);
    this.replace(track, { patch: next, ...(parameterAutomation === track.parameterAutomation ? {} : { parameterAutomation }) });
  }

  /**
   * Replace the patch of a rack insert (`target` is `{ trackId, slotId }`) or of a track's patch instrument (`{ trackId }`). `parameters` replaces the exposed parameter rows; without it the rows stay, minus those
   * whose module the new patch no longer has, and their values follow the patch. Like `setTrackEffects` it is part of the surrounding `project.edit` (one Undo step), and a call outside one writes the song without a step,
   * which is how a knob dragged on a module follows the pointer. This is what a hosted rack's `apply` calls (`workspace.patchRack(target)` wraps it in an Undo step for you). Throws for an unknown target, an invalid patch
   * or rows, and a lane that would be left outside its parameter's range; changes nothing then. A patch equal to the current one changes nothing.
   */
  editPatch(target: Readonly<{ trackId: string; slotId?: string }>, patch: Patch, parameters?: readonly DeviceParameterRecord[]): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === target?.trackId);
    if (!track) throw new Error("Project patch edit needs an existing track.");
    if (target.slotId === undefined) {
      const current = track.patch;
      if (!current) throw new Error(`Project track "${track.id}" has no patch instrument to edit; give it one with setTrackPatch.`);
      const next = Object.freeze({ ...replacePatch(current, patch, parameters, `Project track "${track.id}" patch`), voices: current.voices });
      if (sameJson(current, next)) return;
      const parameterAutomation = lanesAfterPatch(track, next);
      this.replace(track, { patch: next, ...(parameterAutomation === track.parameterAutomation ? {} : { parameterAutomation }) });
      return;
    }
    const slot = track.effects.find((item) => item.id === target.slotId);
    if (!slot || slot.type !== "rack") throw new Error(`Project track "${track.id}" has no rack effect "${target.slotId}" to edit.`);
    const next: EffectSlot = Object.freeze({ ...slot, ...replacePatch(slot, patch, parameters, `Project rack effect "${slot.id}" patch`) });
    this.writeTrackEffects(
      track.id,
      track.effects.map((item) => (item === slot ? next : item)),
      true,
    );
  }

  private modulationOf(trackId: string, what: string): ProjectTrack {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error(`${what} needs an existing track.`);
    return track;
  }

  /**
   * Adds a modulator to a track: a module of `type` (a module type the Workspace's catalog has: a synth `Lfo` or `Env`, or the Workspace's `song-clock`) with the `params` given (the type's defaults fill the rest when it is built).
   * Returns its ID, `id` or the first free `type` + number. A modulator makes no sound by itself: move an insert's parameter with `addTrackModulationRoute`. The Project does not hold the module catalog, so it cannot check the type
   * or the params; the Workspace reports a modulator it cannot build (`workspace.modulationProblems`), and `workspace.modulationRack(trackId).add(...)` checks against the catalog. Part of the surrounding `project.edit`
   * (one Undo step). Throws for an unknown track, an ID that is taken or not a module ID (no dot, no whitespace) and a param that is not a number, string or boolean.
   */
  addTrackModulator(trackId: string, modulator: Readonly<{ type: string; id?: string; params?: Readonly<Record<string, ParamValue>> }>): string {
    const track = this.modulationOf(trackId, "Project modulator");
    if (!modulator || typeof modulator.type !== "string" || !modulator.type) throw new RangeError("Project modulator needs a module type.");
    const { patch } = track.modulation;
    let id = modulator.id;
    if (id === undefined) {
      let n = 1;
      while (patch.modules.some((module) => module.id === `${modulator.type}${n}`)) n++;
      id = `${modulator.type}${n}`;
    } else if (!isModuleId(id)) throw new RangeError(`Project modulator ID "${id}" must be a non-empty string with no dot and no whitespace.`);
    if (patch.modules.some((module) => module.id === id)) throw new RangeError(`Project track "${trackId}" already has a modulator "${id}".`);
    const next = modulationWithPatch(
      track.modulation,
      { ...patch, modules: [...patch.modules, { id, type: modulator.type, ...(modulator.params ? { params: { ...modulator.params } } : {}) }] },
      `Project track "${trackId}" modulation`,
    );
    this.replace(track, { modulation: next });
    return id;
  }

  /** Removes a modulator, the cables that touch it and the routes that start at it. Part of the surrounding `project.edit`. Throws for an unknown track or modulator. */
  removeTrackModulator(trackId: string, modulatorId: string): void {
    const track = this.modulationOf(trackId, "Project modulator");
    const { patch } = track.modulation;
    if (!patch.modules.some((module) => module.id === modulatorId))
      throw new Error(
        `Project track "${trackId}" has no modulator "${modulatorId}"; it has ${patch.modules.map(({ id }) => `"${id}"`).join(", ") || "none"}.`,
      );
    const touches = (ref: string) => splitRef(ref)?.module === modulatorId;
    const { [modulatorId]: _gone, ...layout } = patch.layout ?? {};
    const next = modulationWithPatch(
      track.modulation,
      {
        ...patch,
        modules: patch.modules.filter((module) => module.id !== modulatorId),
        cables: patch.cables.filter((cable) => !touches(cable.from) && !touches(cable.to)),
        ...(patch.layout ? { layout } : {}),
      },
      `Project track "${trackId}" modulation`,
    );
    this.replace(track, { modulation: next });
  }

  /**
   * Sets one param of a modulator, such as an `Lfo`'s `rate`. The value is a number, string or boolean; whether it is inside the param's range is the module's to say (the Workspace skips a value
   * the type refuses, and the rack of `workspace.modulationRack` refuses it up front). Part of the surrounding `project.edit`. Throws for an unknown track or modulator.
   */
  setTrackModulatorParam(trackId: string, modulatorId: string, param: string, value: ParamValue): void {
    const track = this.modulationOf(trackId, "Project modulator");
    const { patch } = track.modulation;
    if (!patch.modules.some((module) => module.id === modulatorId))
      throw new Error(
        `Project track "${trackId}" has no modulator "${modulatorId}"; it has ${patch.modules.map(({ id }) => `"${id}"`).join(", ") || "none"}.`,
      );
    if (typeof param !== "string" || !param) throw new RangeError("Project modulator param needs a name.");
    const next = modulationWithPatch(
      track.modulation,
      {
        ...patch,
        modules: patch.modules.map((module) => (module.id === modulatorId ? { ...module, params: { ...module.params, [param]: value } } : module)),
      },
      `Project track "${trackId}" modulation`,
    );
    if (sameJson(next, track.modulation)) return;
    this.replace(track, { modulation: next });
  }

  /**
   * Routes a modulator's output to an effect parameter: `from` is `"modulatorId.jack"`, `to` is `"effectId.parameterId"` (the IDs `effectSlotParameters` lists; a rack insert's exposed parameter is
   * `"fx1.vcf1.cutoff"`), `depth` (-4 to 4, default 1) is how far a signal of +1 moves the parameter as a share of half its range. The parameter keeps its base (the song's value, an automation lane, a macro) and the route
   * adds to what is heard: see `workspace.effectModulation`. A pair can be routed once; `setTrackModulationDepth` changes a route. Part of the surrounding `project.edit` (one Undo step). Throws for an unknown track, modulator,
   * effect or parameter (a switch such as `enabled` and a reverb's `decay` cannot be moved), a depth outside the range and a route that exists.
   * A negative depth inverts the signal. Adding or removing a modulator, a cable or a route while playing fades like a rack's cable (8 ms), and an offline render builds the same modulators on its own transport, so a render and the live sound agree.
   * Routes follow their effects: removing an insert, or a rack insert's exposed parameter, removes its routes in the same edit. The song file keeps them under `modulation` in `audiorective/state.json` (state version 7); another DAW does not play them.
   */
  addTrackModulationRoute(trackId: string, route: Readonly<{ from: string; to: string; depth?: number }>): void {
    const track = this.modulationOf(trackId, "Project modulation route");
    const next = normalizeModulation(
      { patch: track.modulation.patch, routes: [...track.modulation.routes, { depth: 1, ...route }] },
      track.effects,
      `Project track "${trackId}" modulation`,
    );
    this.replace(track, { modulation: next });
  }

  /** Removes the route from `from` to `to`. Part of the surrounding `project.edit`. Throws for an unknown track or route. */
  removeTrackModulationRoute(trackId: string, from: string, to: string): void {
    const track = this.modulationOf(trackId, "Project modulation route");
    const routes = track.modulation.routes.filter((route) => route.from !== from || route.to !== to);
    if (routes.length === track.modulation.routes.length)
      throw new Error(
        `Project track "${trackId}" has no route ${from} -> ${to}; it has ${track.modulation.routes.map((route) => `${route.from} -> ${route.to}`).join(", ") || "none"}.`,
      );
    this.replace(track, { modulation: Object.freeze({ patch: track.modulation.patch, routes: Object.freeze(routes) }) });
  }

  /**
   * Sets the depth of an existing route (-4 to 4; see `addTrackModulationRoute`). Called outside `project.edit` it makes no Undo step and no new `cells.version`, so a knob dragged on the route follows the pointer;
   * inside one it is part of that edit. Throws for an unknown track or route and a depth outside the range.
   */
  setTrackModulationDepth(trackId: string, from: string, to: string, depth: number): void {
    const track = this.modulationOf(trackId, "Project modulation route");
    const route = track.modulation.routes.find((item) => item.from === from && item.to === to);
    if (!route)
      throw new Error(
        `Project track "${trackId}" has no route ${from} -> ${to}; it has ${track.modulation.routes.map((item) => `${item.from} -> ${item.to}`).join(", ") || "none"}.`,
      );
    if (typeof depth !== "number" || !Number.isFinite(depth) || Math.abs(depth) > MAX_ROUTE_DEPTH)
      throw new RangeError(`Project modulation depth must be a number from -${MAX_ROUTE_DEPTH} to ${MAX_ROUTE_DEPTH}; got ${depth}.`);
    if (route.depth === depth) return;
    this.replace(
      track,
      {
        modulation: Object.freeze({
          patch: track.modulation.patch,
          routes: Object.freeze(track.modulation.routes.map((item) => (item === route ? Object.freeze({ ...item, depth }) : item))),
        }),
      },
      {},
      this.valueWriteIsEdit,
    );
  }

  /**
   * Replaces the modulators' patch of a track (what `workspace.modulationRack(trackId)` hands over for each of its edits: a module added or removed, a cable, a param, a move). A route that starts at a modulator the
   * new patch no longer has goes with it. Like `editPatch` it is part of the surrounding `project.edit` (one Undo step), and a call outside one writes the song without a step. Throws for an unknown track or an invalid patch;
   * a patch equal to the current one changes nothing.
   */
  editModulation(trackId: string, patch: Patch): void {
    const track = this.modulationOf(trackId, "Project modulation edit");
    const next = modulationWithPatch(track.modulation, patch, `Project track "${trackId}" modulation`);
    if (sameJson(next, track.modulation)) return;
    this.replace(track, { modulation: next });
  }

  /**
   * Replaces a track's whole modulation (the modulators' patch and the routes), checked against its effects like `addTrackModulationRoute`. This is what a saved song restores. Part of the surrounding
   * `project.edit`. Throws for an unknown track and an invalid modulation.
   * A parameter's modulation range is what its routes can sweep. The heard value is the base plus the routes' sum, kept inside the parameter's range.
   */
  setTrackModulation(trackId: string, modulation: TrackModulation): void {
    const track = this.modulationOf(trackId, "Project modulation");
    const next = normalizeModulation(modulation, track.effects, `Project track "${trackId}" modulation`);
    if (sameJson(next, track.modulation)) return;
    this.replace(track, { modulation: next });
  }

  /** Remove a track with its clips, Session slot clips and devices; routes that pointed at a removed bus are cleared. Inside `project.edit` it joins that Undo step. */
  removeTrack(trackId: string): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project track does not exist.");
    for (const clip of track.clips) {
      this.ids.delete(clip.id);
      this.retire(clip);
    }
    const slotted = [...this.s.session.slots].filter(([key]) => splitSlotKey(key).trackId === trackId);
    for (const [, clip] of slotted) {
      this.ids.delete(clip.id);
      this.retire(clip);
    }
    for (const device of track.devices) {
      this.ids.delete(device.id);
      // Inside an edit the track may come back with Undo, and its devices are still imported ones then.
      if (!this.editing) importedBundles.get(this)?.delete(device.id);
    }
    this.ids.delete(track.id);
    const tracks = Object.freeze(
      this.s.tracks
        .filter((item) => item.id !== trackId)
        .map((item) => {
          const { outputBusId, sends } = item.routing;
          if (outputBusId !== trackId && !sends.some(({ busId }) => busId === trackId)) return item;
          const remaining = Object.freeze(sends.filter(({ busId }) => busId !== trackId));
          return Object.freeze({
            ...item,
            routing: Object.freeze({ outputBusId: outputBusId === trackId ? null : outputBusId, sends: remaining }),
            parameterAutomation: lanesAfterSends(item, remaining),
          });
        }),
    );
    const session = this.s.session;
    const slots = slotted.length ? new Map([...session.slots].filter(([key]) => splitSlotKey(key).trackId !== trackId)) : session.slots;
    this.commit({
      tracks,
      ...(slotted.length ? { session: Object.freeze({ scenes: session.scenes, slots }) } : {}),
      ...this.unnamedClips([...track.clips, ...slotted.map(([, clip]) => clip)].map(({ id }) => id)),
    });
  }

  /**
   * Add a device to the end of a track's device chain. `device.kind` says which kind: `"webclap"` is a WebCLAP plug-in, with `bundleUrl` where the bundle loads from,
   * `state` the plug-in's saved bytes (default empty) and `id` defaulting to `deviceN`. Returns the stored device.
   */
  addDevice(trackId: string, device: NewDevice): ProjectDevice {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project device needs an existing track.");
    const details = device;
    if (details?.kind !== "webclap") throw new Error('Project device needs a kind of "webclap".');
    if (!details.pluginId || !details.name || typeof details.bundleUrl !== "string" || (details.state && !(details.state instanceof Uint8Array)))
      throw new Error("Project WebCLAP device needs an ID, name, bundle URL and byte state.");
    if (details.role !== undefined && details.role !== "instrument" && details.role !== "effect")
      throw new Error('Project device role must be "instrument" or "effect".');
    for (const value of [details.pluginId, details.name, details.vendor ?? "", details.version ?? ""]) validateXmlText(value);
    const id = this.reserve(details.id, "device");
    importedBundles.get(this)?.delete(id);
    const stored: WebClapDevice = Object.freeze({
      kind: "webclap",
      id,
      pluginId: details.pluginId,
      name: details.name,
      vendor: details.vendor,
      version: details.version,
      bundleUrl: details.bundleUrl,
      ...(details.role ? { role: details.role } : {}),
      state: new Uint8Array(details.state ?? []),
      parameters: checkedParameters(details.parameters),
    });
    this.replace(track, { devices: Object.freeze([...track.devices, stored]) });
    return stored;
  }

  /**
   * Replace a device's saved plug-in state with `bytes` (the plug-in's own binary format). The state carries the plug-in's own parameter values, so the device's parameter
   * table is emptied: a running Workspace loads the bytes and fills the table again from what the plug-in then reports. Set one parameter with `setDeviceParameter` instead.
   */
  setDeviceState(deviceId: string, bytes: Uint8Array): void {
    assertProjectActive(this);
    if (!(bytes instanceof Uint8Array)) throw new TypeError("Project device state needs bytes.");
    const track = this.s.tracks.find((item) => item.devices.some((device) => device.id === deviceId));
    if (!track) throw new Error("Project device needs an existing track.");
    const current = track.devices.find((device) => device.id === deviceId)!;
    if (current.state.length === bytes.length && current.state.every((byte, index) => byte === bytes[index])) return;
    const devices = track.devices.map((device) =>
      device.id === deviceId ? Object.freeze({ ...device, state: new Uint8Array(bytes), parameters: Object.freeze([]) }) : device,
    );
    this.replace(track, { devices: Object.freeze(devices) });
  }

  /**
   * Fold a running plug-in's state, parameter table and role into the Project. It is not an edit: the version and undo history ignore it. Reached through `captureDeviceState`.
   * A `parameters` table replaces the stored one only when its parameters (IDs, names, ranges) differ or a value differs; every part is optional.
   * For a device that has left, the parameters in `laneDriven` keep the value each history step stored: the plug-in reports their lane's.
   */
  private captureDevice(deviceId: string, capture: DeviceCapture): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.devices.some((device) => device.id === deviceId));
    const state = capture.state && new Uint8Array(capture.state);
    const parameters = capture.parameters && checkedParameters(capture.parameters);
    const known = { ...(state ? { state } : {}), ...(parameters ? { parameters } : {}), ...(capture.role ? { role: capture.role } : {}) };
    if (!track) {
      const ownValues = (device: ProjectDevice) => {
        if (!parameters || !capture.laneDriven?.size) return {};
        const own = new Map(device.parameters.map(({ id, value }) => [id, value]));
        return {
          parameters: Object.freeze(
            parameters.map((row) => (capture.laneDriven!.has(row.id) && own.has(row.id) ? Object.freeze({ ...row, value: own.get(row.id)! }) : row)),
          ),
        };
      };
      // A device Undo or an edit just took away: its last state and parameters go into the history steps that bring it back.
      for (const entry of [...this.undoStack, ...this.redoStack])
        for (const side of [entry.before, entry.after])
          for (const [trackId, list] of side.devices)
            if (list.some((device) => device.id === deviceId))
              (side.devices as Map<string, readonly ProjectDevice[]>).set(
                trackId,
                Object.freeze(list.map((device) => (device.id === deviceId ? Object.freeze({ ...device, ...known, ...ownValues(device) }) : device))),
              );
      return;
    }
    if (!state) {
      const current = track.devices.find((device) => device.id === deviceId)!;
      if ((!parameters || sameParameterTables(current.parameters, parameters)) && (!capture.role || current.role === capture.role)) return;
    }
    const devices = track.devices.map((device) => (device.id === deviceId ? Object.freeze({ ...device, ...known }) : device));
    this.commit(
      { tracks: Object.freeze(this.s.tracks.map((item) => (item === track ? Object.freeze({ ...item, devices: Object.freeze(devices) }) : item))) },
      false,
    );
  }

  /**
   * Set one parameter of a device to `value`, in the parameter's own units and range (`workspace.deviceParameters(deviceId)` lists the IDs, ranges and values). `deviceId` is a
   * WebCLAP device's ID or, for a built-in effect, `effectDeviceId(trackId, slotId)`, or `generatorDeviceId(trackId)` for a parameter of the track's generator; an effect parameter writes the same Project data `setTrackEffects` does. The value is
   * song content: it is saved, joins the Undo step and version of the surrounding `project.edit` or `applyEdits` (called directly it makes no step and no new `cells.version`) and a running Workspace applies it without a rebuild. Setting the value it
   * already has changes nothing. On a choice row of a built-in effect (`enabled`, a filter's `mode`; the row has `choices`) `value` may be one of the labels in `choices` instead of its index, and any other string throws a `RangeError` that lists them. A stepped parameter (`step: 1`) snaps the value to the nearest whole step from `min` (a tie goes up), so `53.9` applies as `54`; the method returns the value applied. Throws for an unknown device or parameter, a value outside the range, a WebCLAP device whose
   * parameter table is still empty (no Workspace has loaded it yet) and a parameter that a macro drives (set the macro with `setTrackMacroValue`).
   * The running Workspace writes the value into the plug-in without a rebuild; while audio runs, the host moves a smooth parameter to the new value over 20 ms as value events 32 frames apart (Undo and Redo do the same), so a plug-in without parameter smoothing does not step its sound;
   * an enum or a stepped parameter with fewer than 128 values (a switch, a mode) jumps at once, and a stopped or offline context takes every value at once. An effect smooths through its own Params. Its Undo step records the parameter, not the whole effect list: Undo puts back only the parameters the step set (a value the plug-in moved by itself meanwhile stays),
   * and is a `conflict` only if that parameter changed since, not another parameter of the same track; a whole-chain `setTrackEffects` records the whole effect list.
   */
  setDeviceParameter(deviceId: string, parameterId: string, value: number | string): number {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.devices.some((device) => device.id === deviceId));
    if (track) {
      const device = track.devices.find((item) => item.id === deviceId)!;
      const record = device.parameters.find((item) => item.id === parameterId);
      if (!record) {
        throw new Error(
          device.parameters.length
            ? `Project device "${deviceId}" has no parameter "${parameterId}".`
            : `Project device "${deviceId}" has no parameter table yet; a Workspace lists it once the plug-in has loaded.`,
        );
      }
      const applied = snapParameterValue(record, value as number);
      if (record.value === applied) return applied;
      const parameters = device.parameters.map((item) => (item === record ? Object.freeze({ ...item, value: applied }) : item));
      this.replace(
        track,
        {
          devices: Object.freeze(
            track.devices.map((item) => (item === device ? Object.freeze({ ...item, parameters: Object.freeze(parameters) }) : item)),
          ),
        },
        {},
        this.valueWriteIsEdit,
      );
      return applied;
    }
    const generated = splitGeneratorDeviceId(deviceId);
    if (generated) {
      const holder = this.s.tracks.find((item) => item.id === generated.trackId);
      const generator = holder?.generator;
      if (!holder || !generator) throw new Error(`Project device "${deviceId}" does not exist; the track has no generator.`);
      const record = generator.parameters.find((item) => item.id === parameterId);
      if (!record)
        throw new Error(
          `Project generator "${generator.generator}" has no parameter "${parameterId}"; it has ${generator.parameters.map(({ id }) => `"${id}"`).join(", ")}.`,
        );
      const applied = snapParameterValue(record, value as number);
      if (record.value === applied) return applied;
      const parameters = generator.parameters.map((item) => (item === record ? Object.freeze({ ...item, value: applied }) : item));
      this.replace(holder, { generator: Object.freeze({ ...generator, parameters: Object.freeze(parameters) }) }, {}, this.valueWriteIsEdit);
      return applied;
    }
    const patched = splitPatchDeviceId(deviceId);
    if (patched) {
      const holder = this.s.tracks.find((item) => item.id === patched.trackId);
      const current = holder?.patch;
      if (!holder || !current) throw new Error(`Project device "${deviceId}" does not exist; the track has no patch instrument.`);
      const state = withPatchParameter(current, parameterId, value as number);
      const applied = state.parameters.find((item) => item.id === parameterId)!.value;
      if (current.parameters.find((item) => item.id === parameterId)!.value === applied) return applied;
      this.replace(holder, { patch: Object.freeze({ ...state, voices: current.voices }) }, {}, this.valueWriteIsEdit);
      return applied;
    }
    const at = splitEffectDeviceId(deviceId);
    const owner = at && this.s.tracks.find((item) => item.id === at.trackId);
    const slot = owner?.effects.find((item) => item.id === at!.slotId);
    if (!owner || !slot) {
      const hint = this.s.tracks.flatMap((item) => item.effects.filter(({ id }) => id === deviceId).map(({ id }) => effectDeviceId(item.id, id)));
      throw new Error(
        `Project device "${deviceId}" does not exist${hint.length ? `; a built-in effect is addressed as ${hint.map((id) => `"${id}"`).join(" or ")}` : ""}.`,
      );
    }
    const macro = owner.effectMacros.find(({ targets }) => targets.some((target) => target.slotId === slot.id && target.parameter === parameterId));
    if (macro) throw new Error(`Project effect parameter "${parameterId}" is driven by macro "${macro.id}"; set the macro with setTrackMacroValue.`);
    this.writeTrackEffects(
      owner.id,
      owner.effects.map((item) => (item === slot ? withEffectParameter(slot, parameterId, value) : item)),
      this.valueWriteIsEdit,
    );
    // Recorded after the write so a value that changed nothing leaves no key; Undo of this parameter compares and restores only it.
    const marks = this.editing?.effectParams;
    if (marks && owner.effects !== this.s.tracks.find((item) => item.id === owner.id)?.effects) {
      const keys = marks.get(owner.id) ?? new Set<TrackShellKey>();
      keys.add(effectKey(slot.id, parameterId));
      marks.set(owner.id, keys);
    }
    const row = effectSlotParameters(withEffectParameter(slot, parameterId, value)).find(({ id }) => id === parameterId)!;
    return row.value;
  }

  /** Remove a device from its track's chain; the devices after it move up one place. */
  removeDevice(deviceId: string): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.devices.some((device) => device.id === deviceId));
    if (!track) throw new Error("Project device needs an existing track.");
    this.ids.delete(deviceId);
    // Inside an edit the device may come back with Undo, and it is still an imported one then.
    if (!this.editing) importedBundles.get(this)?.delete(deviceId);
    this.replace(track, {
      devices: Object.freeze(track.devices.filter((device) => device.id !== deviceId)),
      parameterAutomation: withoutLanes(track.parameterAutomation, (lane) => lane.deviceId === deviceId),
    });
  }

  /** Put a device at position `index` of its track's chain (0 is first; the others shift). The same position is no change. Inside `project.edit` it is part of that Undo step. */
  moveDevice(deviceId: string, index: number): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.devices.some((device) => device.id === deviceId));
    if (!track) throw new Error("Project device needs an existing track.");
    if (!Number.isInteger(index) || index < 0 || index >= track.devices.length)
      throw new RangeError(`Project moveDevice needs a position from 0 to ${track.devices.length - 1}.`);
    const from = track.devices.findIndex((device) => device.id === deviceId);
    if (from === index) return;
    const devices = track.devices.filter((device) => device.id !== deviceId);
    devices.splice(index, 0, track.devices[from]);
    this.replace(track, { devices: Object.freeze(devices) });
  }

  /** Replace a track's volume automation. Each point has a `time` in project seconds (0 or more, unique), a linear-gain `value` (0 or more), a `shape` of "linear" (ramp to the next point) or "hold" (keep the value until the next point) and, on a "linear" point, an optional `curve` from -1 to 1 that bends the ramp (see `AutomationPoint`; 0 is straight and is not stored, a `curve` on a "hold" point is dropped); the last point's shape is stored as "hold". An empty list clears it. A running Workspace applies the curve on a separate gain stage, so mute, solo and the static track volume stay independent of it. */
  setVolumeAutomation(trackId: string, points: readonly AutomationPoint[]): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project automation needs an existing track.");
    const sorted = points.map((point) => normalizeAutomationPoint(point ?? ({} as AutomationPoint))).sort((a, b) => a.time - b.time);
    if (
      sorted.some(
        (point, i) =>
          !validTime(point.time) ||
          !Number.isFinite(point.value) ||
          point.value < 0 ||
          (point.shape !== "linear" && point.shape !== "hold") ||
          (i > 0 && sorted[i - 1].time === point.time),
      )
    )
      throw new RangeError("Project automation needs finite unique times and non-negative values.");
    const next = holdAtEnd(sorted);
    if (sameJson(track.volumeAutomation, next)) return;
    this.replace(track, { volumeAutomation: next });
  }

  /**
   * The track that holds the automation lane of one parameter and the values the lane takes (`min` to `max`; `max` is `Infinity` for a send level), or the error `setParameterAutomation` would throw for it.
   * Nothing changes. `workspace.suspendAutomation` uses it to check the parameter before recording.
   */
  parameterAutomationTarget(deviceId: string, parameterId: string): Readonly<{ trackId: string; min: number; max: number }> {
    assertProjectActive(this);
    const { track, min, max } = laneTargetOf(this.s.tracks, deviceId, parameterId);
    return Object.freeze({ trackId: track.id, min, max });
  }

  /**
   * Replace the automation lane of one parameter. `deviceId` names the device: `generatorDeviceId(trackId)` for a parameter of the track's generator (the lane is sampled at the start of each generator window), `effectDeviceId(trackId, slotId)` for a built-in or custom effect (`parameterId` as `workspace.deviceParameters` lists it,
   * including `wet`; not the switches `enabled` and a filter's `mode`, and not a parameter a macro drives), the ID of a WebCLAP device (a row of its parameter table), or `mixerDeviceId(trackId)` for the track's mixer
   * (`pan`, from -1 to 1, or `send:<busId>` for the level of a send of that track, 0 or more). A track's volume has its own curve: `setVolumeAutomation`. Points take
   * the rules of `setVolumeAutomation` (`time` in project seconds, 0 or more and unique; `shape` "linear" or "hold"; the last point is stored as "hold"), with a `value` from the parameter's `min` to `max`.
   * An empty list removes the lane, and a lane that does not exist yet is added after the others. While a lane exists a running Workspace plays it instead of the stored value. It is one Undo step
   * and a new version. Throws for an unknown device or parameter, a parameter a lane cannot drive and an invalid point.
   * A lane follows its target: removing a slot, a WebCLAP device or a send (`setTrackRouting`) removes its lanes in the same edit, `setTrackEffects` drops the lanes of a slot it gives another effect, and it refuses
   * a table whose new range excludes a lane's point; `setTrackEffectPreset` also drops the lanes of a parameter the new slot no longer has (an equalizer with fewer bands) and refuses a macro that would drive a parameter that has a lane.
   * The same lane again changes nothing, `setDeviceParameter` keeps the lane, and a lane on `volume` is refused with a pointer to `setVolumeAutomation`. A lane is recorded per parameter, so Undo of one lane conflicts only with a later change to that lane. `rippleDelete` and an inserting `copyRange` move lane points exactly like the volume curve.
   * The `applyEdits` and MCP operation `setParameterAutomation { deviceId, parameterId, points }` takes the volume points' shape (`atBeat` and/or `atSeconds`, `value`, `shape?`).
   * A point's `curve` outside -1 to 1 throws `RangeError`. The MCP `apply_edits` tool accepts `curve`, and `read_automation` returns it only for a bent segment. Ripple delete and `copyRange` carry a cut bend on, within 1% of the range; playback follows a bend through seek, loop and live edits. `curve` is saved in the project JSON, like `shape`.
   * A running Workspace starts, stops, seeks and loops an `AutomationCurve` for each lane with the transport; offline renders and `renderStems` build the same lanes. While a lane exists it wins over the stored value (the table value, `track.pan`, the send's `gain`), which is written again when the lane is removed.
   * A pan, a send level and an effect parameter are audio-rate: the lane is scheduled on the parameter's `AudioParam`, sample-accurate. A WebCLAP parameter is a value event, so the lane gives the plug-in timed values: one at each point, and along a linear segment one every 10 ms (`WEBCLAP_LANE_STEP_SECONDS`; a stepped parameter is rounded to its grid and repeats nothing).
   * Each value reaches the plug-in as a CLAP parameter event timed at the sample of its moment inside the render quantum, so a live page and an offline render program the same events. While a plug-in lane plays, the plug-in's reported value is not copied into `host.params` or the table; they keep the stored value, which the plug-in takes again when the lane goes.
   * A custom effect's lane needs the parameter to be a `SchedulableParam` (`param({ bind: audioParam })` or `schedulableParam`); on a plain `Param`, or a parameter the effect does not expose, the lane stays in the song, is not played, and `workspace.cells.warnings` gets one line such as `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no schedulable parameter "drive" (it is not bound to an AudioParam); its automation lane is not played.`
   * A lane on a slot that passes dry (no definition) or on a plug-in that is not loaded is kept and ignored. A `wet` lane plays whatever the slot's `enabled` says: it overrides the bypass until the lane is removed. `read_project` lists a lane under `parameterAutomation`, and `read_automation({ deviceId, parameterId, range? })` returns its rows in the shape `setParameterAutomation` takes.
   */
  setParameterAutomation(deviceId: string, parameterId: string, points: readonly AutomationPoint[]): void {
    assertProjectActive(this);
    const { track, min, max } = laneTargetOf(this.s.tracks, deviceId, parameterId);
    const sorted = Array.from(points, (point) => normalizeAutomationPoint(point ?? ({} as AutomationPoint))).sort((a, b) => a.time - b.time);
    if (
      sorted.some(
        (point, i) =>
          !point ||
          !validTime(point.time) ||
          !Number.isFinite(point.value) ||
          point.value < min ||
          point.value > max ||
          (point.shape !== "linear" && point.shape !== "hold") ||
          (i > 0 && sorted[i - 1].time === point.time),
      )
    )
      throw new RangeError(`Project parameter automation needs finite unique times and values ${rangeText(min, max)} for "${parameterId}".`);
    const existing = track.parameterAutomation.findIndex((lane) => lane.deviceId === deviceId && lane.parameterId === parameterId);
    const lanes = [...track.parameterAutomation];
    if (!sorted.length) {
      if (existing < 0) return;
      lanes.splice(existing, 1);
    } else {
      const lane: ParameterLane = Object.freeze({ deviceId, parameterId, points: holdAtEnd(sorted) });
      if (existing < 0) lanes.push(lane);
      else {
        if (sameJson(track.parameterAutomation[existing], lane)) return;
        lanes[existing] = lane;
      }
    }
    this.replace(track, { parameterAutomation: Object.freeze(lanes) });
  }

  /**
   * Replace one MIDI controller lane of a MIDI track: the lane `{ expression, channel, controller }` takes `points` (project beats, 0 or more; integer values in the
   * controller's range, 0 to 127 or 0 to 16383 for `pitchBend`; shape `"linear"` or `"hold"`). An empty `points` removes the lane; a lane that does not exist yet is
   * added after the others. See `ControllerLane` for the units and the step rule. It is an undoable edit like `setVolumeAutomation` and part of the Project version, and `applyEdits` has the same operation (`setControllerLane`, positions as `atBeat` or `atSeconds`).
   * Undo of a lane edit is recorded per lane: a later change to another lane of the track does not block it, a later change to the same lane does (`conflict`). `rippleDelete` and an inserting `copyRange` move lanes with the song and keep each ramp's values outside the range.
   * When a run begins (a start, a seek, a loop wrap, the arrangement switched back on, a loop edit), the Workspace chases the position: it sends each device only the controller, program and bank-select values that differ from what it last sent, and sends a bank select before its program change.
   * At one time, a track's messages play in this order: note-offs, program changes, controllers and pitch bend, then note-ons. A program change has no rest value and stays. An edit to a lane while playing refills the look-ahead from the new lane; a value already sent stays until the next message.
   * A lane replaces the clips' own events for the same `(expression, channel, controller)` in Arrangement playback, offline renders and `exportMidiFile`. Lanes play in Arrangement only: while a Session clip holds the track, the track's lanes and the Arrangement events do not reach the device. A linear segment sends a message about every 1/32 beat when the rounded value changes, and a hold segment sends nothing between its points. Stop and pause put every moved performance controller back at rest.
   * `exportMidiFile` writes the sampled messages into the track, merged with the clip events by beat, and the lane's messages come first at one beat. `importMidiFile` keeps controllers as clip events. A `.dawproject` file saves a lane as a `Points` beside the track's `Clips`, the form Bitwig Studio writes.
   * `read_project` lists each lane and `read_automation` returns one in the rows this operation takes; `controller` is shown only for `channelController` (the controller number) and `polyPressure` (the key) and left out for the other expressions, so the rows read can be sent back unchanged.
   */
  setControllerLane(trackId: string, lane: ControllerLane): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.id === trackId);
    if (!track) throw new Error("Project controller lane needs an existing track.");
    if (track.kind !== "midi") throw new Error("Project controller lane needs a MIDI track.");
    const next = normalizeControllerLane(lane, true);
    const key = controllerLaneKey(next);
    const at = track.controllerLanes.findIndex((item) => controllerLaneKey(item) === key);
    const lanes = [...track.controllerLanes];
    if (!next.points.length) {
      if (at < 0) return;
      lanes.splice(at, 1);
    } else if (at < 0) lanes.push(next);
    else {
      if (sameJson(track.controllerLanes[at], next)) return;
      lanes[at] = next;
    }
    this.replace(track, { controllerLanes: Object.freeze(lanes) });
  }

  /** Add an in-memory audio clip to an audio track at `time` in project seconds (0 or more). The clip copies the PCM. `audio.channels` are PCM at `audio.sampleRate`; `options` sets name, envelope, stretch and gain automation. */
  addAudioClip(trackId: string, audio: ProjectAudio, time: number, options: AudioClipOptions = {}): AudioClip {
    assertProjectActive(this);
    const track = this.track(trackId, "audio");
    const { clip, name } = this.buildAudioClip(audio, time, options);
    this.replace(track, { clips: this.sortClips([...track.clips, clip]) }, this.namedClip(clip.id, name));
    return clip;
  }

  /**
   * The warp a new clip is built with: the markers of `options.warp` moved so second `offset` of the recording plays at beat `time`, and the clip's
   * length in beats for a window of `seconds`. Undefined without a warp.
   */
  private placedWarp(
    options: AudioClipOptions,
    stretch: AudioClipStretch | undefined,
    time: number,
    offset: number,
    seconds: number,
  ): { warp: AudioClipWarp; duration: number } | undefined {
    if (!options.warp) return undefined;
    if (stretch) throw new Error("Project clip cannot have both a warp and a stretch: turn the stretch into a warp with setClipWarp.");
    const warp = placeClipWarp(normalizeClipWarp(options.warp), offset, time);
    return { warp, duration: warpSourceToBeat(warp, offset + seconds) - time };
  }

  /** An audio clip that is not placed anywhere yet; its ID is reserved. */
  private buildAudioClip(audio: ProjectAudio, time: number, options: AudioClipOptions): { clip: AudioClip; name: string | undefined } {
    if (!validTime(time) || !validPcm(audio)) throw new RangeError("Project audio clips need a time, sample rate and equal-length PCM channels.");
    const stretch = normalizeClipStretch(options.stretch, audio.sampleRate, audio.channels.length, audio.channels[0].length);
    const seconds = audio.channels[0].length / audio.sampleRate;
    const adopted = adoptedWindows.has(audio.channels[0]);
    // A window handed over as part of a recording starts where it does in that recording; a copy starts a new one at second 0.
    const offset = adopted ? recordingOf({ sampleRate: audio.sampleRate, channels: audio.channels }).offset / audio.sampleRate : 0;
    const placed = this.placedWarp(options, stretch, time, offset, seconds);
    const duration = placed?.duration ?? seconds;
    const envelope = normalizeClipEnvelope(options.envelope ?? unityClipEnvelope, seconds);
    const gainAutomation = normalizeClipGainAutomation(options.gainAutomation);
    const name = normalizeClipName(options.name);
    adoptedWindows.delete(audio.channels[0]);
    const channels = adopted ? Object.freeze([...audio.channels]) : Object.freeze(audio.channels.map((channel) => new Float32Array(channel)));
    if (!adopted) pcmRecordings.set(channels[0], { channels, offset: 0 });
    const clip: AudioClip = Object.freeze({
      kind: "audio",
      id: this.reserve(options.id, "clip"),
      time,
      ...recorded({ sampleRate: audio.sampleRate, channels }),
      duration,
      ...(placed ? { warp: placed.warp } : {}),
      ...(stretch ? { stretch } : {}),
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
    return { clip, name };
  }

  /** Add file-backed PCM without copying the full take into the project model, at `time` in project seconds (0 or more). */
  addAudioMediaClip(
    trackId: string,
    media: AudioMedia,
    time: number,
    options: AudioClipOptions & { startFrame?: number; frameCount?: number } = {},
  ): MediaAudioClip {
    assertProjectActive(this);
    const track = this.track(trackId, "audio");
    const { clip, name } = this.buildMediaClip(media, time, options);
    this.replace(track, { clips: this.sortClips([...track.clips, clip]) }, this.namedClip(clip.id, name));
    return clip;
  }

  private buildMediaClip(
    media: AudioMedia,
    time: number,
    options: AudioClipOptions & { startFrame?: number; frameCount?: number },
  ): { clip: MediaAudioClip; name: string | undefined } {
    if (!(media instanceof AudioMedia)) throw new TypeError("Project media clip needs an AudioMedia asset.");
    const startFrame = options.startFrame ?? 0;
    const frameCount = options.frameCount ?? media.frameCount - startFrame;
    if (
      !validTime(time) ||
      !Number.isInteger(startFrame) ||
      !Number.isInteger(frameCount) ||
      startFrame < 0 ||
      frameCount < 1 ||
      startFrame + frameCount > media.frameCount
    )
      throw new RangeError("Project media clip needs a valid frame window and time.");
    const seconds = frameCount / media.sampleRate;
    const stretch = normalizeClipStretch(options.stretch, media.sampleRate, media.channelCount, frameCount);
    const placed = this.placedWarp(options, stretch, time, startFrame / media.sampleRate, seconds);
    const duration = placed?.duration ?? seconds;
    const envelope = normalizeClipEnvelope(options.envelope ?? unityClipEnvelope, seconds);
    const gainAutomation = normalizeClipGainAutomation(options.gainAutomation);
    const name = normalizeClipName(options.name);
    const clip: MediaAudioClip = Object.freeze({
      kind: "audio",
      id: this.reserve(options.id, "clip"),
      time,
      sampleRate: media.sampleRate,
      media,
      startFrame,
      frameCount,
      sourceOffset: startFrame / media.sampleRate,
      sourceLength: media.frameCount / media.sampleRate,
      duration,
      ...(placed ? { warp: placed.warp } : {}),
      ...(stretch ? { stretch } : {}),
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
    return { clip, name };
  }

  /** `linkedTo` is a MIDI clip (on the timeline or in a Session slot) whose notes the new clip shares (as `duplicateClip(..., { linked: true })` does); `data.notes` and `data.events` are then ignored (the group shares both), and only `duration` and `sourceOffset` are the new clip's own. With `timeBase: "seconds"`, `exportMidiFile` converts a seconds clip's position through the tempo map. */
  addMidiClip(trackId: string, data: ProjectMidiData, time: number, options: { id?: string; name?: string; linkedTo?: string } = {}): MidiClip {
    assertProjectActive(this);
    const track = this.track(trackId, "midi");
    const { clip, name } = this.buildMidiClip(data, time, options);
    this.replace(track, { clips: this.sortClips([...track.clips, clip]) }, this.namedClip(clip.id, name));
    return clip;
  }

  /** A MIDI clip that is not placed anywhere yet; its ID is reserved. */
  private buildMidiClip(
    data: ProjectMidiData,
    time: number,
    options: { id?: string; name?: string; linkedTo?: string },
  ): { clip: MidiClip; name: string | undefined } {
    if (!validTime(time)) throw new RangeError("Project clip time must be finite and non-negative.");
    const name = normalizeClipName(options.name);
    let shared: MidiNotes | undefined;
    if (options.linkedTo !== undefined) {
      const source = this.findClip(options.linkedTo);
      if (!source) throw new Error("Project clip does not exist.");
      if (!(source instanceof MidiClip)) throw new Error("Project can link only MIDI clips; an audio clip cannot share content.");
      if (source.timeBase === "seconds") throw new Error(SECONDS_LINK);
      shared = source.midi;
    }
    const id = this.reserve(options.id, "clip");
    try {
      return { clip: new MidiClip(id, time, data, undefined, shared), name };
    } catch (error) {
      this.ids.delete(id);
      throw error;
    }
  }

  /** Adds a recorded take as a clip: its notes, duration and non-note messages are already beats from its start. `time` is the clip position in project beats, default the take's `startBeat` (0 when it has none). */
  addMidiTake(trackId: string, take: MidiTake, time: number = take.startBeat ?? 0): MidiClip {
    assertProjectActive(this);
    if (!validTime(time)) throw new RangeError("Project clip time must be finite and non-negative.");
    return this.addMidiClip(
      trackId,
      { notes: take.notes, duration: take.duration, events: take.events.map((event) => ({ time: event.beat, data: event.data })) },
      time,
    );
  }

  /** Move a timeline clip to a track of the same kind at `time`, in the clip's own unit (seconds for audio, beats for MIDI; 0 or more). A MIDI clip keeps the same `midi` for an open editor. */
  moveClip(clipId: string, trackId: string, time: number): void {
    assertProjectActive(this);
    if (!validTime(time)) throw new RangeError("Project clip time must be finite and non-negative.");
    const source = this.s.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const target = this.s.tracks.find((item) => item.id === trackId);
    const clip = source?.clips.find((item) => item.id === clipId);
    if (!source || !target || !clip || target.kind !== clip.kind) throw new Error("Project clip needs a matching track.");
    const moved = clip.kind === "midi" ? clip : movedAudio(clip, time);
    batch(() => {
      if (clip.kind === "midi") midiClipTimes.get(clip)!.value = time;
      this.commit({
        tracks: Object.freeze(
          this.s.tracks.map((track) => {
            if (track.id !== source.id && track.id !== target.id) return track;
            const clips = track.clips.filter((item) => item.id !== clipId);
            if (track.id === target.id) clips.push(moved);
            return Object.freeze({ ...track, clips: this.sortClips(clips) });
          }),
        ),
      });
    });
  }

  /**
   * A copy of a timeline clip at `time` (the clip's own unit: seconds for audio, beats for MIDI; 0 or more), on the same track or on `options.trackId`.
   * An audio copy is a window of the same recording (`sourceOffset` and `sourceLength` match), so `resizeClip` can pull its trimmed edges back out.
   * The copy gets a new ID and is independent; with `linked: true` it shares the source's MIDI notes instead, so `clip.midi.edit` or `setNotes` on any linked clip
   * changes all of them (one Undo step inside `project.edit`). Only MIDI clips link; `linkedClips` lists a clip's group and `makeClipUnique` leaves it.
   * A linked copy has its own ID, position, length, window (`sourceOffset`), name and loop. Playback and offline renders hear an edit on every placement without `needsSync`.
   * The group shares the whole timeline content, the notes and the clip's non-note MIDI events (as a DAWproject `reference` does). Undo or redo that would rewrite notes shared with a clip outside the step returns `conflict` and changes nothing when that clip was edited since.
   * Window edits (`resizeClip`, `setClipSourceRange`, `setClipLoop`, `moveClip`, `removeClip`) keep clips linked. `splitClip`, `rippleDelete`, `copyRange` and `duplicateScene` make independent copies of the notes.
   */
  duplicateClip(clipId: string, time: number, options: Readonly<{ trackId?: string; linked?: boolean }> = {}): ProjectClip {
    assertProjectActive(this);
    return untracked(() => this.duplicateClipUntracked(clipId, time, options.trackId, options.linked === true));
  }

  private duplicateClipUntracked(clipId: string, time: number, trackId: string | undefined, linked: boolean): ProjectClip {
    if (!validTime(time)) throw new RangeError("Project clip time must be finite and non-negative.");
    const source = this.s.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const clip = source?.clips.find((item) => item.id === clipId);
    if (!source || !clip) throw new Error("Project clip does not exist.");
    const target = trackId ?? source.id;
    const name = this.s.clipNames.get(clipId);
    if (clip.kind === "audio") {
      if (linked) throw new Error("Project can link only MIDI clips; an audio clip cannot share content.");
      const copied = clip.warp ? movedAudio(clip, time) : undefined;
      const options = {
        name,
        envelope: clip.envelope,
        stretch: sharedStretch(clip.stretch),
        gainAutomation: clip.gainAutomation,
        ...(copied?.warp ? { warp: copied.warp } : {}),
      };
      const copy = clip.media
        ? this.addAudioMediaClip(target, clip.media, time, { ...options, startFrame: clip.startFrame, frameCount: clip.frameCount })
        : this.addAudioClip(target, sharedPcm(clip), time, options);
      copyVarispeed(clip, copy);
      return clip.loop ? this.looped(copy, copied?.loop ?? clip.loop, clip.duration) : copy;
    }
    const copy = this.addMidiClip(
      target,
      {
        notes: untracked(() => clip.midi.notes.value),
        duration: clip.duration,
        events: clip.events,
        sourceOffset: clip.sourceOffset,
        timeBase: clip.timeBase,
      },
      time,
      {
        name,
        ...(linked ? { linkedTo: clipId } : {}),
      },
    );
    return clip.loop ? this.looped(copy, clip.loop, clip.duration) : copy;
  }

  /**
   * The other clips that share this clip's MIDI notes, timeline clips first in track and time order, then Session slot clips in scene and track order;
   * empty when it is not linked. Works for a timeline or slot clip ID. Tracked. `overview()` shows the same as `linkedTo: string[]` on a clip in `tracks` and in `session`, and `findClips()` on timeline clips; it is omitted when the clip is not linked.
   */
  linkedClips(clipId: string): readonly ProjectClip[] {
    const clips = [...this.tracks.flatMap((track) => track.clips), ...this.slotClipsInOrder()];
    const clip = clips.find((item) => item.id === clipId);
    if (!(clip instanceof MidiClip)) return Object.freeze([]);
    return Object.freeze(clips.filter((other): other is MidiClip => other instanceof MidiClip && other !== clip && other.midi === clip.midi));
  }

  /** Slot clips in scene order, then track order. Tracked. */
  private slotClipsInOrder(): readonly ProjectClip[] {
    const { scenes, slots } = this.store.value.session;
    return scenes.flatMap((scene) => this.store.value.tracks.flatMap((track) => slots.get(slotKey(scene.id, track.id)) ?? []));
  }

  /**
   * Give a linked clip its own copy of the notes it has now; the clips left in its group stay linked to each other. Returns the clip
   * (replaced by a new object with the same ID, like `setClipLoop`), unchanged if it is not linked. Inside `project.edit` it is part of that Undo step.
   */
  makeClipUnique(clipId: string): ProjectClip {
    assertProjectActive(this);
    const where = this.locate(clipId);
    const { clip } = where;
    if (!(clip instanceof MidiClip) || !untracked(() => this.linkedClips(clipId)).length) return clip;
    const next = new MidiClip(
      clip.id,
      clip.time,
      {
        notes: untracked(() => clip.midi.notes.value),
        duration: clip.duration,
        events: clip.events,
        sourceOffset: clip.sourceOffset,
        timeBase: clip.timeBase,
      },
      clip.loop,
    );
    this.replaceClip(where, next);
    this.retire(clip);
    return next;
  }

  /** `clip` replaced by a copy with `loop` and `duration`. The copy keeps the clip's ID, position and everything but the loop. */
  private looped(clip: ProjectClip, loop: BeatRange | SecondsRange | undefined, duration: number): ProjectClip {
    const where = this.locate(clip.id);
    let next: ProjectClip;
    if (clip.kind === "audio") {
      const { loop: _previous, ...audio } = clip;
      next = Object.freeze({ ...audio, duration, ...(loop ? { loop: Object.freeze({ ...(loop as SecondsRange) }) } : {}) });
    } else
      next = new MidiClip(
        clip.id,
        clip.time,
        { notes: [], duration, sourceOffset: clip.sourceOffset },
        loop && Object.freeze({ ...(loop as BeatRange) }),
        clip.midi,
      );
    this.replaceClip(where, next);
    this.retire(clip);
    return next;
  }

  /**
   * Remove an audio clip's loop. The clip plays its recording straight on from `sourceOffset`, so it is cut to the audio the recording holds from
   * there (`end <= sourceLength`) and its window is cut to the clip's length; a clip shorter than that keeps its length.
   */
  private unloopedAudio(clip: AudioClip): void {
    const where = this.locate(clip.id);
    const rate = clip.sampleRate;
    const recording = recordingOf(clip);
    if (clip.warp) {
      this.replaceClip(where, this.unloopedWarped(clip, recording.frames - recording.offset));
      return;
    }
    const frames = Math.min(Math.round(clip.duration * rate), recording.frames - recording.offset);
    const duration = frames / rate;
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      {
        gain: old.gain,
        fadeIn: Math.min(old.fadeIn, duration),
        fadeOut: frames === Math.round(clip.duration * rate) ? Math.min(old.fadeOut, duration) : 0,
      },
      duration,
    );
    const next: AudioClip = Object.freeze({
      kind: "audio" as const,
      id: clip.id,
      time: clip.time,
      ...sliceAudioSource(clip, 0, frames),
      duration,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(clip.gainAutomation ? { gainAutomation: clip.gainAutomation } : {}),
    });
    this.replaceClip(where, next);
  }

  /** A looped warped clip without its loop: it plays straight on from its window start, cut to the `frames` the recording holds from there. */
  private unloopedWarped(clip: AudioClip, available: number): AudioClip {
    const warp = clip.warp!;
    const rate = clip.sampleRate;
    const wanted = Math.max(1, Math.round((warpBeatToSource(warp, clip.time + clip.duration) - clip.sourceOffset) * rate));
    const frames = Math.min(wanted, available);
    const seconds = frames / rate;
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      { gain: old.gain, fadeIn: Math.min(old.fadeIn, seconds), fadeOut: frames === wanted ? Math.min(old.fadeOut, seconds) : 0 },
      seconds,
    );
    const { loop: _loop, envelope: _envelope, ...audio } = clip;
    return Object.freeze({
      ...audio,
      ...sliceAudioSource(clip, 0, frames),
      duration: frames === wanted ? clip.duration : warpSourceToBeat(warp, clip.sourceOffset + seconds) - clip.time,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
    }) as AudioClip;
  }

  /**
   * Repeat part of a clip's content until the clip ends, or stop repeating with `null`. A MIDI clip takes beats in its own note time from its
   * content start (`{ startBeat, endBeat }`, any positive end); an audio clip takes seconds of its recording (`{ startSeconds, endSeconds }`,
   * ending inside the recording), the frame `sourceOffset` is in. The clip plays from its start to the loop end, then repeats the loop; a
   * `resizeClip` right edge may then reach past the content (audio may pass the end of the recording). It replaces the clip, so inside `project.edit` Undo and Redo restore it, and `duplicateClip` keeps it. `clip.loop` is `undefined` without one. `0 <= start < end` holds for both kinds; `endSeconds` may not pass `sourceLength`.
   * A looped clip plays its content from its start (`sourceOffset`) up to the loop end, then repeats `[start, end)` until the clip ends; a clip whose `sourceOffset` is at or past the loop end enters the loop at its start. The left edge keeps its rules: a clip trimmed on the left starts where its playback was
   * (its `sourceOffset` moves to the content beat or recording second being played), and extending it to the left moves `sourceOffset` earlier. The loop is in content units, so no edge move changes it. `splitClip` keeps the loop on both pieces.
   * Audio repeats play as one `AudioBufferSourceNode` with `loop`, `loopStart` and `loopEnd`. A file-backed clip reads the frames from its entry point to the loop end once, and loops that buffer. Gain automation times are seconds of the recording: on each pass the curve is read at the position being played, and the value steps from the curve's last frame to its first. Offline renders use the same scheduler.
   * A MIDI loop repeats the notes that start inside it on every pass and cuts each note at the loop end. The clip's own notes are the only copy, so a note changed through `clip.midi` changes in every repetition. Notes after the loop end never play, and a note that began before the loop start is not retriggered on the repeats.
   * Edge fades set at the recording's start and end smooth every audio seam. A file-backed clip whose first pass starts far before its loop decodes everything from the entry point to the loop end into memory, so enter at or inside the loop when you can.
   * In the Session, fades are not applied (gain and gain automation are), file-backed audio has no Session clip, and a MIDI clip plays only its loop on each pass. The lead-in before a loop and an entry inside it are Arrangement-only. `renderSession` renders the same stretch as the Session plays.
   * A time-stretched clip cannot loop, and stretching a looped clip drops its loop. `setClipLoop(id, null)` on an audio clip plays the recording straight on from `sourceOffset`, so it cuts the clip to the audio the recording holds from there (`end <= sourceLength`) and drops a fade-out whose edge moved.
   */
  setClipLoop(clipId: string, loop: BeatRange | SecondsRange | null): void {
    assertProjectActive(this);
    const { clip } = this.locate(clipId);
    if (loop === null) {
      if (clip.kind === "audio" && clip.loop) this.unloopedAudio(clip);
      else if (clip.loop) this.looped(clip, undefined, clip.duration);
      return;
    }
    if (clip.kind === "audio" && clip.warp) {
      this.loopWarped(clip, loop);
      return;
    }
    const isMidi = clip.kind === "midi";
    if (clip.kind === "midi" && clip.timeBase === "seconds") throw new Error("Project seconds MIDI clips cannot loop: a clip loop is in beats.");
    const raw = (loop ?? {}) as Partial<BeatRange & SecondsRange>;
    const start = isMidi ? raw.startBeat : raw.startSeconds;
    const end = isMidi ? raw.endBeat : raw.endSeconds;
    if (typeof start !== "number" || typeof end !== "number")
      throw new RangeError("Project clip loop needs { startBeat, endBeat } for MIDI and { startSeconds, endSeconds } for audio.");
    if (!(start >= 0 && start < end && Number.isFinite(end)) || (clip.kind === "audio" && (end > clip.sourceLength + 1e-9 || clip.stretch)))
      throw new RangeError("Project clip loop needs 0 <= start < end inside the clip's content.");
    const current = clip.loop as Partial<BeatRange & SecondsRange> | undefined;
    if (current && (isMidi ? current.startBeat === start && current.endBeat === end : current.startSeconds === start && current.endSeconds === end))
      return;
    this.looped(clip, isMidi ? { startBeat: start, endBeat: end } : { startSeconds: start, endSeconds: end }, clip.duration);
  }

  /**
   * Put an audio clip on the beat grid, change its warp, or take it off with `null`; one Undo step. The clip stays on the timeline where it is, and its place changes
   * to beats: from now on `time` and `duration` (and the loop) are project beats and follow the tempo. Without `markers`, the clip's start and end become two
   * markers at the beats they have now, and a clip that was offline-stretched (`AudioClipStretch`) gets one marker per stretch anchor through the current tempo
   * map and plays its original recording instead of the render. With `markers` the clip keeps its start beat and the markers give the shape; the length in beats
   * follows from the audio they cover.
   * With `null` the clip keeps its position and length in seconds under the current tempo map, and moves out of the beat grid. Playback speed is kept by a
   * varispeed stand-in (a stretch whose render is a resample, with its pitch moving), so it needs in-memory audio and an unlooped clip; a looped warped clip
   * becomes a looped clip at the speed of the recording. A running Workspace then replaces the stand-in of a `"stretch"` warp with a
   * pitch-preserving render, as no Undo step and no new version; `workspace.flush()`, saves and exports wait for it. A `"repitch"` warp keeps its moved pitch.
   * Returns the new clip. A clip that already has this warp (or is already unwarped for `null`) is returned unchanged.
   */
  setClipWarp(clipId: string, warp: ClipWarpInit | null): AudioClip {
    assertProjectActive(this);
    const { clip } = this.clipAndTrack(clipId);
    if (clip.kind !== "audio") throw new TypeError("Project clip warp needs an audio clip.");
    const where = this.locate(clipId);
    const next = untracked(() => (warp === null ? this.unwarped(clip) : this.warped(clip, warp)));
    if (next === clip) return clip;
    this.replaceClip(where, next);
    return next;
  }

  private warped(clip: AudioClip, init: ClipWarpInit): AudioClip {
    if (!init || (init.mode !== "stretch" && init.mode !== "repitch")) throw normalizeWarpError();
    const tempo = this.s.tempoMap;
    const rate = clip.sampleRate;
    const stretch = clip.stretch;
    // The audio the clip plays from: the original of a stretched clip, else its own window.
    const source: AudioClipSource & AudioSourceSpan = stretch ? stretch.source : audioSource(clip);
    const offset = source.sourceOffset;
    const seconds = audioFrameCount(source) / rate;
    const startBeat = clip.warp ? clip.time : tempo.secondsToBeat(clip.time);
    const endBeat = clip.warp ? clip.time + clip.duration : tempo.secondsToBeat(clip.time + clip.duration);
    let markers: readonly WarpMarker[];
    if (init.markers) markers = init.markers;
    else if (clip.warp) markers = clip.warp.markers;
    else if (stretch) {
      const frames = audioFrameCount(source);
      markers = [
        { source: offset, beat: startBeat },
        ...(stretch.anchors ?? []).map((anchor) => ({
          source: offset + anchor.sourceFrame / rate,
          beat: tempo.secondsToBeat(clip.time + anchor.outputFrame / rate),
        })),
        { source: offset + frames / rate, beat: endBeat },
      ];
    } else
      markers = [
        { source: offset, beat: startBeat },
        { source: offset + seconds, beat: endBeat },
      ];
    const placed = placeClipWarp(normalizeClipWarp({ mode: init.mode, markers }), offset, startBeat);
    if (clip.warp && !init.markers && clip.warp.mode === init.mode) return clip;
    // A loop moves with the audio it repeats, so it is the same recording seconds on the new markers.
    let loop: BeatRange | undefined;
    if (clip.loop) {
      const range = clip.loop;
      loop = Object.freeze(
        clip.warp
          ? {
              startBeat: warpSourceToBeat(placed, warpBeatToSource(clip.warp, (range as BeatRange).startBeat)),
              endBeat: warpSourceToBeat(placed, warpBeatToSource(clip.warp, (range as BeatRange).endBeat)),
            }
          : {
              startBeat: warpSourceToBeat(placed, (range as SecondsRange).startSeconds),
              endBeat: warpSourceToBeat(placed, (range as SecondsRange).endSeconds),
            },
      );
    }
    // A looped clip keeps the length it has; any other clip is as long as the audio its markers cover.
    const duration = loop ? endBeat - startBeat : warpSourceToBeat(placed, offset + seconds) - startBeat;
    // Fades are seconds of the recording: a stretched clip's are seconds of its render, so they scale back to the original.
    const prior = clip.envelope ?? unityClipEnvelope;
    const scale = stretch ? seconds / clip.duration : 1;
    const envelope = normalizeClipEnvelope(
      { gain: prior.gain, fadeIn: prior.fadeIn * scale, fadeOut: prior.fadeOut * scale },
      loop ? FADE_ANY : seconds,
    );
    return Object.freeze({
      kind: "audio" as const,
      id: clip.id,
      time: startBeat,
      ...source,
      duration,
      warp: placed,
      ...(loop ? { loop } : {}),
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(clip.gainAutomation ? { gainAutomation: clip.gainAutomation } : {}),
    }) as AudioClip;
  }

  private unwarped(clip: AudioClip): AudioClip {
    const warp = clip.warp;
    if (!warp) return clip;
    const tempo = this.s.tempoMap;
    const rate = clip.sampleRate;
    const time = tempo.beatToSeconds(clip.time);
    const length = tempo.beatToSeconds(clip.time + clip.duration) - time;
    const { warp: _warp, loop: previous, envelope: _envelope, ...rest } = clip;
    const old = clip.envelope ?? unityClipEnvelope;
    if (previous) {
      // A loop repeats at the recording's own speed: the loop in seconds of the recording, the length from the tempo map.
      const range = previous as BeatRange;
      const loop = Object.freeze({ startSeconds: warpBeatToSource(warp, range.startBeat), endSeconds: warpBeatToSource(warp, range.endBeat) });
      const envelope = normalizeClipEnvelope(old, length);
      return Object.freeze({ ...rest, time, duration: length, loop, ...(envelope === unityClipEnvelope ? {} : { envelope }) }) as AudioClip;
    }
    const window = audioSource(clip);
    const frames = audioFrameCount(window);
    const start = clip.sourceOffset;
    const outputFrames = Math.max(1, Math.round(length * rate));
    // Knots where the warp changes speed against project time: a marker or a tempo step inside the clip.
    const beats = new Set<number>();
    for (const marker of warp.markers) if (marker.beat > clip.time && marker.beat < clip.time + clip.duration) beats.add(marker.beat);
    for (const change of tempo.changes) if (change.beat > clip.time && change.beat < clip.time + clip.duration) beats.add(change.beat);
    const knots = [{ sourceFrame: 0, outputFrame: 0 }];
    for (const beat of [...beats].sort((a, b) => a - b)) {
      const sourceFrame = Math.round((warpBeatToSource(warp, beat) - start) * rate);
      const outputFrame = Math.round((tempo.beatToSeconds(beat) - time) * rate);
      const last = knots[knots.length - 1];
      if (sourceFrame > last.sourceFrame && outputFrame > last.outputFrame && sourceFrame < frames && outputFrame < outputFrames)
        knots.push({ sourceFrame, outputFrame });
    }
    knots.push({ sourceFrame: frames, outputFrame: outputFrames });
    const uniform = knots.length === 2 && outputFrames === frames;
    const scale = length / (frames / rate);
    const envelope = normalizeClipEnvelope({ gain: old.gain, fadeIn: old.fadeIn * scale, fadeOut: old.fadeOut * scale }, length);
    if (uniform)
      return Object.freeze({ ...rest, time, duration: frames / rate, ...(envelope === unityClipEnvelope ? {} : { envelope }) }) as AudioClip;
    if (!clip.channels) throw new Error("Project clip warp can only be turned off for in-memory audio.");
    const render = varispeedAudio({ sampleRate: rate, channels: clip.channels }, knots, "fast");
    const next = Object.freeze({
      kind: "audio" as const,
      id: clip.id,
      time,
      ...recorded(Object.freeze({ sampleRate: rate, channels: Object.freeze(render.channels) })),
      duration: outputFrames / rate,
      stretch: Object.freeze({
        ratio: outputFrames / frames,
        source: window,
        ...(knots.length > 2 ? { anchors: Object.freeze(knots.slice(1, -1).map((knot) => Object.freeze({ ...knot }))) } : {}),
      }),
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(clip.gainAutomation ? { gainAutomation: clip.gainAutomation } : {}),
    }) as AudioClip;
    markVarispeed(next);
    if (warp.mode === "stretch") for (const channel of render.channels) pitchlessBuffers.add(channel.buffer);
    return next;
  }

  /** `setClipLoop` for a warped clip: the loop is a range of beats on the markers' axis, inside the audio the recording holds. */
  private loopWarped(clip: AudioClip, loop: BeatRange | SecondsRange): void {
    const { startBeat, endBeat } = (loop ?? {}) as Partial<BeatRange>;
    if (typeof startBeat !== "number" || typeof endBeat !== "number")
      throw new RangeError("Project warped clip loop needs { startBeat, endBeat }: a warped clip repeats a range of beats.");
    const warp = clip.warp!;
    if (
      !Number.isFinite(startBeat) ||
      !Number.isFinite(endBeat) ||
      !(startBeat < endBeat) ||
      warpBeatToSource(warp, startBeat) < -1e-9 ||
      warpBeatToSource(warp, endBeat) > clip.sourceLength + 1e-9
    )
      throw new RangeError("Project clip loop needs start < end inside the clip's content.");
    const current = clip.loop as BeatRange | undefined;
    if (current && current.startBeat === startBeat && current.endBeat === endBeat) return;
    this.looped(clip, { startBeat, endBeat }, clip.duration);
  }

  /** A clip on the timeline or in a Session slot, by ID; undefined when there is none. */
  private findClip(clipId: string): ProjectClip | undefined {
    for (const track of this.s.tracks) {
      const clip = track.clips.find((item) => item.id === clipId);
      if (clip) return clip;
    }
    for (const clip of this.s.session.slots.values()) if (clip.id === clipId) return clip;
    return undefined;
  }

  /** A clip on the timeline or in a Session slot, by ID. */
  private locate(clipId: string): ClipLocation {
    const track = this.s.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const clip = track?.clips.find((item) => item.id === clipId);
    if (track && clip) return { track, clip };
    for (const [key, slotClip] of this.s.session.slots) if (slotClip.id === clipId) return { clip: slotClip, key };
    throw new Error("Project clip does not exist.");
  }

  /** Swap `where`'s clip for `next` in place, on the timeline (kept in time order) or in its slot. */
  private replaceClip(where: ClipLocation, next: ProjectClip, order = true): void {
    if (where.track) {
      const { track, clip } = where;
      const swapped = track.clips.map((item) => (item === clip ? next : item));
      this.replace(track, { clips: order ? this.sortClips(swapped) : Object.freeze(swapped) });
      return;
    }
    const session = this.s.session;
    this.commit({ session: Object.freeze({ scenes: session.scenes, slots: new Map(session.slots).set(where.key, next) }) });
  }

  /** Timeline clips only. */
  private clipAndTrack(clipId: string): { track: ProjectTrack; clip: ProjectClip } {
    const track = this.s.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const clip = track?.clips.find((item) => item.id === clipId);
    if (!track || !clip) throw new Error("Project clip does not exist.");
    return { track, clip };
  }

  /**
   * The whole recording behind an audio clip, in the audio shape clips use: in-memory `channels` or file-backed `media` (`startFrame` 0, all
   * `frameCount` frames), plus its `duration` in seconds. The clip's own window is `sourceOffset` to `sourceOffset + duration` inside it.
   * It shares the clip's data, so nothing is copied. For a time-stretched clip the recording is the stretched audio the clip stores.
   * Works for timeline and Session slot clips; a MIDI clip or an unknown ID throws. Tracked, so an effect re-runs when the clip changes.
   */
  clipRecording(clipId: string): AudioClipSource & Readonly<{ duration: number }> {
    void this.store.value;
    const { clip } = this.locate(clipId);
    if (clip.kind !== "audio") throw new TypeError("Project clipRecording needs an audio clip.");
    const { source } = audioRecording(clip.media ? audioMediaSource(clip) : { sampleRate: clip.sampleRate, channels: clip.channels });
    return Object.freeze({ ...source, duration: audioFrameCount(source) / source.sampleRate });
  }

  /** A clip's display name. Names are not unique: several clips may share one. */
  clipName(clipId: string): string | undefined {
    return this.store.value.clipNames.get(clipId);
  }

  /** Set a clip's display name. Names are saved as the standard DAWproject clip name, and `findClips({ name })` and a `fromCopy` selector filter by them. It lives beside the clip, so renaming never touches playback or open editors. */
  setClipName(clipId: string, name: string): void {
    assertProjectActive(this);
    const normalized = normalizeClipName(name);
    if (normalized === undefined) throw new RangeError("Project clip name must not be empty.");
    this.locate(clipId);
    if (this.s.clipNames.get(clipId) === normalized) return;
    this.commit(this.namedClip(clipId, normalized));
  }

  private namedClip(clipId: string, name: string | undefined): Partial<Pick<ProjectState, "clipNames">> {
    if (name === undefined) return {};
    return { clipNames: new Map(this.s.clipNames).set(clipId, name) };
  }

  private unnamedClips(clipIds: readonly string[]): Partial<Pick<ProjectState, "clipNames">> {
    const names = this.s.clipNames;
    if (!clipIds.some((id) => names.has(id))) return {};
    const next = new Map(names);
    for (const id of clipIds) next.delete(id);
    return { clipNames: next };
  }

  /**
   * Replace the clip's playback gain and fades while borrowing the same source PCM; a running Workspace applies the edit. Use linear gain and clip-local seconds.
   * Read the result back from `clip.envelope`: `undefined` while the clip has unity gain and no fades (`clip.envelope ?? unityClipEnvelope` is always a full envelope). A MIDI clip has no envelope. `addAudioClip` takes the same envelope as `options.envelope`.
   * Trimming and splitting preserve fades on retained edges and start new edges with zero fade. PCM trims share their original backing allocation, and file-backed clips continue to read only scheduled windows.
   * Playback applies the envelope to in-memory clips and file-backed windows, including after a seek into a fade; Session PCM loops apply it on each pass.
   */
  setAudioClipEnvelope(clipId: string, settings: ClipEnvelope): AudioClip {
    assertProjectActive(this);
    const where = this.locate(clipId);
    const { clip } = where;
    if (clip.kind !== "audio") throw new Error("Project clip envelope needs an audio clip.");
    const envelope = normalizeClipEnvelope(settings, clip.warp ? (clip.loop ? FADE_ANY : audioFrameCount(clip) / clip.sampleRate) : clip.duration);
    const { envelope: previous, ...audio } = clip;
    const old = previous ?? unityClipEnvelope;
    if (envelope.gain === old.gain && envelope.fadeIn === old.fadeIn && envelope.fadeOut === old.fadeOut) return clip;
    const next = Object.freeze({ ...audio, ...(envelope === unityClipEnvelope ? {} : { envelope }) });
    this.replaceClip(where, next, false);
    return next;
  }

  /**
   * Set gain automation in original source seconds, before stretch. An empty curve clears it. The curve multiplies the clip's constant gain and fades, and track automation runs separately.
   * A gain-only edit updates playing Arrangement voices at their current source position; use `await workspace.flush()` when a following operation needs the applied change.
   * A point may carry `curve` (-1 to 1) to bend its linear segment, as for `AutomationPoint`. Moving, stretching or warping a clip preserves its points. Trimming or splitting updates `clip.gainAutomation.sourceStart` to the first retained source frame in seconds;
   * points outside the visible window still guide interpolation. PCM, file-backed playback, clip and range audition, and newly launched Session PCM apply the curve; an already launched Session clip uses the curve from its launch.
   */
  setAudioClipGainAutomation(clipId: string, points: readonly AutomationPoint[]): AudioClip {
    assertProjectActive(this);
    const where = this.locate(clipId);
    const { clip } = where;
    if (clip.kind !== "audio") throw new Error("Project clip gain automation needs an audio clip.");
    const { gainAutomation: previous, ...audio } = clip;
    const gainAutomation = normalizeClipGainAutomation({ sourceStart: previous?.sourceStart ?? 0, points });
    if (!previous && !gainAutomation) return clip;
    if (previous && gainAutomation && previous.points.length === gainAutomation.points.length) {
      const unchanged = gainAutomation.points.every((point, index) => {
        const old = previous.points[index];
        return old.time === point.time && old.value === point.value && old.shape === point.shape && old.curve === point.curve;
      });
      if (unchanged) return clip;
    }
    const next = Object.freeze({ ...audio, ...(gainAutomation ? { gainAutomation } : {}) });
    this.replaceClip(where, next, false);
    return next;
  }

  /** Apply a prepared render only to the exact clip revision the processor borrowed. */
  applyAudioClipStretch(expected: AudioClip, ratio: number, rendered?: ProjectAudio, warp: readonly ClipStretchAnchor[] = []): AudioClip {
    assertProjectActive(this);
    if (expected.warp) throw new Error("Project clip is warped: turn the warp off with setClipWarp before stretching it.");
    const { where, next } = this.stretchedClip(expected, ratio, rendered, warp);
    if (next === expected) return expected;
    this.replaceClip(where, next);
    return next;
  }

  /**
   * Swap the varispeed audio of a clip (one a file stretched, or one whose warp was turned off) for the render the Workspace made, in place. Not an
   * Undo step and not a new version: the clip is the same clip with better audio, so the history steps that hold it take the render too.
   */
  private adoptRenderedStretch(expected: AudioClip, rendered: ProjectAudio): void {
    assertProjectActive(this);
    const stretch = expected.stretch;
    if (!stretch) throw new Error("Project clip has no stretch to render.");
    const { where, next } = this.stretchedClip(expected, stretch.ratio, rendered, stretch.anchors ?? []);
    for (const entry of [...this.undoStack, ...this.redoStack])
      for (const side of [entry.before, entry.after]) {
        const placement = side.clips.get(expected.id);
        if (placement?.clip === expected) (side.clips as Map<string, EditPlacement>).set(expected.id, { ...placement, clip: next });
      }
    if (where.track) {
      const { track, clip } = where;
      this.commit(
        {
          tracks: Object.freeze(
            this.s.tracks.map((item) =>
              item === track ? Object.freeze({ ...item, clips: Object.freeze(track.clips.map((c) => (c === clip ? next : c))) }) : item,
            ),
          ),
        },
        false,
      );
      return;
    }
    const session = this.s.session;
    this.commit({ session: Object.freeze({ scenes: session.scenes, slots: new Map(session.slots).set(where.key, next) }) }, false);
  }

  private stretchedClip(
    expected: AudioClip,
    ratio: number,
    rendered: ProjectAudio | undefined,
    warp: readonly ClipStretchAnchor[],
  ): { where: ClipLocation; next: AudioClip } {
    const where = this.locate(expected.id);
    if (where.clip !== expected) throw new Error("Audio clip changed while rendering stretch.");
    const original = expected.stretch?.source ?? audioSource(expected);
    const outputFrames = Math.round(audioFrameCount(original) * ratio);
    const anchors = normalizeClipAnchors(warp, audioFrameCount(original), outputFrames);
    const usesRender = ratio !== 1 || anchors.length > 0;
    if (
      !Number.isFinite(ratio) ||
      ratio <= 0 ||
      (usesRender &&
        (!rendered ||
          !validPcm(rendered) ||
          rendered.sampleRate !== original.sampleRate ||
          rendered.channels.length !== audioChannelCount(original) ||
          rendered.channels[0].length < 1 ||
          rendered.channels[0].length !== outputFrames))
    )
      throw new RangeError("Project clip stretch needs a positive ratio and matching rendered audio.");
    if (!usesRender && !expected.stretch) return { where, next: expected };
    const playback: AudioClipSource & AudioSourceSpan = !usesRender
      ? original
      : recorded(
          Object.freeze({
            sampleRate: rendered!.sampleRate,
            channels: Object.freeze(rendered!.channels.map((channel) => channel.slice())),
          }),
        );
    const duration = audioFrameCount(playback) / playback.sampleRate;
    const prior = expected.envelope ?? unityClipEnvelope;
    const scale = duration / expected.duration;
    const envelope = normalizeClipEnvelope({ gain: prior.gain, fadeIn: prior.fadeIn * scale, fadeOut: prior.fadeOut * scale }, duration);
    const next: AudioClip = Object.freeze({
      kind: "audio",
      id: expected.id,
      time: expected.time,
      ...playback,
      duration,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(usesRender ? { stretch: Object.freeze({ ratio, source: original, ...(anchors.length ? { anchors } : {}) }) } : {}),
      ...(expected.gainAutomation ? { gainAutomation: expected.gainAutomation } : {}),
    });
    return { where, next };
  }

  /**
   * The looped audio clip's piece `[start, end)` of local seconds; `end` may pass the clip's end. The piece starts where the loop's playback
   * is at `start`, so a trimmed clip plays what it played before, and keeps the loop.
   */
  private loopedAudioSegment(clip: AudioClip, loop: SecondsRange, start: number, end: number, id: string): AudioClip {
    const rate = clip.sampleRate;
    const first = Math.round(start * rate);
    const last = Math.round(end * rate);
    if (first >= last) throw new RangeError("Project audio trim needs at least one sample.");
    const duration = (last - first) / rate;
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      {
        gain: old.gain,
        fadeIn: first === 0 ? Math.min(old.fadeIn, duration) : 0,
        fadeOut: last === Math.round(clip.duration * rate) ? Math.min(old.fadeOut, duration) : 0,
      },
      duration,
    );
    const recording = recordingOf(clip);
    const plan = audioLoopFrames({ loop, sampleRate: rate, sourceOffset: clip.sourceOffset });
    const own = Math.round(clip.sourceOffset * rate);
    const from = first === 0 ? own : audioLoopSourceFrame(plan, first);
    if (from < 0) throw outsideRecording();
    // The window runs to the end of the recording, so the loop can play any part of it.
    const playback = sliceAudioSource(clip, from - own, recording.frames - recording.offset);
    let gainAutomation = clip.gainAutomation;
    if (gainAutomation && from !== own) {
      // Points are in recording seconds, so the window's new start moves `sourceStart` by the recording distance.
      const sourceStart = gainAutomation.sourceStart + (from - own) / rate;
      gainAutomation =
        sourceStart >= 0
          ? Object.freeze({ sourceStart, points: gainAutomation.points })
          : Object.freeze({
              sourceStart: 0,
              points: Object.freeze(gainAutomation.points.map((point) => Object.freeze({ ...point, time: point.time - sourceStart }))),
            });
    }
    return Object.freeze({
      kind: "audio" as const,
      id,
      time: clip.time + first / rate,
      ...playback,
      duration,
      loop,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
  }

  /**
   * The part `[from, to)` of a warped audio clip, in project beats, as a clip of its own. The window is cut where the markers put the two beats,
   * rounded to a sample, so the piece starts and ends on the beats its samples play at (within a sample). With `pieces`, the piece keeps the
   * markers inside it and one at each edge (a split); otherwise it keeps them all (a resize, which can still reveal the audio around it).
   */
  private warpedSegment(clip: AudioClip, from: number, to: number, id: string, pieces: boolean): AudioClip {
    const warp = clip.warp!;
    const rate = clip.sampleRate;
    const own = Math.round(clip.sourceOffset * rate);
    const end = clip.time + clip.duration;
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    if (clip.loop) return this.loopedWarpedSegment(clip, from, to, id);
    const windowFrames = audioFrameCount(clip);
    const first = near(from, clip.time) ? own : Math.round(warpBeatToSource(warp, from) * rate);
    const last = near(to, end) ? own + windowFrames : Math.round(warpBeatToSource(warp, to) * rate);
    if (first >= last) throw new RangeError("Project audio trim needs at least one sample.");
    const time = first === own ? clip.time : warpSourceToBeat(warp, first / rate);
    const stop = last === own + windowFrames ? end : warpSourceToBeat(warp, last / rate);
    const playback = sliceAudioSource(clip, first - own, last - own);
    const seconds = (last - first) / rate;
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      {
        gain: old.gain,
        fadeIn: first === own ? Math.min(old.fadeIn, seconds) : 0,
        fadeOut: last === own + windowFrames ? Math.min(old.fadeOut, seconds) : 0,
      },
      seconds,
    );
    const inside = warp.markers.filter((marker) => marker.beat > time + 1e-9 && marker.beat < stop - 1e-9);
    const kept: AudioClipWarp = pieces
      ? Object.freeze({
          mode: warp.mode,
          markers: Object.freeze([
            Object.freeze({ source: first / rate, beat: time }),
            ...inside,
            Object.freeze({ source: last / rate, beat: stop }),
          ] as WarpMarker[]),
        })
      : warp;
    return Object.freeze({
      kind: "audio" as const,
      id,
      time,
      ...playback,
      duration: stop - time,
      warp: kept,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(clip.gainAutomation ? { gainAutomation: shiftedGainAutomation(clip.gainAutomation, (first - own) / rate) } : {}),
    });
  }

  /**
   * The part `[from, to)` project beats of a looped warped clip. It starts where the loop's playback is at `from`, so a trimmed clip plays what it
   * played before; the markers and the loop move together so the new window start plays at the clip's new start, and the window runs to the end of
   * the recording so the loop can play any part of it.
   */
  private loopedWarpedSegment(clip: AudioClip, from: number, to: number, id: string): AudioClip {
    const warp = clip.warp!;
    const loop = clip.loop as BeatRange;
    const rate = clip.sampleRate;
    const own = Math.round(clip.sourceOffset * rate);
    if (!(from < to)) throw new RangeError("Project audio trim needs at least one sample.");
    const unmoved = Math.abs(from - clip.time) < 1e-9;
    const first = unmoved ? own : Math.round(warpBeatToSource(warp, warpContentBeat(from, loop, clip.time)) * rate);
    const recording = recordingOf(clip);
    if (recording.offset + (first - own) < 0) throw outsideRecording();
    const playback = sliceAudioSource(clip, first - own, recording.frames - recording.offset);
    // The window now starts at `first`, which plays at project beat `from`: relabel the content beats by the difference.
    const delta = unmoved ? 0 : from - warpSourceToBeat(warp, first / rate);
    const old = clip.envelope ?? unityClipEnvelope;
    const keepsEnd = Math.abs(to - (clip.time + clip.duration)) < 1e-9;
    const envelope = normalizeClipEnvelope({ gain: old.gain, fadeIn: unmoved ? old.fadeIn : 0, fadeOut: keepsEnd ? old.fadeOut : 0 }, FADE_ANY);
    return Object.freeze({
      kind: "audio" as const,
      id,
      time: from,
      ...playback,
      duration: to - from,
      warp: shiftClipWarp(warp, delta),
      loop: Object.freeze({ startBeat: loop.startBeat + delta, endBeat: loop.endBeat + delta }),
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(clip.gainAutomation ? { gainAutomation: shiftedGainAutomation(clip.gainAutomation, (first - own) / rate) } : {}),
    });
  }

  /** Extract a local interval without changing the source clip. */
  private segment(clip: AudioClip, start: number, end: number, id: string): AudioClip {
    return untracked(() => this.segmentUntracked(clip, start, end, id));
  }

  private segmentUntracked(clip: AudioClip, start: number, end: number, id: string): AudioClip {
    if (clip.warp) return this.warpedSegment(clip, clip.time + start, clip.time + end, id, true);
    if (clip.loop) return this.loopedAudioSegment(clip, clip.loop as SecondsRange, start, end, id);
    const first = Math.round(start * clip.sampleRate);
    const last = Math.round(end * clip.sampleRate);
    if (first >= last) throw new RangeError("Project audio trim needs at least one sample.");
    const duration = (last - first) / clip.sampleRate;
    const endFrame = Math.round(clip.duration * clip.sampleRate);
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      {
        gain: old.gain,
        fadeIn: first === 0 ? Math.min(old.fadeIn, duration) : 0,
        fadeOut: last === endFrame ? Math.min(old.fadeOut, duration) : 0,
      },
      duration,
    );
    const playback = sliceAudioSource(clip, first, last, !!clip.stretch);
    let stretch: AudioClipStretch | undefined;
    let sourceFirst = first;
    if (clip.stretch) {
      const source = clip.stretch.source;
      const frames = audioFrameCount(source);
      const map = audioClipTimeMap(clip);
      const sr = clip.sampleRate;
      const sourceFrom = Math.min(frames - 1, Math.round(map.outputToSource(first / sr) * sr));
      const sourceTo = Math.min(frames, Math.max(sourceFrom + 1, Math.round(map.outputToSource(last / sr) * sr)));
      sourceFirst = sourceFrom;
      const anchors = clip.stretch.anchors
        ?.filter((point) => point.sourceFrame > sourceFrom && point.sourceFrame < sourceTo && point.outputFrame > first && point.outputFrame < last)
        .map((point) => Object.freeze({ sourceFrame: point.sourceFrame - sourceFrom, outputFrame: point.outputFrame - first }));
      const ratio = clip.stretch.anchors?.length ? (last - first) / (sourceTo - sourceFrom) : clip.stretch.ratio;
      stretch = Object.freeze({
        ratio,
        // A window of the original recording, so a save still names the original file.
        source: sliceAudioSource(source, sourceFrom, sourceTo),
        ...(anchors?.length ? { anchors: Object.freeze(anchors) } : {}),
      });
    }
    let gainAutomation: AudioClipGainAutomation | undefined;
    if (clip.gainAutomation) {
      const sourceStart = clip.gainAutomation.sourceStart + sourceFirst / clip.sampleRate;
      // A window that reaches before the automation's origin keeps a non-negative start by moving the points instead.
      gainAutomation =
        sourceStart >= 0
          ? Object.freeze({ sourceStart, points: clip.gainAutomation.points })
          : Object.freeze({
              sourceStart: 0,
              points: Object.freeze(clip.gainAutomation.points.map((point) => Object.freeze({ ...point, time: point.time - sourceStart }))),
            });
    }
    return Object.freeze({
      kind: "audio" as const,
      id,
      time: clip.time + first / clip.sampleRate,
      ...playback,
      duration,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(stretch ? { stretch } : {}),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
  }

  /**
   * Move a clip's edges, keeping its ID and name; it is one `project.edit` step. Edges are absolute timeline positions in the clip's unit (seconds for audio, beats for MIDI), like `moveClip`;
   * an omitted edge stays. Audio stays aligned in time: moving the left edge earlier reveals earlier audio from the recording, and moving it later trims. Both audio edges must stay inside the recording
   * (`start >= clip.time - clip.sourceOffset`, `end <= clip.time - clip.sourceOffset + clip.sourceLength`), otherwise it throws and changes nothing.
   * A MIDI clip stays aligned the same way and nothing is deleted: a start edge moves `time` and `sourceOffset` together, the end edge moves `duration`, and moving an edge back out shows the same notes again.
   * A MIDI edge may reach into empty content, and its `time` stays at or after 0. A moved edge has no fade; an unmoved edge keeps its fade.
   * A MIDI clip keeps its `midi` object, so an open editor stays valid but must re-read the clip's `time`, `duration` and `sourceOffset`. Stored note positions are not rewritten when the tempo changes.
   */
  resizeClip(clipId: string, edges: { start?: number; end?: number }): ProjectClip {
    assertProjectActive(this);
    const where = this.locate(clipId);
    const { clip } = where;
    let resized = untracked(() => this.resizeUntracked(clip, edges ?? {}));
    // A slot clip has no place on the timeline: trimming its start keeps it at 0.
    if (!where.track) resized = atZero(resized);
    this.replaceClip(where, resized);
    this.retire(clip);
    return resized;
  }

  /**
   * Point a clip at part of its content while it stays where it is on the timeline: `clip.time` is kept.
   * An audio clip takes recording seconds inside the recording (`0 <= start < end <= clip.sourceLength`); the duration becomes `end - start` and a fade survives only at an
   * edge whose recording position did not move, as with `resizeClip`. A MIDI clip takes content beats (`start` may be negative or past the last note: the window can show empty
   * content) and keeps its notes: the window is `sourceOffset = start`, `duration = end - start`.
   * On a looped clip the range is the new loop and the point the clip starts from (a slip): `loop = { start, end }`, `sourceOffset = start`, and `time`, `duration`, fades and
   * the clip's place stay, so it keeps filling the same stretch of the timeline and now repeats that part (a MIDI `start` must be `>= 0`, as for `setClipLoop`).
   * On a time-stretched audio clip the range is in seconds of the clip's stored (stretched) audio, as `clipRecording` shows it, so it can only narrow the clip; the stretch ratio and warp anchors are kept. Fades and gain automation stay with the clip (the automation's `sourceStart` moves with the new start). A time-stretched clip may shrink, but extending it throws: set its ratio to 1 first. A MIDI clip keeps its `midi` object, so an open editor stays valid but must re-read `time`, `duration` and `sourceOffset`.
   * Wrap it in `project.edit` for one Undo step, like the other clip operations.
   */
  setClipSourceRange(clipId: string, range: { start: number; end: number }): ProjectClip {
    assertProjectActive(this);
    const where = this.locate(clipId);
    const { clip } = where;
    const { start, end } = range ?? ({} as { start: number; end: number });
    if (clip.kind === "midi") {
      if (!Number.isFinite(start) || !Number.isFinite(end) || !(start < end))
        throw new RangeError("Project MIDI source range needs finite start < end beats.");
      let resized: MidiClip;
      if (clip.loop) {
        if (start < 0) throw new RangeError("Project clip loop needs 0 <= start < end inside the clip's content.");
        resized = new MidiClip(
          clip.id,
          clip.time,
          { notes: [], duration: clip.duration, sourceOffset: start },
          Object.freeze({ startBeat: start, endBeat: end }),
          clip.midi,
        );
      } else resized = midiWindow(clip, clip.id, { sourceOffset: start, duration: end - start });
      this.replaceClip(where, resized);
      this.retire(clip);
      return resized;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw outsideRecording();
    const rate = clip.sampleRate;
    if (clip.warp) {
      const slipped = untracked(() => this.slippedWarped(clip, start, end));
      this.replaceClip(where, slipped);
      return slipped;
    }
    if (clip.loop) {
      const resized = untracked(() => this.slippedLoop(clip, start, end));
      this.replaceClip(where, resized);
      return resized;
    }
    const first = Math.round((start - clip.sourceOffset) * rate);
    const last = Math.round((end - clip.sourceOffset) * rate);
    if (first >= last) throw outsideRecording();
    const resized = untracked(() => {
      const moved = this.segment(clip, first / rate, last / rate, clip.id);
      return Object.freeze({ ...moved, time: clip.time }) as AudioClip;
    });
    this.replaceClip(where, resized);
    this.retire(clip);
    return resized;
  }

  /**
   * A warped clip that plays recording seconds `[start, end)` from the same beat it started at. The markers slide along the recording so `start`
   * plays at `clip.time`; the clip's length in beats is what `end - start` seconds take under the markers. A looped clip loops that range instead
   * and keeps its length.
   */
  private slippedWarped(clip: AudioClip, start: number, end: number): AudioClip {
    const rate = clip.sampleRate;
    const own = Math.round(clip.sourceOffset * rate);
    const first = Math.round(start * rate);
    const last = Math.round(end * rate);
    if (first >= last) throw outsideRecording();
    const recording = recordingOf(clip);
    const warp = shiftClipWarp(clip.warp!, 0, (first - own) / rate);
    const gainAutomation = clip.gainAutomation && shiftedGainAutomation(clip.gainAutomation, (first - own) / rate);
    if (clip.loop) {
      if (first < 0 || last > recording.frames) throw outsideRecording();
      const playback = sliceAudioSource(clip, first - own, recording.frames - recording.offset);
      return Object.freeze({
        kind: "audio" as const,
        id: clip.id,
        time: clip.time,
        ...playback,
        duration: clip.duration,
        warp,
        loop: Object.freeze({ startBeat: clip.time, endBeat: warpSourceToBeat(warp, last / rate) }),
        ...(clip.envelope ? { envelope: clip.envelope } : {}),
        ...(gainAutomation ? { gainAutomation } : {}),
      });
    }
    const playback = sliceAudioSource(clip, first - own, last - own);
    const seconds = (last - first) / rate;
    const old = clip.envelope ?? unityClipEnvelope;
    const envelope = normalizeClipEnvelope(
      {
        gain: old.gain,
        fadeIn: first === own ? Math.min(old.fadeIn, seconds) : 0,
        fadeOut: last === own + audioFrameCount(clip) ? Math.min(old.fadeOut, seconds) : 0,
      },
      seconds,
    );
    return Object.freeze({
      kind: "audio" as const,
      id: clip.id,
      time: clip.time,
      ...playback,
      duration: warpSourceToBeat(warp, last / rate) - clip.time,
      warp,
      ...(envelope === unityClipEnvelope ? {} : { envelope }),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
  }

  /** A looped audio clip that loops recording seconds `[start, end)` and starts from `start`, in the same place with the same length. */
  private slippedLoop(clip: AudioClip, start: number, end: number): AudioClip {
    const rate = clip.sampleRate;
    const first = Math.round(start * rate);
    const last = Math.round(end * rate);
    const recording = recordingOf(clip);
    if (first < 0 || first >= last || last > recording.frames) throw outsideRecording();
    const own = Math.round(clip.sourceOffset * rate);
    // The window runs to the end of the recording, so the loop can play any part of it.
    const playback = sliceAudioSource(clip, first - own, recording.frames - recording.offset);
    let gainAutomation = clip.gainAutomation;
    if (gainAutomation && first !== own) {
      // Points are in recording seconds, so the window's new start moves `sourceStart` by the recording distance.
      const sourceStart = gainAutomation.sourceStart + (first - own) / rate;
      gainAutomation =
        sourceStart >= 0
          ? Object.freeze({ sourceStart, points: gainAutomation.points })
          : Object.freeze({
              sourceStart: 0,
              points: Object.freeze(gainAutomation.points.map((point) => Object.freeze({ ...point, time: point.time - sourceStart }))),
            });
    }
    return Object.freeze({
      kind: "audio" as const,
      id: clip.id,
      time: clip.time,
      ...playback,
      duration: clip.duration,
      loop: Object.freeze({ startSeconds: start, endSeconds: end }),
      ...(clip.envelope ? { envelope: clip.envelope } : {}),
      ...(gainAutomation ? { gainAutomation } : {}),
    });
  }

  private resizeUntracked(clip: ProjectClip, edges: { start?: number; end?: number }): ProjectClip {
    const { start, end } = edges;
    if ((start !== undefined && !Number.isFinite(start)) || (end !== undefined && !Number.isFinite(end))) throw outsideRecording();
    if (clip.kind === "audio" && clip.warp) {
      const moved = this.warpedSegment(clip, start ?? clip.time, end ?? clip.time + clip.duration, clip.id, false);
      if (moved.time < -1e-9) throw new RangeError("Project clips cannot start before 0.");
      return moved.time < 0 ? movedAudio(moved, 0) : moved;
    }
    if (clip.kind === "audio") {
      const rate = clip.sampleRate;
      const frames = Math.round(clip.duration * rate);
      let first = start === undefined ? 0 : Math.round((start - clip.time) * rate);
      const last = end === undefined ? frames : Math.round((end - clip.time) * rate);
      if (first >= last) throw outsideRecording();
      if (clip.stretch) {
        if (first < 0 || last > frames) throw new RangeError("Project cannot extend a time-stretched clip; set its ratio to 1 first.");
      } else if (!clip.loop) {
        const recording = recordingOf(clip);
        if (recording.offset + first < 0 || recording.offset + last > recording.frames) throw outsideRecording();
      }
      // An edge dragged to 0 on a clip off the sample grid rounds onto it, never before the timeline's start.
      const timelineFirst = -Math.floor(clip.time * rate + 1e-6);
      let snapToZero = false;
      if (first < timelineFirst) {
        if (start !== undefined && start >= -1e-9) [first, snapToZero] = [timelineFirst, true];
        else throw new RangeError("Project clips cannot start before 0.");
      }
      const resized = this.segment(clip, first / rate, last / rate, clip.id);
      // Less than a sample from 0: place it at 0, so an edge dragged to the start lands there.
      return snapToZero && resized.time < 1 / rate ? Object.freeze({ ...(resized as AudioClip), time: 0 }) : resized;
    }
    const from = start === undefined ? 0 : start - clip.time;
    const to = end === undefined ? clip.duration : end - clip.time;
    if (clip.time + from < 0 || from >= to) throw new RangeError("Project MIDI clip edges need 0 <= start < end.");
    // Only the window moves: the content stays, aligned in time, so a cut-away note comes back when the edge moves out again and a linked clip stays linked.
    return midiWindow(clip, clip.id, {
      time: clip.time + from,
      sourceOffset: from === 0 ? clip.sourceOffset : midiContentAt(clip.sourceOffset, clip.loop, from),
      duration: to - from,
    });
  }

  /** Split a timeline clip at `offset`, measured from the clip's start in its own unit (seconds for audio, beats for MIDI): `0 < offset < duration`. The left piece keeps the original ID; the right piece gets a new one and the clip's name. Audio boundaries round to samples. A MIDI clip becomes two independent clips that each keep all the content: the left keeps `sourceOffset` and gets `duration = offset`, the right starts `offset` later with `sourceOffset += offset`. A looped clip keeps its loop on both pieces and the right piece continues where the loop was. Stored note positions are not rewritten when the tempo changes. */
  splitClip(clipId: string, offset: number): readonly [ProjectClip, ProjectClip] {
    assertProjectActive(this);
    const { track, clip } = this.clipAndTrack(clipId);
    const duration = untracked(() => clip.duration);
    if (!Number.isFinite(offset) || offset <= 0 || offset >= duration) throw new RangeError("Project split needs a time inside the clip.");
    const rightId = this.reserve(undefined, "clip");
    let left: ProjectClip | undefined;
    let right: ProjectClip | undefined;
    try {
      if (clip.kind === "midi") {
        left = midiPiece(clip, clip.id, 0, offset);
        right = midiPiece(clip, rightId, offset, duration);
      } else {
        left = this.segment(clip, 0, offset, clip.id);
        right = this.segment(clip, offset, duration, rightId);
      }
    } catch (error) {
      if (left instanceof MidiClip) left.dispose();
      if (right instanceof MidiClip) right.dispose();
      this.ids.delete(rightId);
      throw error;
    }
    this.replace(
      track,
      { clips: this.sortClips([...track.clips.filter((item) => item.id !== clipId), left, right]) },
      this.namedClip(rightId, this.s.clipNames.get(clipId)),
    );
    this.retire(clip);
    return [left, right];
  }

  /**
   * Remove a half-open range from the whole song. Clips after it move earlier by its length (audio by seconds, MIDI by beats), clips across it
   * are trimmed or split, and markers, tempo changes and track volume automation follow. `crossfade` (`true` for 5 ms, `false` or omitted for none, or seconds) overlaps the audio pieces that
   * meet at the range's start, centred on the join. It is atomic: inside `project.edit` it joins that Undo step, on its own it is one Undo step
   * labelled "Ripple delete" that a failure rolls back entirely; inside an open `project.edit` a failure rolls the whole edit back if the error leaves the callback. Through `applyEdits` it is one labelled step.
   * `range` is a half-open `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`; a range in one unit converts to the other through the tempo map as it was before the edit. An invalid range or crossfade throws and changes nothing (`applyEdits` rejects with `invalid-operation`).
   * A piece is a window too, so it keeps the content its source had behind the window. A clip across the start keeps the part before it, a clip across the end keeps the part after it, a clip across both becomes two clips, and a clip inside it is removed, all through `splitClip`, `resizeClip` and `removeClip`, so IDs, names, untouched fades and the whole recording behind each audio clip stay.
   * Markers inside the range are removed and later ones move earlier. Tempo changes inside it are dropped, later ones move earlier by the beats, and the tempo in effect at the range's end applies from its start, so the music after the cut keeps its tempo and lands at exactly `oldSeconds - length`.
   * Track volume automation drops the points inside the range, moves later ones earlier and adds a point at the range's start with the curve's value at its old end. Clip gain automation is source-relative and stays.
   * A crossfade sets `fadeOut` and `fadeIn` to the overlap: the left piece's end extends by half and the right piece's start moves earlier by half into the real recording; a side with less hidden audio shrinks the overlap to twice what the smaller side can give. MIDI is not crossfaded.
   * Each piece made by a split has independent notes, even for a linked clip.
   */
  rippleDelete(range: TimeRange, options?: { crossfade?: boolean | number }): void {
    assertProjectActive(this);
    // Many steps: an edit rolls all of them back if one fails, whether or not the caller opened one.
    this.edit("Ripple delete", () => untracked(() => rippleDeleteRange(this, range, options)));
  }

  /** Remove a timeline clip by ID (a Session slot clip is removed with `session.clearSlot`). Its name goes with it. */
  removeClip(clipId: string): void {
    assertProjectActive(this);
    const track = this.s.tracks.find((item) => item.clips.some((clip) => clip.id === clipId));
    const clip = track?.clips.find((item) => item.id === clipId);
    if (!track || !clip) throw new Error("Project clip does not exist.");
    this.replace(track, { clips: Object.freeze(track.clips.filter((item) => item.id !== clipId)) }, this.unnamedClips([clipId]));
    this.ids.delete(clipId);
    this.retire(clip);
  }

  dispose(): void {
    if (!markProjectDisposed(this)) return;
    for (const track of this.s.tracks) for (const clip of track.clips) if (clip instanceof MidiClip) clip.dispose();
    for (const clip of this.s.session.slots.values()) if (clip instanceof MidiClip) clip.dispose();
    const history = [...this.undoStack, ...this.redoStack];
    this.undoStack = [];
    this.redoStack = [];
    for (const entry of history)
      for (const side of [entry.before, entry.after]) for (const { clip } of side.clips.values()) if (clip instanceof MidiClip) clip.dispose();
  }
}

/**
 * Runtime-only: store live plug-in state without counting it as an edit. Not exported from `@audiorective/daw`; an app without a Workspace
 * uses `project.setDeviceState`.
 */
/** A copy for rendering that shares the audio instead of copying it: renders read audio and never write it. */
export function renderSnapshot(project: Project): Project {
  return borrowSnapshotHook(project);
}

/** Codec access to the extension records: read them, or replace them without an Undo step when a file is opened. */
export function extensionRecords(project: Project, records?: ReadonlyMap<string, ExtensionRecord>): ReadonlyMap<string, ExtensionRecord> {
  return extensionRecordsHook(project, records);
}

/** `ProjectSession`'s access to its Project. */
export function sessionBridge(project: Project): SessionBridge {
  return sessionBridgeHook(project);
}

/** Codec access to the Session: restore the scenes of a file, then move each read clip into its slot. */
export function restoreScenes(project: Project, scenes: readonly Readonly<{ id?: string; name?: string }>[]): void {
  restoreScenesHook(project, scenes);
}
export function adoptSlotClip(project: Project, clipId: string, sceneId: string): void {
  adoptSlotHook(project, clipId, sceneId);
}

/** Runtime access: swap the varispeed audio of a clip a file stretched for its pitch-preserving render, without an Undo step or a new version. */
export function adoptRenderedStretch(project: Project, expected: AudioClip, rendered: ProjectAudio): void {
  adoptRenderHook(project, expected, rendered);
}

export function captureDeviceState(
  project: Project,
  deviceId: string,
  bytes: Uint8Array,
  parameters?: readonly DeviceParameterRecord[],
  laneDriven?: ReadonlySet<string>,
): void {
  captureDeviceHook(project, deviceId, { state: bytes, ...(parameters ? { parameters } : {}), ...(laneDriven ? { laneDriven } : {}) });
}

/** Runtime-only: store a running plug-in's parameter table (metadata and the values it reports now) without counting it as an edit. */
export function captureDeviceParameters(project: Project, deviceId: string, parameters: readonly DeviceParameterRecord[]): void {
  captureDeviceHook(project, deviceId, { parameters });
}

/** Runtime-only: store what a loaded plug-in says it is, without counting it as an edit. */
export function captureDeviceRole(project: Project, deviceId: string, role: DeviceRole): void {
  captureDeviceHook(project, deviceId, { role });
}

/**
 * The WebCLAP device that plays a MIDI track's notes: its first one whose `role` is not `"effect"`. `undefined` when there is none, so the track plays its `WorkspaceOptions.instruments` entry, its patch or its
 * saved sampler through its effects, and on a track of another kind.
 */
export function instrumentDevice(track: Readonly<{ kind: ProjectTrack["kind"]; devices: readonly ProjectDevice[] }>): ProjectDevice | undefined {
  return track.kind === "midi" ? track.devices.find((device) => device.role !== "effect") : undefined;
}
