import { importedBundles } from "./project-persistence";
import { chainFadeSeconds, chainLead, holdSeconds, playbackLead, smoothGain } from "./internal/playback-gain";
import { WidthPath } from "./width-path";
import { probeWidth } from "./internal/width-probe";
import { Clock, Timeline, createSongClock } from "@audiorective/clock";
import type { LoopRange, TickSource, TickWindow } from "@audiorective/clock";
import {
  Sampler,
  batch,
  cell,
  effect,
  readonlyCell,
  untracked,
  type Catalog,
  type CatalogEntry,
  type Cell,
  type ModuleType,
  type Readable,
  type ReadonlyCell,
  type SamplerOptions,
} from "@audiorective/core";
import { SamplerSink, midiVelocityByte } from "./midi-sink";
import { StoredSampler } from "./stored-sampler";
import { LiveNotes, type LiveNote, type LiveNoteInput } from "./live-notes";
import { tuneNote, type Tuning } from "./tuning";
import { noPitchFilters, pitchAudible, withPitch, type PitchFilters } from "./pitch-filter";
import type { MidiNote } from "@audiorective/midi";
import { AutomationBinding, AutomationCurve, audioParamTarget, type AutomationPoint, type AutomationTarget } from "@audiorective/core/automation";
import { windowPoints } from "@audiorective/core/internal";
import { WebClapHost } from "@audiorective/host/webclap";
import { ClipLauncher, type Clip as SessionClip, type ClipSpec } from "@audiorective/launcher";
import type { StretchFactory, WaveStretchAnchor, WaveStretchProcessor } from "@audiorective/player";
import { effectInsertWarning } from "./internal/effect-warning";
import { makeWarning, type WarnFn, type WorkspaceWarning, type WorkspaceWarningCode } from "./workspace-warning";
import { automatedKey, effectsNeedPrepare, TrackEffects, type CustomSlotHost, type ModulationHost } from "./track-effects";
import type { EffectDefinition } from "./effect-preset";
import { GeneratorPlayback, type GeneratorHost } from "./generator-playback";
import type { GeneratedNote, GeneratorDefinition } from "./generator";
import { AudioTrackSession } from "./audio-track-session";
import { Audition, type AuditionPosition, type RangeAuditionState } from "./audition";
import { ClipStretch, PitchRenders, renderOpenedStretches, stretchProcessorOf, type PreparedClipStretch } from "./clip-stretch";
import { createWorkspaceLoop, LoopFold, type WorkspaceLoop } from "./arrangement-loop";
import { ClipScheduler, warpStartLead } from "./clip-scheduler";
import { Mixer, ownLatency, type MixerStrip, type SidechainProblem } from "./mixer";
import { LevelMeters, type WorkspaceLevels } from "./level-meters";
import { audioChannelCount, captureDeviceParameters, captureDeviceRole, captureDeviceState, MidiClip, Project, type DeviceRole } from "./model";
import { DeviceParameterLink } from "./device-parameter-link";
import {
  generatorParameters,
  patchParameters,
  mixerDeviceId,
  effectSlotParameters,
  splitGeneratorDeviceId,
  splitMixerDeviceId,
  splitEffectDeviceId,
  tableParameters,
  type DeviceParameter,
  type DeviceParameterRecord,
} from "./device-parameters";
import { audioParamLane, laneId, webClapLane, type LaneTarget } from "./lane-targets";
import { describeModulationEdit, describeRackEdit, patchCatalog, PatchInstrument, type PatchHost } from "./rack-runtime";
import type { EffectModulationReading } from "./modulation-runtime";
import { splitPatchDeviceId, patchDeviceId } from "./rack-patch";
import type { Patch, Rack } from "@audiorective/rack";
import type { TempoMap } from "./tempo-map";
import type { AudioClipGainAutomation, MediaAudioClip, PcmAudioClip, ProjectClip, ProjectTrack, WebClapDevice } from "./model";
import type { BeatRange, ProjectVersion, SecondsRange } from "./project-edits";
import { audioLoopFrames } from "./clip-loop";
import type { AudioClipWarp } from "./clip-warp";
import { sessionWarp } from "./internal/session-warp";
import { sessionFor } from "./session";
import { sessionNotes } from "./session-notes";
import { sessionWindow } from "./session-state";
import { songParser } from "./song-parser";

export { scheduleClipEnvelope } from "./schedule-clip-envelope";
export type { PreparedClipStretch } from "./clip-stretch";

export type { AuditionPosition, RangeAuditionState } from "./audition";
export type { WorkspaceLevels } from "./level-meters";
import { collectGainAutomationEdits, deviceKeys, updateEffects } from "./track-reconcile";
import { assertTakeAudioTime, placeTake, type TakeAnchor } from "./take-placement";
import type { LaneRuntime, TrackRuntime } from "./track-runtime";

const noPoints: readonly AutomationPoint[] = Object.freeze([]);
/** A stretch node degrades when it is changed twice within about 100 ms, so tempo edits of a playing song (a dragged slider) are applied at most this often, the latest map winning. */
const tempoCoalesceSeconds = 0.11;
/** A tempo edit of a playing song takes effect this long after it is made, so the stretch nodes have their change before the audio clock reaches it. */
const tempoLeadSeconds = 0.12;

export type PlaybackEditStatus = "applied" | "needs-sync" | "failed" | "superseded";

/** A `Sampler` setup for one MIDI track: what it plays (`sound`), its root note, release and polyphony. */
export type TrackInstrument = Omit<SamplerOptions, "signal">;

/** What building a track reads: the live Workspace's, or the staged song of `open`. */
type TrackStage = Readonly<{
  project: Project;
  options: WorkspaceOptions;
  warn: WarnFn;
  loaded: Map<string, Set<string>>;
}>;

/** What `workspace.open` accepts: the file's bytes, or a Blob or File. */
export type WorkspaceSource = Uint8Array | Blob;

/**
 * The options `workspace.open` takes. Those given replace the workspace's own for this song and later syncs; those left out stay.
 * `ownsProject` applies to a `Project` passed in: true hands it to the Workspace, which disposes it when a later `open` replaces it, or on `dispose()`; the default leaves it with the caller.
 * A song read from a file is always the Workspace's own.
 */
export type WorkspaceOpenOptions = Pick<
  WorkspaceOptions,
  "workletUrl" | "resolveBundle" | "instruments" | "stretch" | "effects" | "modules" | "generators" | "warnings" | "ownsProject"
>;

export type WorkspaceOptions = {
  /** Audio node receiving the master output; default the AudioContext destination. */
  destination?: AudioNode;
  /** WebCLAP worklet module URL; omitted to use the host bundled worklet URL. */
  workletUrl?: string;
  /** Resolve bundle hints from opened files: bundle URLs from project files are hints, and an app approves a URL by returning it, or returns undefined to decline. It applies to both workspace open functions and to `Workspace.create` with a project read by the codec. */
  resolveBundle?: (device: WebClapDevice) => string | Promise<string | undefined> | undefined;
  /**
   * Sound for MIDI tracks without an instrument plug-in, keyed by track id: each entry takes core `Sampler` options (`sound`, `rootNote`, `release`, `polyphony`, `volume`) and becomes a `Sampler` playing that track's notes into its mixer channel, so volume, pan, mute, solo, sends and inserts apply, in Arrangement,
   * Session and offline renders. `sound` may be a buffer or a `SoundFactory` for page-made sounds. Not saved in the file: pass it again when opening. A track with an instrument plug-in ignores its entry; effect plug-ins work on its sound.
   * A function `(track) => TrackInstrument | undefined` picks by the track's `id`, `name` or `kind` instead, so a reopened file needs no id lookup; it runs for every MIDI track without an instrument plug-in,
   * including tracks added later.
   * A sampler plays notes (velocity from the note-on) and the sustain pedal (CC64, one pedal for every channel); all-notes-off (CC120, CC123) releases at once. It ignores pitch bend, mod wheel and
   * every other controller, channel and polyphonic pressure, and program change: a track's controller lanes and clip events of those kinds only reach a WebCLAP device.
   * A note starts a voice at its time with its velocity (the sampler plays the level of the MIDI byte, `round(velocity * 127) / 127`, from the Arrangement, a Session clip or `renderSession`, so a live Session and its render match) and is released at its end over `release`, so a one-shot sound longer than its note is cut there unless `release` is long enough.
   * A `SoundFactory` returns the voice unstarted; the sampler starts and stops it. The sustain pedal is CC64, down from value 64, one pedal for every channel: a note-off that falls while the pedal is down releases at the next pedal-up. The audio fallback export rebuilds the sampler on its own context through `workspace.deviceOptions`.
   * To put the sounds in the song file instead, use a saved sampler (`project.setTrackSampler`).
   */
  instruments?: Readonly<Record<string, TrackInstrument>> | ((track: Pick<ProjectTrack, "id" | "name" | "kind">) => TrackInstrument | undefined);
  /**
   * The stretch engine for audio clips a file stretches (an audio file of one tempo in a song of another, as Bitwig Studio writes it), typed as the
   * player's `stretch` option; `TimeStretch` from `@audiorective/effects/time-stretch` fits. At open every such clip is rendered with it, pitch preserved,
   * before the song plays; this is not an Undo step and does not change the version. It also gives a clip its pitch back after its warp is turned off
   * (`project.setClipWarp(id, null)`). Default: the built-in Signalsmith engine, loaded the first time a clip needs it. With no engine (the optional
   * `signalsmith-stretch` package is missing, or `warpStretch` is `false`) those clips play by varispeed (right length and position, changed pitch) and `warnings`
   * says so once. A render that fails leaves that clip on varispeed with a warning. `prepareAudioClipStretch` takes its own processor.
   */
  stretch?: WaveStretchProcessor;
  /**
   * The Signalsmith Stretch factory that plays warped audio clips in real time (the default export of the optional `signalsmith-stretch` package). Default: the Workspace imports that package itself
   * the first time a warped `"stretch"` clip plays. Pass `false` to skip it: warped `"stretch"` clips then play by repitch (the pitch moves with the speed) and `warnings` says so once per clip, as when the package is not installed.
   * Offline renders follow it too (`deviceOptions`), so a render plays a warped clip the way playback does.
   */
  warpStretch?: StretchFactory | false;
  /**
   * App-defined effects, from `defineEffect`: a track's `custom` insert names one by `effect` ID and this Workspace builds it with the definition's `create`. Passed on to every offline render
   * (`deviceOptions`), and not saved in the file: pass it again when opening. A slot whose ID is not listed passes dry audio and adds a warning to `cells.warnings`. IDs must be unique.
   */
  effects?: readonly EffectDefinition[];
  /**
   * The module types a patch can name, from `defineModule` (a rack insert's patch, a MIDI track's patch instrument), beside the ones every Workspace has: `audio-in`, `audio-out` and `midi-to-cv`. An item is a module type or
   * `catalogEntry(Type, options)` for a type that is built with construction options (`MidiToCv` with another `scale`, say). A type given twice (by its `type`) is kept once, the later one. Passed on to every offline render (`deviceOptions`), and not saved in the file: pass it again when opening. A patch that names a type the Workspace lacks still loads;
   * the module is missing and `rack.problems` says so.
   */
  modules?: readonly (ModuleType | CatalogEntry)[];
  /**
   * App-defined note generators, from `defineGenerator`: a MIDI track whose `generator` names one has its notes made while the Arrangement plays, asked for in windows of arrangement beats
   * and played on the track's instrument beside its clips. Passed on to every offline render (`deviceOptions`: `renderMixRange`, `renderStems`, `renderSession`, `exportAudioFallbackTo`), so what is heard live is what is rendered,
   * and not saved in the file: pass it again when opening. A track whose generator is not listed plays its clips only and adds a warning to `cells.warnings`. IDs must be unique. Session clips do not use generators.
   */
  generators?: readonly GeneratorDefinition[];
  /**
   * Muted and soloed pitches per MIDI track to start with, as `workspace.cells.pitchFilters` reads them. Not saved in the file. Every offline render is given the live Workspace's current value,
   * so a render sounds what is heard.
   */
  pitchFilters?: PitchFilters;
  /** Initial value of `workspace.arrangement`. Default true; false for an app that only plays Session clips. */
  arrangement?: boolean;
  /** Messages produced before the workspace existed, such as file-open warnings; they precede the workspace's own. */
  warnings?: readonly string[];
  /** Hand the Project to the Workspace: `dispose()` disposes it too. Ownership ends when `workspace.open` replaces the song: the Workspace then disposes this Project. Default: the caller owns it. */
  ownsProject?: boolean;
  /** @internal Drives the transport from an offline render loop instead of a timer; used by `exportAudioFallbackTo`. */
  tickSource?: TickSource;
};
function assertUniqueEffects(effects: readonly EffectDefinition[] | undefined): void {
  if (effects && new Set(effects.map(({ id }) => id)).size !== effects.length) throw new RangeError("Workspace effects need unique IDs.");
}
function assertUniqueGenerators(generators: readonly GeneratorDefinition[] | undefined): void {
  if (generators && new Set(generators.map(({ id }) => id)).size !== generators.length) throw new RangeError("Workspace generators need unique IDs.");
}
const isOfflineContext = (context: BaseAudioContext): boolean => typeof OfflineAudioContext !== "undefined" && context instanceof OfflineAudioContext;

/** Options of `Workspace.play()`. */
export type WorkspacePlayOptions = Readonly<{
  /** AudioContext time in seconds at which the transport starts: the song position sounds exactly then. Earlier than the soonest possible start (now plus the lead) starts at that instead. Default: as soon as possible. */
  at?: number;
}>;

/** A borrowed transport view that can be passed directly to a player widget. */
export type WorkspacePlayer = Readonly<{
  /** Observable playback flag shared with the Workspace transport. */
  isPlaying: Readable<boolean>;
  /** Starts or resumes playback, resuming the audio context first. */
  play(): Promise<void>;
  /** Pauses playback while retaining the project position. */
  pause(): void;
  /** Borrowed timeline view in project seconds; editing and lifecycle remain with the Workspace. */
  timeline: Readonly<{
    /** Marks this as a clock-driven timeline so widgets poll its advancing position. */
    clock: true;
    /** Length of the song in seconds (where the last clip ends); changes with edits. */
    duration: Readable<number>;
    /** Returns the current project position in seconds. */
    position(): number;
    /** Seeks to a non-negative project position in seconds and refreshes scheduled playback. */
    seek(seconds: number): void;
  }>;
}>;
export type { TakeAnchor } from "./take-placement";
/** A new track that loads next to the song. `done` resolves when it has landed, or when nobody wants it any more. */
type AsideBuild = Readonly<{ track: ProjectTrack; done: Promise<void>; finish: () => void }>;

/** Whether a runtime built for `a` can serve `b`: what else differs is applied to it when it joins. */
function sameBuild(a: ProjectTrack, b: ProjectTrack): boolean {
  const [keys, others] = [deviceKeys(a), deviceKeys(b)];
  return (
    a.kind === b.kind &&
    keys.length === others.length &&
    keys.every((key, index) => key === others[index]) &&
    a.devices.every((device, index) => device.state === b.devices[index].state) &&
    a.sampler === b.sampler &&
    (a.patch?.voices ?? 0) === (b.patch?.voices ?? 0)
  );
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * One live DAW workspace over one Project. Project remains the sole persistent-data owner. The Workspace owns runtime nodes and Clock; the caller owns its context and any `Project` passed to `Workspace.create`, and disposes that project separately (a disposed Project rejects edits and saves).
 * A Workspace from `openWorkspace` owns the project it opened: `dispose()` disposes it, and disposing it again is harmless. `{ ownsProject: true }` hands a project over the same way, and `open` ends that ownership by disposing the song it replaces.
 * `workspace.position` and `workspace.duration` are project seconds, for external playheads and seek controls; for a MIDI piano roll, the playhead is `project.tempoMap.secondsToBeat(workspace.position) - clip.time` (beats from the clip's start).
 * Adding, removing, undoing or redoing a track is a light edit like any other: the song plays on, a new track joins at the playhead with a short fade once its instruments, plug-ins and effects have loaded, and a removed one fades out. Other edits and `play()` do not wait for a plug-in that still loads; `await workspace.flush()` does. A track that brings latency to the song (a limiter, some plug-ins) delays the others by it, with a gap of that length. MIDI note edits refresh Clock while playing.
 * `sync()` rebuilds every track and device, preserving the playhead and stopping playback: call it after a `sync()` that failed (`cells.needsSync`) or to load again a plug-in that was missing.
 * `pause`, `stop` and `seek` fade out active arrangement sources and release hosted instruments. Playback schedules a live start ahead on the audio clock. Play and seek wait for file-backed chunks at the target and request later chunks ahead of the playback window.
 * A seek made while playing keeps `clock.state` and `player.isPlaying` at `playing` during that wait: the playhead holds at the target, nothing sounds, and audio resumes from the exact requested frame (a `play()` during the wait resolves when it has).
 * A tempo edit while paused or stopped keeps the playhead's beat too: `position` moves to the same beat under the new tempo map. A tempo edit while playing (`setTempoChanges`, a tempo step, `setClipWarp`, a marker edit) does not stop or seek the transport: the playhead keeps its beat and `position` is recomputed from the new tempo map, and the clock reports the edit as a tempo change only. Content in beats (warped clips, MIDI clips with `timeBase: "beats"`, a generator) plays on without a restart and is re-timed from the next tick; notes that sound end at their new beat time. Content placed in seconds has moved against the playhead, so an unwarped audio clip is crossfaded and starts again at its new offset, the sounding notes of a MIDI clip in seconds end, and automation follows the new playhead second. The new tempo takes effect about 120 ms after the edit, so each stretch node has its change before the audio clock reaches it. A burst of edits (a dragged tempo control) is applied at most about nine times a second, each time with the latest tempo map, because a stretch node degrades when it is changed twice within 100 ms.
 * A media read that fails is reported once in `cells.error` and its clip is skipped for the rest of that playback run; the next `play()` or `seek()` reads it again, and a successful read clears the error (a replaced or removed clip never inherits it).
 * A missing or mismatched bundle yields a warning and leaves that track's device silent.
 * Light edits apply without clicks. Mixer, send and effect changes ramp over about 10 ms. These crossfade over 12 ms from a shared cut time: a clip edit under the playhead (move, trim, split, source range), a clip trimmed to the playhead, and a seek while playing.
 * A device change on a playing track crossfades from the old chain to the new over 25 ms (a change of order fades out and in again, as the two orders would feed each other), and sounding notes on a MIDI track that another instrument plays from then on are ended. A clip's own start and end stay hard cuts, unless the clip has a fade. Edits at a high rate, such as a 60 Hz drag, stay click-free, because a source cut while it is still fading falls from its current level.
 * A plug-in whose bundle cannot load is a warning, and the track plays without it. A removed plug-in's last state is kept in the Undo step that brings it back. Device-state restore is asynchronous: edits that arrive during one queue exactly one more application, and that application reads the latest `Project`.
 * Moving a playing MIDI clip keeps the notes that still sound at the playhead at the same pitch. It ends the notes the new place no longer covers, with their normal release, and starts the notes the new place newly covers.
 * A MIDI note edit ends only the sounding notes it changed or removed. A note it re-pitches or moves so that it still covers the playhead starts again at once, at its new pitch and velocity.
 */
export class Workspace {
  readonly context: AudioContext;
  readonly output: GainNode;
  private readonly timeline: Timeline;
  private readonly clock: Clock;
  /**
   * The Workspace's beat transport: `transport.timeline` maps beats and time, `transport.attach(scheduler)` follows its windows
   * and `transport.refresh()` re-queues the look-ahead. Pass it wherever a structural transport is accepted, for example the `transport`
   * option of `@audiorective/sequencer`. Play, pause, seek and tempo stay with the Workspace; pause, stop and seek reset attached schedulers.
   * Its bars follow the Project's time signatures, through a loop and a seek, and an edit made while playing: `transport.bars` answers the bar and place in the bar at any beat and the next bar line,
   * and `transport.clicks(window)` gives the metronome clicks and downbeats of a window (see `@audiorective/clock`).
   */
  get transport(): Clock {
    return this.clock;
  }
  /** This Workspace as a player for the widgets: play, pause, seek and the song `duration` and `position` in project seconds. Borrowed; it needs no dispose. */
  readonly player: WorkspacePlayer;
  private readonly topologyPending = cell(false);
  /** Why the last `sync()` failed and left no tracks: only another one can build them. */
  private rebuildFailure?: { cause: unknown };
  /** Tracks built for an edit that another one overtook: they join with the next attempt, so a plug-in that loads slowly loads once. */
  private readonly joining = new Map<string, TrackRuntime>();
  /** `dispose()` is stopping playback: devices are about to be disposed, so a stop sends them no controller resets. */
  private disposing = false;
  private readonly mediaError = cell<string | null>(null);
  private readonly applicationError = cell<string | null>(null);
  private readonly warningMessages = cell<readonly string[]>(Object.freeze([]));
  private readonly warningStore = cell<readonly WorkspaceWarning[]>(Object.freeze([]));
  private readonly latencyCell = cell(0);
  private readonly trackProcessingLatency = cell<ReadonlyMap<string, number>>(new Map());
  private readonly pitchFilterCell: Cell<PitchFilters>;
  /** The notes `playNote` started and still holds. */
  private readonly liveNotes: LiveNotes;
  private readonly audition: Audition;
  /** Live state, as cells: read inside an effect or `subscribe` to follow it. */
  readonly cells: Readonly<{
    /** True only after a `sync()` that failed and left no tracks: edits wait until `sync()` is called again and succeeds. Adding, removing and editing tracks and devices does not set it. */
    needsSync: ReadonlyCell<boolean>;
    /**
     * The message of the latest failed automatic application (for example a plug-in rejecting saved state, or a new track that cannot be built), or `null`. The next successful application or `sync()` clears it; edit again or call `sync()` to retry. A new track that cannot be built stays named here until it is built or removed: it is tried again when that track changes. Failures never become unhandled rejections.
     * A media read failure publishes one error per clip in this cell. An audio fallback export rejects and aborts its destination when its render cannot read a clip's media.
     */
    error: ReadonlyCell<string | null>;
    /** Plain sentences about what could not be loaded or played as the song says, oldest first: devices without a bundle, effects that pass dry, a clamped latency, the file reader's notes. See `warningEntries` for the same list with a code. */
    warnings: ReadonlyCell<readonly string[]>;
    /**
     * The same warnings as `warnings`, in the same order and count (`warningEntries.value[i].message === warnings.value[i]`), each with a stable `code`, a `severity` and the `time` it was recorded.
     * Branch on `code` (see `WORKSPACE_WARNING_CODES`), not on the sentence. Replaced as a frozen snapshot on every write, like `warnings`; `open` replaces it with the new file's.
     */
    warningEntries: ReadonlyCell<readonly WorkspaceWarning[]>;
    /**
     * How many samples the audible output lags the transport position: tracks are aligned to the slowest one (plug-in and effect latency, through buses and sends), so
     * everything plays that late together. 0 when nothing is latent. `position` and the transport are not shifted: an app that draws a playhead against the sound subtracts this.
     * A track that needs no latency compensation gets no delay node, so a project with no latent processing builds the same graph, and renders the same samples, as one without compensation.
     */
    latency: ReadonlyCell<number>;
    /** Own effect and plug-in delay in samples by live track ID, excluding routing and compensation. Missing after removal from the graph. */
    trackProcessingLatency: ReadonlyCell<ReadonlyMap<string, number>>;
    /**
     * The muted and soloed pitches of each MIDI track that has any, by track ID: `{ [trackId]: { muted: [38], solo: [] } }`, pitches ascending. Set with `setPitchMute` and `setPitchSolo`;
     * not saved in the song, and replaced by `{}` when `open()` brings in another song. A new object each time a row changes.
     */
    pitchFilters: ReadonlyCell<PitchFilters>;
    /**
     * The Session view's launcher over this Workspace's audio and MIDI tracks. `session.value.tracks[trackId].clips[i]` is the slot clip of scene i on that track
     * (`null` for an empty slot); launch it with `clip.launch()` or a whole scene with `launchScene(i)`. It follows `workspace.transport`, is built on first read
     * and is replaced by `sync()` and `open()`: a launcher read once and kept goes stale, so read `session.value` inside an effect (or subscribe to this cell) to follow the replacement. See `sessionClip` and docs/daw.md.
     * The launcher is built from `sessionFor(project)` with `emptySlots: "stop"`, so launching a scene (or each entry of `playChain`) stops the tracks whose slot in that scene is empty, on the scene's boundary; a `launchScene([clipA, clipB])` clip list leaves other tracks alone.
     * A slot is `null` when it is empty, holds a file-backed audio clip or a MIDI clip on a track with neither a device nor an `instruments` entry. A file-backed audio slot clip (what a file opened with `openWorkspace` from a Blob holds) has no launcher clip until its audio has been read into memory; that copy costs the clip's window, or the whole recording when the clip loops, as 32-bit floats per channel, plus the launcher's own buffer. File-backed media plays only in the Arrangement.
     * Adding, duplicating, renaming, moving or removing a scene changes the launcher in place: clips in other scenes keep playing, a launch already waiting keeps its clips and `clip.index` follows the move; only a clip in a removed scene stops. A track added to or removed from the song is added to or removed from the same launcher. Other edits replace only the clips they change, and a Session clip whose slot clip is replaced or cleared is stopped at once.
     * The launcher follows `workspace.transport`: a launch made while stopped waits for `play()`, Pause freezes it and Play starts fresh (clips are silent, waiting launches keep their place), Stop and Seek clear it, a tempo change moves waiting boundaries with the beat and keeps playing clips going.
     * It is built the first time `session` or `sessionClip` is read (an app that never launches clips never copies their audio), and a clip's audio is read when the launcher is built or the clip is replaced. What is launched or queued is runtime state and is not saved.
     * A launched clip plays through the track's devices, inserts and mixer and takes that track away from Arrangement until it is stopped or a one-shot ends; tracks that are not launched keep playing as before. Its `quantize` cell defaults to a bar: the next bar line of the Project's time signatures, so a launch lands on the right line after a change.
     */
    session: ReadonlyCell<ClipLauncher>;
    /** The id of the audio clip `auditionAudioClip` is playing or loading, or null. Also `workspace.auditioningClip`. */
    auditioningClip: ReadonlyCell<string | null>;
    /** The range `auditionRange` is repeating or loading, or null. */
    auditioningRange: ReadonlyCell<RangeAuditionState | null>;
    /**
     * Post-fader peak in dBFS of the master output and of each track strip, refreshed every animation frame while the context runs; -Infinity when silent
     * (also after `stop()` and while the context is suspended). It follows track adds and removes and `sync()`. Sampling starts on the first read and ends on `dispose()`.
     * Peak hold and ballistics belong to the view. `loudness` holds the master's BS.1770-4 loudness and true peak (master only; see `WorkspaceLevels`).
     */
    levels: ReadonlyCell<WorkspaceLevels>;
  }>;
  private readonly stretch: ClipStretch;
  private readonly pitchRenders: PitchRenders;
  private readonly sessionCell: ReadonlyCell<ClipLauncher>;
  /** Built on first read of `cells.session`, so an app that never launches clips never copies their audio into buffers. */
  private sessionLauncher?: ClipLauncher;
  /** Bumped when `sync()` replaces the launcher, so `cells.session` readers re-run. */
  private readonly sessionRevision = cell(0);
  /** File-backed Session clips read into memory, and the ones being read. */
  private readonly sessionMedia = new WeakMap<MediaAudioClip, PcmAudioClip>();
  private readonly sessionMediaLoading = new WeakSet<MediaAudioClip>();
  /** The Project scene id of each launcher scene slot, in order. */
  private sessionSceneIds: string[] = [];
  private readonly sessionSources = new WeakMap<SessionClip, ProjectClip>();
  /** The tuning table a Session MIDI clip was built with: a clip whose track now sounds another table is built again. */
  private readonly sessionTunings = new WeakMap<SessionClip, Tuning | null>();
  /** Bumped when `reconcileSession` replaces a session clip, so `sessionClip` readers re-run. */
  private readonly sessionClipEdits = cell(0);

  private readonly projectSource: Cell<Project>;
  /** The Project this Workspace disposes with itself, when it was handed one. */
  private ownedProject?: Project;
  private options: WorkspaceOptions;
  /** Bundle URLs this workspace has loaded, by CLAP ID: already approved, so `deviceOptions` approves them again in a file saved from here. */
  private readonly loadedBundles = new Map<string, Set<string>>();
  /**
   * What another workspace needs to load the same devices and instruments: a render workspace, or this project saved and opened again.
   * Its `resolveBundle` asks this workspace's own `resolveBundle` first, then approves a bundle URL this workspace has loaded for the same CLAP ID.
   */
  get deviceOptions(): Pick<
    WorkspaceOptions,
    "workletUrl" | "resolveBundle" | "instruments" | "stretch" | "warpStretch" | "effects" | "modules" | "generators"
  > {
    const resolve = this.options.resolveBundle;
    const loaded = this.loadedBundles;
    return {
      workletUrl: this.options.workletUrl,
      instruments: this.options.instruments,
      stretch: this.options.stretch,
      warpStretch: this.options.warpStretch,
      effects: this.options.effects,
      modules: this.options.modules,
      generators: this.options.generators,
      resolveBundle: async (device) =>
        (resolve ? await resolve(device) : undefined) ??
        (device.bundleUrl && loaded.get(device.pluginId)?.has(device.bundleUrl) ? device.bundleUrl : undefined),
    };
  }
  /** The `song-clock` module type of this Workspace: the song position (beats, bars, a phase ramp, clocks) as signals, on the Workspace's own transport and following its loop. */
  private songClock!: ModuleType;
  private moduleCatalogs = new WeakMap<object, Catalog>();
  private defaultCatalog?: Catalog;
  /** The catalog of `modules` (the base modules and these), made once per list. */
  private catalogOf(modules: readonly (ModuleType | CatalogEntry)[] | undefined): Catalog {
    if (!modules) return (this.defaultCatalog ??= patchCatalog([], [this.songClock]));
    let catalog = this.moduleCatalogs.get(modules);
    if (!catalog) this.moduleCatalogs.set(modules, (catalog = patchCatalog(modules, [this.songClock])));
    return catalog;
  }
  /** The module types a patch of this Workspace can name: the base ones (`audio-in`, `audio-out`, `midi-to-cv`) and `WorkspaceOptions.modules`. Describe them for a module browser with `catalog.describe()`. */
  get moduleCatalog(): Catalog {
    return this.catalogOf(this.options.modules);
  }
  /** Loads the module types a track's patches need on this context (once), or `undefined` when it has no patch: a track without one waits for nothing. */
  private loadModules(track: ProjectTrack, options: WorkspaceOptions): Promise<void> | undefined {
    return track.patch || track.modulation.patch.modules.length || track.effects.some((slot) => slot.type === "rack")
      ? this.catalogOf(options.modules).load(this.context)
      : undefined;
  }
  private readonly tracks = new Map<string, TrackRuntime>();
  /** What every track's generator playback reads from this Workspace. */
  private readonly generatorHost: GeneratorHost = {
    project: () => this.project,
    definitions: () => this.options.generators,
    touched: () => this.touched,
    warn: (message, code) => this.warn(message, code),
  };
  private readonly scheduler: ClipScheduler;
  private readonly noteOff: Array<() => void> = [];
  private readonly midiClipPositions = new WeakMap<MidiClip, number>();
  /** The notes of each bound MIDI clip as of its last edit, so an edit while playing can tell which sounding notes it changed. */
  private readonly noteSnapshots = new WeakMap<MidiClip, readonly MidiNote[]>();
  private readonly seekPoint = cell({ seconds: 0 });
  private activeTempoMap: TempoMap;
  /**
   * Repeats a beat region on the audio clock, cutting clips at its edges and releasing held MIDI notes at the wrap. Playback before the region
   * runs into it and then repeats; a seek past its end plays on. `position` stays inside the region while it repeats; `transport` keeps counting continuous beats, so read `position` for the arrangement location.
   */
  readonly loop: WorkspaceLoop;
  /**
   * Whether the timeline plays. True (default) plays Arrangement clips wherever no Session clip holds the track; false plays only launched Session clips, so a track with nothing
   * launched is silent and clip positions on the timeline are never heard. Writable while playing: turning it off releases Arrangement sound at once, turning it on schedules it again.
   */
  readonly arrangement: Cell<boolean>;
  private stopWatchingArrangement?: () => void;
  /** How the continuous transport maps onto the arrangement. */
  private fold = new LoopFold(0, 0, null);
  /** The next loop cycle whose tempo events are not on the timeline yet. */
  private loopTempo?: { cycle: number; time: number };
  private readonly anchorLoops = new WeakMap<TakeAnchor, Readonly<{ start: number; end: number; wrapped: boolean }>>();
  private commitTail: Promise<void> = Promise.resolve();
  /** The lanes (`laneId`) `suspendAutomation` holds: they step aside while the app writes the value directly, and play again on resume. */
  private readonly touched = new Set<string>();
  private readonly suspensions = new Map<string, number>();
  private automaticApply?: Promise<void>;
  private appliedProject?: Project;
  private appliedRevision = -1;
  private stopWatchingProject?: () => void;
  private applyingOwnEdit = false;
  private failedApplication?: { cause: unknown };
  /** New tracks that could not be built, by track ID: the rest of the song is live. One is tried again when its track changes, and by `sync()`. */
  private readonly unbuilt = new Map<string, { track: ProjectTrack; cause: unknown; version: ProjectVersion }>();
  /** New tracks with plug-ins, loading off to the side while the song and other edits go on, by track ID. */
  private readonly building = new Map<string, AsideBuild>();
  private playRequest = 0;
  /** A seek into file-backed media is waiting for its chunks; the transport is held `playing` at the target until they arrive. */
  private resumingSeek = false;
  /** The context time of the last tempo edit applied to a playing transport, and the timer that applies the next one when it came sooner than `tempoCoalesceSeconds`. */
  private lastTempoRebase = -Infinity;
  private tempoTimer: ReturnType<typeof setTimeout> | undefined;
  private seekResume?: Promise<void>;
  private readonly heldAnchors = new WeakSet<TakeAnchor>();
  private disposed = false;
  /** Work waiting on a fade timer; `dispose()` runs it. */
  private readonly pending = new Set<() => void>();
  private readonly mixer: Mixer;
  private readonly levelMeters: LevelMeters;

  private constructor(context: AudioContext, project: Project, options: WorkspaceOptions) {
    this.context = context;
    this.projectSource = cell(project);
    if (options.ownsProject) this.ownedProject = project;
    this.activeTempoMap = project.tempoMap;
    assertUniqueEffects(options.effects);
    assertUniqueGenerators(options.generators);
    this.options = options;
    this.pitchFilterCell = cell(options.pitchFilters ?? noPitchFilters);
    this.liveNotes = new LiveNotes(context, (trackId) => this.tracks.get(trackId)?.midi);
    this.scheduler = new ClipScheduler(
      context,
      (error) => {
        this.mediaError.value = error?.message ?? null;
      },
      (trackId, pitch) => this.pitchAudible(trackId, pitch),
      { factory: options.warpStretch, warn: (message, code) => this.warn(message, code) },
    );
    this.output = context.createGain();
    this.mixer = new Mixer(context, this.output, this.tracks, () => this.project, {
      warn: (message, code) => this.warn(message, code),
      latency: (samples, own) => {
        batch(() => {
          this.latencyCell.value = samples;
          this.trackProcessingLatency.value = own;
        });
      },
    });
    this.levelMeters = new LevelMeters(context, this.output, () => [...this.tracks].map(([id, runtime]) => [id, runtime.channel] as const));
    this.stretch = new ClipStretch(
      () => this.project,
      () => this.disposed,
    );
    this.pitchRenders = new PitchRenders({
      project: () => untracked(() => this.project),
      stretch: this.stretch,
      processor: () => stretchProcessorOf(this.options),
      warn: (message, code) => this.warn(message, code),
      // An offline render plays the song as it was captured; the live Workspace has already waited for these renders.
      isDisposed: () => this.disposed || isOfflineContext(context),
    });
    this.audition = new Audition(
      context,
      this.output,
      () => this.project,
      this.scheduler,
      () => this.disposed,
      () => this.tracks,
      () => untracked(() => this.project.tempoMap),
    );
    if (options.destination) this.output.connect(options.destination);
    this.timeline = new Timeline({ audioContext: context, bpm: project.bpm });
    this.loop = createWorkspaceLoop(
      () => untracked(() => this.applyLoop()),
      (region) => {
        const map = untracked(() => this.project.tempoMap);
        if (map.beatToSeconds(region.endBeat) - map.beatToSeconds(region.startBeat) < 0.02)
          throw new RangeError("Workspace loop region must last at least 20 ms.");
      },
    );
    this.arrangement = cell(options.arrangement ?? true);
    this.clock = new Clock({
      timeline: this.timeline,
      lookAhead: 0.15,
      tickInterval: 0.025,
      tickSource: options.tickSource,
      meterChanges: project.meterMap.changes,
      // bar lines follow the song beat the transport plays, so a loop that wraps keeps the bar count
      fold: () => this.fold,
      onTick: (window) => this.schedule(window),
    });
    this.songClock = createSongClock(this.clock, { fold: () => this.fold });
    this.stopWatchingArrangement = this.arrangement.subscribe((on) => untracked(() => this.arrangementChanged(on)));
    this.sessionCell = readonlyCell(() => {
      this.sessionRevision.$();
      return untracked(() => (this.sessionLauncher ??= this.buildSession()));
    });
    this.cells = Object.freeze({
      needsSync: readonlyCell(this.topologyPending),
      error: readonlyCell(() => this.applicationError.value ?? this.mediaError.value),
      warnings: readonlyCell(this.warningMessages),
      warningEntries: readonlyCell(this.warningStore),
      latency: readonlyCell(this.latencyCell),
      trackProcessingLatency: readonlyCell(this.trackProcessingLatency),
      pitchFilters: readonlyCell(this.pitchFilterCell),
      session: this.sessionCell,
      auditioningClip: this.audition.cells.clip,
      auditioningRange: this.audition.cells.range,
      levels: this.levelMeters.cell,
    });
    this.player = Object.freeze({
      isPlaying: readonlyCell(() => this.clock.state.value === "playing"),
      play: () => this.play(),
      pause: () => this.pause(),
      timeline: Object.freeze({
        clock: true,
        duration: readonlyCell(() => {
          this.project.cells.revision.$();
          return this.duration;
        }),
        position: () => this.position,
        seek: (seconds: number) => this.seek(seconds),
      }),
    });
  }

  /** The song the Workspace plays. Read-only: `open` replaces it. */
  get project(): Project {
    return this.projectSource.value;
  }

  private warn(message: string, code: WorkspaceWarningCode): void {
    this.commitWarnings([...untracked(() => this.warningStore.value), makeWarning(message, code)]);
  }

  /** Replace the warning list: the sentences and the entries change together, so `warnings` and `warningEntries` never disagree. */
  private commitWarnings(entries: readonly WorkspaceWarning[]): void {
    batch(() => {
      this.warningStore.value = Object.freeze([...entries]);
      this.warningMessages.value = Object.freeze(entries.map((entry) => entry.message));
    });
  }

  /** Play a Project you already hold (a new empty song, or one built in code) on `context`. To play a `.dawproject` file, use `openWorkspace`. The caller owns the Project unless `options.ownsProject` is true. */
  static async create(context: AudioContext, project: Project, options: WorkspaceOptions = {}): Promise<Workspace> {
    // Clips the opened file stretched get their render first, so the song never plays them twice with two pitches.
    const leading: WorkspaceWarning[] = (options.warnings ?? []).map((message) => makeWarning(message, "file.read"));
    await renderOpenedStretches(
      project,
      options,
      (message, code) => leading.push(makeWarning(message, code)),
      () => false,
    );
    const workspace = new Workspace(context, project, options);
    try {
      await workspace.sync();
      if (leading.length) workspace.commitWarnings([...leading, ...untracked(() => workspace.warningStore.value)]);
      workspace.stopWatchingProject = effect(() => {
        const current = workspace.project;
        const revision = current.cells.revision.value;
        if (!workspace.applyingOwnEdit && (workspace.appliedProject !== current || workspace.appliedRevision !== revision))
          untracked(() => workspace.scheduleProjectEdit());
        untracked(() => workspace.pitchRenders.start());
      });
      return workspace;
    } catch (error) {
      workspace.dispose();
      throw error;
    }
  }

  /** Length of the song in seconds: where the last clip ends. Re-read after edits; it is `0` for an empty song. */
  get duration(): number {
    return Math.max(0, ...this.project.tracks.flatMap((track) => track.clips.map((clip) => this.project.clipTimeSeconds(clip, clip.duration))));
  }
  /** Where playback is, in project seconds from the song's start: the playhead while playing, the parked point while paused or stopped. Tracked when read in an effect. */
  get position(): number {
    const { seconds } = this.seekPoint.value;
    return this.clock.state.value === "stopped"
      ? seconds
      : this.activeTempoMap.beatToSeconds(this.fold.toBeat(this.timeline.timeToBeat(this.context.currentTime)));
  }

  /** Whether a note of the track sent at semitone `pitch` sounds under the track's pitch mute and solo. */
  private pitchAudible(trackId: string, pitch: number): boolean {
    const row = untracked(() => this.pitchFilterCell.value)[trackId];
    return !row || pitchAudible(row, pitch, this.tracks.get(trackId)?.tuning ?? null);
  }

  /**
   * Mute or unmute one pitch of a MIDI track for playback. A muted pitch never sounds: its notes are dropped as they are scheduled, in the Arrangement, a Session clip and a generator,
   * and in every offline render (`renderMixRange`, `renderStems`, `renderSession`). The song is not touched: nothing is saved, versioned or put on the Undo stack, as with a live mixer mute.
   * `pitch` is a MIDI key (0..127); with a tuning table it is matched to the semitone the key is sent at. Unmuting an already unmuted pitch does nothing.
   * While the song plays, notes of the pitch that sound are released at once and the look-ahead is asked again, so the change is heard within a tick. A note-on of a filtered pitch is never sent to the sampler or plug-in, so the instrument's sound is untouched. Unmuting is heard from the next note: a dropped note does not start late.
   * `exportAudioFallbackTo` makes a copy for another DAW and does not apply the filters. Throws for an unknown or non-MIDI track and a bad pitch.
   */
  setPitchMute(trackId: string, pitch: number, muted: boolean): void {
    this.changePitchFilter("setPitchMute", "muted", trackId, pitch, muted);
  }

  /**
   * Solo or unsolo one pitch of a MIDI track for playback. While any pitch of the track is soloed only the soloed pitches sound (a muted pitch stays silent even when soloed);
   * with none soloed every unmuted pitch sounds. Otherwise as `setPitchMute`: transient, not saved, not undoable, followed by offline renders, and a pitch that falls silent is released while playing.
   */
  setPitchSolo(trackId: string, pitch: number, solo: boolean): void {
    this.changePitchFilter("setPitchSolo", "solo", trackId, pitch, solo);
  }

  /** Remove every muted and soloed pitch of one MIDI track, or of every track when `trackId` is omitted. */
  clearPitchFilters(trackId?: string): void {
    const before = untracked(() => this.pitchFilterCell.value);
    if (trackId !== undefined && !before[trackId]) return;
    const next = trackId === undefined ? noPitchFilters : Object.fromEntries(Object.entries(before).filter(([id]) => id !== trackId));
    this.pitchFilterCell.value = Object.freeze(next);
    for (const id of Object.keys(before)) if (trackId === undefined || id === trackId) this.pitchFilterApplied(id, before[id], undefined);
  }

  /**
   * Play one note by hand into a MIDI track: it sounds on whatever the track plays (its first instrument plug-in, else its `instruments` entry, else its patch instrument, else its saved sampler, the order
   * playback uses) and so passes the track's inserts, pan, sends, group, mute and solo and shows on `cells.levels.tracks[trackId]`, while stopped or playing. The track's tuning
   * table is applied as playback applies it, a saved sampler's `chokeGroup` is honoured, and a pitch the track's `setPitchMute` / `setPitchSolo` silences makes no sound (the
   * returned note is then inert). Nothing is recorded or saved: recording is the app's job. `when` is an audio-context time (default now). Returns the note: `noteOff(when?)` releases it.
   * A transport stop or pause, `releaseNotes`, a change of the track's instrument (a device added or removed, a new saved sampler) and `dispose()` release held live notes too.
   * The track's tuning table (`track.tuning ?? project.tuning`) sends the nearest semitone and adds the remainder to `detune`. A sampler plays `detune` and `expression` itself, and so does a patch instrument; a plug-in receives them as MPE on a channel of its own, so several bent notes can sound together.
   * The track's mute and solo are not checked: they act on the strip, so a muted track plays silently and shows no level.
   * Throws for a disposed Workspace, an unknown or non-MIDI track, a track with no instrument, and a bad pitch, velocity, channel or time.
   */
  playNote(trackId: string, note: LiveNoteInput, options: Readonly<{ when?: number }> = {}): LiveNote {
    if (this.disposed) throw new Error("Workspace is disposed.");
    const runtime = this.tracks.get(trackId);
    if (runtime?.kind !== "midi") throw new RangeError(`Workspace playNote needs the id of a MIDI track; "${trackId}" is not one.`);
    if (!note || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127)
      throw new RangeError("Workspace playNote pitch must be an integer from 0 to 127.");
    if (note.velocity !== undefined && !(note.velocity >= 0 && note.velocity <= 1))
      throw new RangeError("Workspace playNote velocity must be from 0 to 1.");
    if (note.channel !== undefined && !(Number.isInteger(note.channel) && note.channel >= 0 && note.channel <= 15))
      throw new RangeError("Workspace playNote channel must be an integer from 0 to 15.");
    const when = options.when ?? this.context.currentTime;
    if (!Number.isFinite(when) || when < 0) throw new RangeError("Workspace playNote needs a finite non-negative audio time.");
    const sink = runtime.midi;
    if (!sink)
      throw new Error(
        `Workspace playNote needs the track to have an instrument (an instrument plug-in, an instruments entry, a patch instrument or a saved sampler); "${trackId}" has none.`,
      );
    const tuned = tuneNote(runtime.tuning, { ...note, pitch: note.pitch });
    if (!this.pitchAudible(trackId, tuned.pitch)) return { pitch: note.pitch, noteOff() {} };
    return this.liveNotes.start(trackId, sink, tuned, when, note.pitch);
  }

  /** Release every note `playNote` holds on a MIDI track now (their sampler `release` or device tail follows). Notes of the track's clips are left alone; a transport stop or pause releases those. */
  releaseNotes(trackId: string): void {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (this.tracks.get(trackId)?.kind !== "midi")
      throw new RangeError(`Workspace releaseNotes needs the id of a MIDI track; "${trackId}" is not one.`);
    this.liveNotes.release(trackId);
  }

  private changePitchFilter(name: string, field: "muted" | "solo", trackId: string, pitch: number, on: boolean): void {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (this.tracks.get(trackId)?.kind !== "midi") throw new RangeError(`Workspace ${name} needs the id of a MIDI track; "${trackId}" is not one.`);
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw new RangeError(`Workspace ${name} pitch must be an integer from 0 to 127.`);
    const before = untracked(() => this.pitchFilterCell.value);
    const row = withPitch(before[trackId], field, pitch, !!on);
    if (row === before[trackId]) return;
    const { [trackId]: _old, ...rest } = before;
    this.pitchFilterCell.value = Object.freeze(row ? { ...rest, [trackId]: row } : rest);
    this.pitchFilterApplied(trackId, before[trackId], row);
  }

  /** A track's filter changed while the song may be playing: the pitches that fell silent are released now, and the look-ahead is asked again so notes scheduled under the old filter are replaced. */
  private pitchFilterApplied(trackId: string, before: PitchFilters[string] | undefined, after: PitchFilters[string] | undefined): void {
    if (this.clock.state.value !== "playing") return;
    const runtime = this.tracks.get(trackId);
    if (runtime?.midi) {
      const now = this.context.currentTime;
      // A sampler takes the pitch whatever the channel; a plug-in may hold the note on any MPE channel.
      const channels = runtime.midi.appliesExpression ? 1 : 16;
      for (let pitch = 0; pitch < 128; pitch++)
        if (pitchAudible(before, pitch, runtime.tuning) && !pitchAudible(after, pitch, runtime.tuning))
          for (let channel = 0; channel < channels; channel++) runtime.midi.scheduleMidi([0x80 | channel, pitch, 0], now);
    }
    void this.clock.refresh();
  }

  /** Clock tempo events are absolute AudioContext times; rebase them at each transport anchor. */
  private rebaseTempo(atBeat: number, anchorTime = this.context.currentTime): void {
    // A start or a seek jumps: the generators are asked fresh for what plays from here.
    for (const runtime of this.tracks.values()) runtime.generator?.reset();
    this.fold = new LoopFold(atBeat, atBeat, this.activeLoopRegion());
    this.programTempo(atBeat, anchorTime, false);
  }

  private activeLoopRegion(): BeatRange | null {
    return untracked(() => (this.loop.cells.enabled.value ? this.loop.cells.region.value : null));
  }

  /** Put the tempo from `beat` on the timeline: up to the first wrap, after which `extendLoopTempo` adds each repeat. */
  private programTempo(beat: number, anchorTime: number, keepPast: boolean): void {
    const map = this.activeTempoMap;
    const currentBpm = map.bpmAtBeat(beat);
    if (keepPast) this.timeline.bpm.cancelScheduledValues(anchorTime);
    else {
      this.timeline.bpm.cancelScheduledValues(0);
      this.timeline.bpm.setValueAtTime(currentBpm, 0);
    }
    this.timeline.bpm.setValueAtTime(currentBpm, anchorTime);
    const startSeconds = map.beatToSeconds(beat);
    const stopBeat = this.fold.region?.endBeat ?? Infinity;
    for (const change of map.changes) {
      if (change.beat <= beat || change.beat >= stopBeat) continue;
      this.timeline.bpm.setValueAtTime(change.bpm, anchorTime + map.beatToSeconds(change.beat) - startSeconds);
    }
    this.loopTempo = this.fold.region ? { cycle: 0, time: anchorTime + map.beatToSeconds(stopBeat) - startSeconds } : undefined;
    if (this.fold.wrapTransport !== null) this.extendLoopTempo(this.fold.wrapTransport);
  }

  /** Add the tempo of every repeat that starts by `throughTransport`, plus one more so a window never reads past what is programmed. */
  private extendLoopTempo(throughTransport: number): void {
    const tempo = this.loopTempo;
    const { region, wrapTransport } = this.fold;
    if (!tempo || !region || wrapTransport === null) return;
    const map = this.activeTempoMap;
    const length = region.endBeat - region.startBeat;
    const startSeconds = map.beatToSeconds(region.startBeat);
    const seconds = map.beatToSeconds(region.endBeat) - startSeconds;
    const startBpm = map.bpmAtBeat(region.startBeat);
    const inside = map.changes.filter(({ beat }) => beat > region.startBeat && beat < region.endBeat);
    const endBpm = inside.at(-1)?.bpm ?? startBpm;
    while (wrapTransport + tempo.cycle * length <= throughTransport + length) {
      if (startBpm !== endBpm || tempo.cycle === 0) this.timeline.bpm.setValueAtTime(startBpm, tempo.time);
      for (const change of inside) this.timeline.bpm.setValueAtTime(change.bpm, tempo.time + map.beatToSeconds(change.beat) - startSeconds);
      tempo.cycle++;
      tempo.time += seconds;
    }
  }

  /** The loop changed while playing: keep the audible position and refill from it under the new fold. */
  private applyLoop(): void {
    if (this.disposed || this.resumingSeek || this.clock.state.value !== "playing") return;
    this.rebaseLive();
  }

  /**
   * Re-time the song from now, under the Project's current tempo map and the active loop, while the transport keeps playing: the playhead keeps its beat, the tempo curve is
   * programmed again, and the look-ahead is refilled. Content in beats (warped clips, MIDI clips in beats, a generator) plays on and is placed by the new curve; what sounds now keeps
   * sounding and ends at its new beat time. Content in seconds has moved relative to the playhead and starts again at its new offset: an unwarped audio clip is crossfaded, notes of a MIDI clip
   * in seconds end, and automation follows the new playhead second.
   *
   * A tempo edit takes effect `lead` seconds ahead of now (the tempo curve changes then, and every stretch node gets its change before that time): a stretch node follows the audio clock by
   * the time its messages take to arrive, which a busy page makes longer, and a change applied at the very moment it is sent would let the node run at the old speed for that long.
   */
  private rebaseLive(lead = 0): void {
    const now = this.context.currentTime;
    const transport = this.timeline.timeToBeat(now);
    const beat = this.fold.toBeat(transport);
    const anchor = Math.max(now + lead, this.timeline.beatToTime(transport));
    const anchorBeat = lead ? this.fold.toBeat(this.timeline.timeToBeat(anchor)) : beat;
    const before = this.activeTempoMap;
    const after = untracked(() => this.project.tempoMap);
    if (before !== after) {
      this.activeTempoMap = after;
      this.lastTempoRebase = now;
      this.scheduler.cancelSecondsAudio(anchor);
      if (lead) this.scheduler.noteTempoEdit(anchorBeat, anchor);
      this.endSecondsNotes(before, after, beat);
    }
    this.fold = new LoopFold(transport, beat, this.activeLoopRegion());
    this.programTempo(anchorBeat, anchor, true);
    // The refresh revokes everything not yet sounding from the moment the new tempo applies (what comes sooner is unchanged and stays); what is sounding plays on under the new stop time.
    const refilled = this.clock.refresh(lead ? anchor : undefined);
    this.scheduler.refold(this.fold.wrapTransport === null ? null : this.timeline.beatToTime(this.fold.wrapTransport));
    this.positionAutomation(this.activeTempoMap.beatToSeconds(anchorBeat), true, anchor);
    void refilled;
  }

  /** A tempo edit moves a MIDI clip in seconds against the playhead, so a note of it that sounds may never get the note-off the new placement would send: such a track's notes end. */
  private endSecondsNotes(before: TempoMap, after: TempoMap, beat: number): void {
    const was = before.beatToSeconds(beat);
    const is = after.beatToSeconds(beat);
    for (const runtime of this.tracks.values())
      if (
        runtime.midi &&
        runtime.clips.some(
          (clip) =>
            clip.kind === "midi" &&
            clip.timeBase === "seconds" &&
            (clip.time - 1e-6 <= was || clip.time - 1e-6 <= is) &&
            Math.max(was, is) <= clip.time + clip.duration + 1e-6,
        )
      )
        runtime.midi.allNotesOff();
  }

  /** The project second that holds the beat `seconds` is at under the tempo map playback last used, under the Project's current tempo map: a paused or stopped playhead keeps its beat across a tempo edit. */
  private keepBeat(seconds: number): number {
    return untracked(() => this.project.tempoMap).beatToSeconds(this.activeTempoMap.secondsToBeat(seconds));
  }

  /** A tempo edit came within `tempoCoalesceSeconds` of the last one: it is applied once that time has passed, with the Project's latest tempo map. */
  private deferTempo(): void {
    if (this.tempoTimer !== undefined) return;
    const wait = Math.max(0, tempoCoalesceSeconds - (this.context.currentTime - this.lastTempoRebase));
    this.tempoTimer = setTimeout(
      () => {
        this.tempoTimer = undefined;
        if (this.disposed) return;
        void this.serialize(async () => {
          if (this.disposed || this.activeTempoMap === untracked(() => this.project.tempoMap)) return;
          if (this.clock.state.value === "playing" && !this.resumingSeek) {
            if (this.context.currentTime - this.lastTempoRebase < tempoCoalesceSeconds) return this.deferTempo();
            this.rebaseLive(tempoLeadSeconds);
            this.bindNotes();
          } else this.seek(this.keepBeat(this.position));
        });
      },
      wait * 1000 + 5,
    );
  }

  /** Volume automation and parameter lanes (effects, plug-ins, the mixer) restart from the region's start at a wrap. */
  private programLoopAutomation(when: number): void {
    const { region } = this.fold;
    if (!region) return;
    const map = this.activeTempoMap;
    const from = map.beatToSeconds(region.startBeat);
    const to = map.beatToSeconds(region.endBeat);
    const wrap = (curve: AutomationCurve, drives: AutomationTarget) => {
      drives.program(
        windowPoints(
          untracked(() => curve.value),
          from,
          to,
        ),
        when,
      );
    };
    for (const runtime of this.tracks.values()) {
      if (runtime.automationCurve && runtime.automationBinding) wrap(runtime.automationCurve, audioParamTarget(runtime.automationGain.gain));
      for (const lane of runtime.lanes.values()) wrap(lane.curve, lane.drives.target);
    }
  }

  /**
   * Capture the relationship between the audio clock and the project before arming a recorder. `audioTime` maps to project time, so an anchor taken in the short lead `play()` leaves before the audible start is exact too:
   * a take that starts before the transport's start is placed earlier by the same offset (and throws below project zero, as with latency). An anchor captured while a seek waits for media cannot be placed, because the audible start is not known yet; capture it after the seek resumes.
   * The order of the transport and the recorder does not matter: `stop()` or `pause()` before `recorder.stop()` still returns a `MidiTake` with its notes at the beats they were played and its real `duration`, and `takePosition` still places it, because the anchor and the recorder each keep the mapping they had when the take began.
   */
  takeAnchor(audioTime = this.context.currentTime): TakeAnchor {
    if (this.disposed) throw new Error("Workspace is disposed.");
    assertTakeAudioTime(audioTime);
    return untracked(() => {
      const advancing = this.clock.state.value === "playing";
      const anchor: TakeAnchor = { audioTime, projectTime: advancing ? this.projectTimeAt(audioTime) : this.position, advancing };
      const { region, wrapTransport } = this.fold;
      if (advancing && region && wrapTransport !== null) {
        // A take is placed by the loop that was playing when it was armed, even if the loop has changed since.
        const map = this.activeTempoMap;
        this.anchorLoops.set(anchor, {
          start: map.beatToSeconds(region.startBeat),
          end: map.beatToSeconds(region.endBeat),
          wrapped: this.timeline.timeToBeat(audioTime) >= wrapTransport,
        });
      }
      if (this.resumingSeek) this.heldAnchors.add(anchor);
      return anchor;
    });
  }

  /**
   * Project seconds at `audioTime` while the transport plays. Before the transport's start (the short lead `play()` leaves, or the moment of a seek)
   * the timeline continues backwards at the same rate, so a take that began earlier keeps its true offset.
   */
  private projectTimeAt(audioTime: number): number {
    const beat = this.timeline.timeToBeat(audioTime);
    const seconds = this.activeTempoMap.beatToSeconds(this.fold.toBeat(beat));
    const start = this.timeline.beatToTime(beat);
    return start > audioTime + 1e-7 ? seconds - (start - audioTime) : seconds;
  }

  /**
   * Positive input latency moves a take earlier. Use preroll when this would cross project zero: if the placement would, it throws instead of silently losing timing; record with preroll or reduce the correction. A take is placed by the loop that was playing when its anchor was captured.
   * It maps the actual take start to project seconds while the transport plays; while the transport is stopped, it keeps the anchor's project cursor. It returns project seconds, so convert with `project.tempoMap.secondsToBeat(...)` before `addMidiTake`, whose position is project beats.
   * A recorder attached to the playing Workspace clock already carries `take.startBeat`, which `addMidiTake` uses by default.
   */
  takePosition(anchor: TakeAnchor, take: Readonly<{ startTime: number }>, inputLatencySeconds = 0): number {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (this.heldAnchors.has(anchor))
      throw new RangeError("Workspace take anchor was captured while a seek waited for media; capture it after the seek has resumed.");
    const loop = this.anchorLoops.get(anchor);
    if (!loop) return placeTake(anchor, take, inputLatencySeconds);
    // Validates the inputs; a looped take is folded below, so only its own range errors matter here.
    placeTake({ ...anchor, projectTime: Number.MAX_SAFE_INTEGER / 2 }, take, inputLatencySeconds);
    const placed = anchor.projectTime + take.startTime - anchor.audioTime - inputLatencySeconds;
    const length = loop.end - loop.start;
    if (placed >= loop.end) return loop.start + ((placed - loop.end) % length);
    // Input latency can reach back across the wrap the anchor came after.
    if (loop.wrapped && placed < loop.start) return loop.end - ((loop.start - placed) % length || length);
    return placeTake({ ...anchor, projectTime: placed, audioTime: take.startTime }, take, 0);
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const queued = this.commitTail.then(task);
    this.commitTail = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private isCurrentProject(): boolean {
    return untracked(() => this.appliedProject === this.project && this.appliedRevision === this.project.cells.revision.value);
  }

  private recordCurrentProject(): void {
    untracked(() => {
      this.appliedProject = this.project;
      this.appliedRevision = this.project.cells.revision.value;
    });
  }

  private reflectProjectEdit(edit: () => void): void {
    const current = this.isCurrentProject();
    const revision = this.appliedRevision;
    this.applyingOwnEdit = true;
    try {
      untracked(edit);
    } finally {
      this.applyingOwnEdit = false;
      if (current && untracked(() => this.project === this.appliedProject && this.project.cells.revision.value === revision + 1)) {
        this.recordCurrentProject();
      } else if (!this.isCurrentProject()) {
        this.scheduleProjectEdit();
      }
    }
  }

  private scheduleProjectEdit(): void {
    if (this.disposed) return;
    // An application that waits for a plug-in to load does not hold up a mute or a fader.
    if (this.automaticApply) return untracked(() => this.mixer.applyMixer());
    this.automaticApply = this.serialize(async () => {
      try {
        if (!this.disposed && !this.isCurrentProject()) await this.applyProjectEdit(() => this.applyLight());
      } catch {
        // The caller can observe cells.error or await flush() for the cause.
      } finally {
        this.automaticApply = undefined;
        if (!this.disposed && !this.isCurrentProject()) this.scheduleProjectEdit();
      }
    });
  }

  private async applyProjectEdit(apply: () => Promise<void>): Promise<void> {
    try {
      await apply();
      this.failedApplication = undefined;
      // A track that is still missing stays reported after other edits have applied.
      const [missing] = this.unbuilt.values();
      this.applicationError.value = missing ? messageOf(missing.cause) : null;
    } catch (cause) {
      if (!this.disposed) {
        this.failedApplication = { cause };
        this.applicationError.value = messageOf(cause);
      }
      throw cause;
    }
  }

  /** Wait for queued Project edits, including an explicitly requested rebuild; it resolves when all pending automatic application has finished and rejects with the latest failure. `checkpoint()` (and so `saveWorkspace()` and `saveWorkspaceTo()`) and `exportAudioFallbackTo` wait for pending application first (not for a plug-in that still loads, except to render), but do not reject because of an earlier failure: `Project` is the document. After `dispose()` the watcher is disposed, pending applications are dropped, and `flush()` resolves without error. Use it when the caller must wait for application, such as before inspecting a new bus node or triggering a newly added clip. It also waits for the pitch-preserving render of a clip whose warp was turned off; `play()` does not, and the clip changes over when its render is ready. It rejects with the failed edit's cause; `cells.error` shows application errors. */
  async flush(
    options: {
      /** `false`: do not wait for what still loads or renders, the plug-ins of a new track and the render of a clip whose warp was turned off, as `play()` does not. Default `true`. */
      loading?: boolean;
    } = {},
  ): Promise<void> {
    const loading = options.loading ?? true;
    await this.settleEdits(loading);
    if (loading) {
      await this.pitchRenders.settled();
      await this.settleEdits();
    }
    this.assertBuilt();
  }

  /** `flush()` without the wait for pitch renders; with `loading` false also without the wait for new tracks whose plug-ins still load. */
  private async settleEdits(loading = true): Promise<void> {
    for (;;) {
      const tail = this.commitTail;
      await tail;
      if (loading && this.building.size) await Promise.all([...this.building.values()].map(({ done }) => done));
      else if (tail === this.commitTail) break;
    }
    if (!this.disposed && this.failedApplication) throw this.failedApplication.cause;
  }

  /**
   * Wait for queued edits, then report what playback does with `version`: `"applied"` is live, `"failed"` could not all be applied (see `cells.error`; a new track that cannot be built
   * is left out and the rest of the edit applies; it is tried again when the track changes), `"needs-sync"` waits for another `sync()` after one that failed, and `"superseded"` means the Project has since moved to another version.
   */
  async editStatus(version: ProjectVersion): Promise<PlaybackEditStatus> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    let failed = false;
    try {
      await this.settleEdits();
      this.assertBuilt();
    } catch {
      failed = true;
    }
    return untracked(() => {
      if (this.project.cells.version.value !== version) return "superseded";
      if (this.topologyPending.value) return "needs-sync";
      return failed ? "failed" : "applied";
    });
  }

  /** Rebuild every track and device from the Project: stops playback, reloads, seeks back to the previous position and clears `cells.needsSync`. Edits, added and removed tracks included, apply without it: call it after a `sync()` that failed or to load again a plug-in that was missing. A failure rejects, leaves no tracks and sets `cells.needsSync`. */
  sync(): Promise<void> {
    return this.serialize(() => this.applyProjectEdit(() => this.rebuildTracks()));
  }

  /**
   * Add the WebCLAP plug-in at `bundleUrl` to a track: loads the bundle once to read its CLAP ID, name, vendor and version, then records the device with
   * `project.addDevice` (`bundleUrl` is stored as given) as one Undo step named `Add <name>`, and resolves once the running track has it. Playback does not stop: the plug-in is spliced into the running track.
   * Only after a failed `sync()` (`cells.needsSync`) does it run `sync()` first, which stops playback.
   * `options.pluginId` picks one plug-in of a bundle that holds several.
   * The new plug-in is loaded off to the side and spliced into that track's chain, and the other tracks play on; the edited track may glitch for a moment while its chain is rewired, and an instrument plug-in on a MIDI track plays its notes from then on (the track's `instruments` entry, patch or sampler is used again when its last instrument plug-in goes). An effect plug-in works on the sound the track already has.
   * Undo and Redo of a device step, `project.moveDevice` and `project.removeDevice` inside `project.edit` all apply the same way, and the plug-in's last state goes into the step, so Redo brings it back as it was. Use `project.addWebClapDevice` directly only when the Project is built without a browser (a server, a test) and the identity is known.
   * A bundle that cannot load rejects with its error and leaves the Project unchanged; if the rebuild fails, only this device is removed again (as Undo when nothing was edited since, else as a new edit), and any other edit stays. If the device is gone from the Project when loading ends (Undo, a removal, a replaced song), it rejects with `Workspace device was removed before it finished loading.`
   */
  async addWebClapDevice(trackId: string, bundleUrl: string, options: Readonly<{ pluginId?: string }> = {}): Promise<WebClapDevice> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (!this.project.tracks.some((track) => track.id === trackId)) throw new Error("Workspace device needs an existing track.");
    if (typeof bundleUrl !== "string" || !bundleUrl) throw new Error("Workspace device needs a bundle URL.");
    const host = await WebClapHost.load(this.context, { url: bundleUrl, pluginId: options.pluginId, workletUrl: this.options.workletUrl });
    const { id, name, vendor, version } = host.descriptor;
    const role = pluginRole(host);
    host.dispose();
    if (this.disposed) throw new Error("Workspace is disposed.");
    const project = this.project;
    const device = project.edit(`Add ${name}`, () =>
      project.addDevice(trackId, { kind: "webclap", pluginId: id, name, vendor, version, bundleUrl, ...(role ? { role } : {}) }),
    );
    const added = untracked(() => project.cells.version.value);
    const present = () =>
      !this.disposed && this.project === project && project.tracks.some((track) => track.devices.some((item) => item.id === device.id));
    try {
      // After a failed sync() only another one builds the tracks; otherwise the device goes into the running track.
      if (untracked(() => this.topologyPending.value)) await this.sync();
      else await this.settleEdits(false);
      // The plug-ins of its own track count; one that loads on another track does not.
      for (let build = this.building.get(trackId); build; build = this.building.get(trackId)) {
        await build.done;
        await this.settleEdits(false);
      }
      const missing = this.unbuilt.get(trackId);
      if (missing) throw missing.cause;
    } catch (error) {
      if (present()) {
        // Undo only while nothing else has been edited since; otherwise take out just this device, so another edit stays.
        if (untracked(() => project.cells.version.value) === added && project.cells.history.value.undo === `Add ${name}`) project.undo();
        else project.edit(`Remove ${name}`, () => project.removeDevice(device.id));
        await this.settleEdits().catch(() => undefined);
      }
      throw error;
    }
    if (!present()) throw new Error("Workspace device was removed before it finished loading.");
    // The stored device now carries the parameter table the running plug-in reported.
    return project.tracks.flatMap((track) => track.devices).find((item) => item.id === device.id) ?? device;
  }

  /**
   * File > New and File > Open in place: replace the song with a `.dawproject` file (bytes, Blob or File) or with a `Project` you made (an empty or in-memory song), and keep this
   * Workspace, its `cells`, `loop` and every subscription. Everything is loaded off to the side first (a file is read; devices, plug-in states and instruments are loaded), so a bad file or
   * song rejects with the error `openWorkspace` or `Workspace.create` would throw and the current song plays on untouched until the new one is ready.
   * On success playback stops at 0, `project` becomes the new Project, `cells.warnings` hold the new file's, `cells.needsSync` and `cells.error` clear, `cells.session` is rebuilt and the loop is cleared (region off: its beats belong to the old song).
   * `options` entries replace the workspace's own for this song and later syncs.
   * Ownership: a song read from a file belongs to this Workspace. A `Project` you pass belongs to you, as with `Workspace.create`, unless `options.ownsProject` is true, and then the Workspace
   * takes it over once the call succeeds and disposes it when it is replaced or the Workspace is disposed. A call that rejects leaves your `Project` alone, whatever `ownsProject` says.
   * The Workspace disposes the Project it replaces only if it owned it. Passing the Project already open throws; call `sync()` to rebuild it.
   * Edits made to the new `Project` while it loads, added and removed tracks included, are applied after the swap.
   * `loop.cells.region` becomes `null` and `loop.cells.enabled` `false`, and a Loop button bound to those cells follows; call `play()` again for the new song. `cells`, `loop`, `player` and `output` are the same objects, so effects and subscriptions that read `workspace.project` or `workspace.cells.*` keep firing.
   * Anything derived from the old Project (track IDs, clip IDs, a mixer UI keyed by track ID, an undo history) belongs to the old song and must be rebuilt from `workspace.project` inside an effect.
   */
  async open(source: WorkspaceSource | Project, options: WorkspaceOpenOptions = {}): Promise<void> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (source instanceof Project) {
      if (source === untracked(() => this.project))
        throw new Error("Workspace open needs a Project other than the one already open; call sync() to rebuild it.");
      return this.serialize(() => this.swapSong({ project: source, warnings: [] }, options, options.ownsProject === true, false));
    }
    const parse = songParser();
    if (!parse) throw new Error("Workspace open needs the @audiorective/daw root entry: import it once so the file reader is registered.");
    const opened = await parse(source, this.context);
    return this.serialize(() => this.swapSong(opened, options, true, true));
  }

  private async swapSong(
    opened: Readonly<{ project: Project; warnings: readonly string[] }>,
    options: WorkspaceOpenOptions,
    owns: boolean,
    /** A song this call read from a file is nobody else's: a failure disposes it. A `Project` the caller passed is theirs again. */
    disposeOnFailure: boolean,
  ): Promise<void> {
    const project = opened.project;
    const warnings: WorkspaceWarning[] = [...opened.warnings, ...(options.warnings ?? [])].map((message) => makeWarning(message, "file.read"));
    const { warnings: _creationWarnings, ownsProject: _ownership, ...given } = options;
    assertUniqueEffects(options.effects);
    assertUniqueGenerators(options.generators);
    const stage: TrackStage = {
      project,
      options: { ...this.options, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) },
      warn: (message, code) => void warnings.push(makeWarning(message, code)),
      loaded: new Map(),
    };
    const built = new Map<string, TrackRuntime>();
    let builtRevision = 0;
    try {
      await renderOpenedStretches(project, stage.options, stage.warn, () => this.disposed);
      // What the tracks below are built from: an edit after this point is applied once the song is swapped in.
      builtRevision = untracked(() => project.cells.revision.value);
      for (const track of project.tracks) {
        const runtime = await this.createTrack(track, stage);
        built.set(track.id, runtime);
        if (this.disposed) throw new Error("Workspace is disposed.");
      }
    } catch (error) {
      for (const runtime of built.values()) this.disposeTrack(runtime);
      if (disposeOnFailure) project.dispose();
      throw error;
    }
    // Everything is ready: no await from here, so the swap is one step.
    this.stop();
    this.audition.stop();
    this.stretch.abortAll();
    const old = this.ownedProject;
    batch(() => {
      this.disposeTracks();
      for (const [id, runtime] of built) this.tracks.set(id, runtime);
      this.options = stage.options;
      for (const [id, urls] of stage.loaded) {
        if (!this.loadedBundles.has(id)) this.loadedBundles.set(id, new Set());
        for (const url of urls) this.loadedBundles.get(id)!.add(url);
      }
      this.ownedProject = owns ? project : undefined;
      this.projectSource.value = project;
      this.appliedProject = project;
      this.appliedRevision = builtRevision;
      this.activeTempoMap = project.tempoMap;
      this.syncMeter(project);
      // A track the Project gained while this loaded has no runtime yet: routing wires the ones built, and the edit applied after the swap reports the rest.
      const wired = (id: string | null) => id === null || built.has(id);
      this.mixer.applyRouting(
        project.tracks.filter(({ id, routing }) => built.has(id) && wired(routing.outputBusId) && routing.sends.every(({ busId }) => wired(busId))),
      );
      this.mixer.applySidechains(project.tracks);
      this.refreshLanes();
      this.mixer.applyMixer();
      this.sessionRevision.value++;
      this.sessionClipEdits.value++;
      this.pitchFilterCell.value = noPitchFilters;
      this.bindNotes();
      this.loop.setRegion(null);
      this.seek(0);
      this.stop();
      this.commitWarnings(warnings);
      this.mixer.applyLatency();
      this.mediaError.value = null;
      this.applicationError.value = null;
      this.failedApplication = undefined;
      this.rebuildFailure = undefined;
      this.topologyPending.value = false;
    });
    old?.dispose();
    if (!this.isCurrentProject()) this.scheduleProjectEdit();
  }

  /**
   * Gives the clock the Project's time signatures, so every bar it counts (quantized launches, "1m" lengths, `transport.bars`, `transport.clicks`, the song clock's bar pulse) follows the meter map.
   * Returns whether the clock's bar lines changed within the next few seconds of the playhead (always when the whole song's signatures changed before the playhead), so the caller knows whether queued
   * bar-aligned events are stale.
   */
  private syncMeter(project: Project): boolean {
    const [numerator, denominator] = project.signature;
    const changes = project.meterMap.changes;
    const before = untracked(() => ({ meter: this.clock.meter.value, changes: this.clock.meterChanges.value }));
    if (before.meter[0] === numerator && before.meter[1] === denominator && before.changes === changes) return false;
    batch(() => {
      if (before.meter[0] !== numerator || before.meter[1] !== denominator) this.clock.meter.value = [numerator, denominator];
      if (before.changes !== changes) this.clock.meterChanges.value = changes;
    });
    // The first beat where the two maps differ: the starting signature, or the first change that is not in both.
    let first = before.meter[0] !== numerator || before.meter[1] !== denominator ? 0 : Infinity;
    for (let i = 0; first > 0 && i < Math.max(before.changes.length, changes.length); i++) {
      const a = before.changes[i];
      const b = changes[i];
      if (a && b && a.beat === b.beat && a.numerator === b.numerator && a.denominator === b.denominator) continue;
      first = Math.min(a?.beat ?? Infinity, b?.beat ?? Infinity);
      break;
    }
    if (this.clock.state.value !== "playing") return true;
    if (this.fold.region) return true;
    const reach = this.timeline.timeToBeat(this.context.currentTime + this.clock.lookAhead.value + 0.1);
    return first <= reach;
  }

  private async rebuildTracks(position = this.position): Promise<void> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    this.recordCurrentProject();
    this.audition.stopStale();
    // The MIDI tracks' instruments are about to be replaced: a range audition playing them ends while the old ones can still stop their notes.
    this.audition.stopForRebuild();
    this.stop();
    this.activeTempoMap = this.project.tempoMap;
    this.syncMeter(this.project);
    await this.captureStates();
    this.disposeTracks();
    try {
      const tracks = this.project.tracks;
      for (const track of tracks) {
        const runtime = await this.createTrack(track);
        if (this.disposed) {
          this.disposeTrack(runtime);
          throw new Error("Workspace is disposed.");
        }
        this.tracks.set(track.id, runtime);
      }
      if (this.project.tracks !== tracks) return await this.rebuildTracks(position);
      this.mixer.applyRouting(tracks);
      this.mixer.applySidechains(tracks);
      this.refreshLanes();
      this.mixer.applyLatency();
      this.mixer.applyMixer();
      this.sessionRevision.value++;
      this.bindNotes();
      this.seek(position);
      this.rebuildFailure = undefined;
      this.topologyPending.value = false;
    } catch (error) {
      this.disposeTracks();
      this.rebuildFailure = { cause: error };
      if (!this.disposed) this.topologyPending.value = true;
      throw error;
    }
  }

  private liveStage(): TrackStage {
    return { project: this.project, options: this.options, warn: (message, code) => this.warn(message, code), loaded: this.loadedBundles };
  }

  /** Load a device's plug-in and restore its state; a bundle that cannot load is a warning and no host. */
  private async loadDeviceHost(device: WebClapDevice, stage: TrackStage): Promise<WebClapHost | undefined> {
    const bundleUrl = stage.options.resolveBundle
      ? await stage.options.resolveBundle(device)
      : importedBundles.get(stage.project)?.has(device.id)
        ? undefined
        : device.bundleUrl;
    if (!bundleUrl) {
      stage.warn(`Device ${device.name} has no WebCLAP bundle.`, "device.no-bundle");
      return undefined;
    }
    let host: WebClapHost | undefined;
    try {
      host = await WebClapHost.load(this.context, { url: bundleUrl, pluginId: device.pluginId, workletUrl: stage.options.workletUrl });
      if (host.descriptor?.id !== device.pluginId) {
        host.dispose();
        stage.warn(`Device ${device.name} has a different CLAP ID in its bundle.`, "device.clap-id-mismatch");
        return undefined;
      }
      if (!stage.loaded.has(device.pluginId)) stage.loaded.set(device.pluginId, new Set());
      stage.loaded.get(device.pluginId)!.add(bundleUrl);
      if (device.state.length) await host.loadState(device.state);
      this.reconcileParameters(stage.project, device, host);
      const role = pluginRole(host);
      if (role && role !== device.role) this.capture(stage.project, () => captureDeviceRole(stage.project, device.id, role));
      return host;
    } catch (error) {
      host?.dispose();
      stage.warn(`Device ${device.name} could not load: ${String(error)}`, "device.load-failed");
      return undefined;
    }
  }

  /**
   * The parameter table of a loaded plug-in against what the plug-in reports. The table is the authority: its values are written into the plug-in (after its state loaded, so a table
   * wins over the values inside the state bytes). A table that is empty or describes other parameters (a new plug-in version, a state replaced with `setDeviceState`) is made again
   * from the plug-in's report, keeping the values it already had for parameters that still exist, and stored in the Project without an Undo step.
   */
  private reconcileParameters(project: Project, device: WebClapDevice, host: WebClapHost): void {
    const infos = host.parameterInfo;
    const stored = device.parameters;
    const same =
      stored.length === infos.length &&
      !stored.some((record) => record.normalized) &&
      infos.every((info, index) => {
        const record = stored[index];
        return (
          record.id === String(info.id) &&
          record.name === info.name &&
          record.min === info.min &&
          record.max === info.max &&
          record.default === info.defaultValue &&
          record.step === info.step
        );
      });
    const table = same ? stored : hostTable(host, stored);
    for (const record of table) {
      const param = host.param(record.id);
      if (param && param.value !== record.value) param.value = record.value;
    }
    if (!same) this.captureTable(project, device.id, table);
  }

  /** Stores a parameter table in the Project as a capture (no Undo step, no new version). A table the Project cannot hold (a name with characters XML cannot carry) stays out. */
  private captureTable(project: Project, deviceId: string, table: readonly DeviceParameterRecord[]): void {
    const store = () => {
      try {
        captureDeviceParameters(project, deviceId, table);
      } catch (error) {
        this.warn(`Device parameters of ${deviceId} could not be stored: ${String(error)}`, "device.state-not-stored");
      }
    };
    this.capture(project, store);
  }

  /** Writes what a plug-in reports into the Project; the running tracks already have it. */
  private capture(project: Project, store: () => void): void {
    if (project === this.project) this.reflectProjectEdit(store);
    else store();
  }

  /** Starts keeping a live device's parameter table equal to what its plug-in reports. */
  private linkDevice(runtime: TrackRuntime, project: Project, deviceId: string, host: WebClapHost): void {
    runtime.links.get(deviceId)?.dispose();
    runtime.links.set(
      deviceId,
      new DeviceParameterLink(host, (moved) => {
        if (this.disposed) return;
        const device = project.tracks.flatMap((track) => track.devices).find((item) => item.id === deviceId);
        if (!device) return;
        const table = device.parameters.map((record) => {
          // The song's own value of a parameter that a lane drives is not what the plug-in holds.
          const value = runtime.automated.has(laneId(deviceId, record.id)) ? undefined : moved.get(record.id);
          return value === undefined || value < record.min || value > record.max ? record : { ...record, value };
        });
        this.captureTable(project, deviceId, table);
      }),
    );
  }

  /** Writes the song's parameter values into every running plug-in that does not hold them yet; a parameter edit, Undo or Redo reaches the sound here without a rebuild. */
  private applyDeviceParameters(tracks: readonly ProjectTrack[]): void {
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id);
      if (runtime)
        for (const device of track.devices)
          runtime.links.get(device.id)?.apply(device.parameters, false, (id) => runtime.automated.has(laneId(device.id, id)));
    }
  }

  /**
   * Connect the track input through its devices into the effects, behind a gate of its own. With `fade` (a live change) the previous chain stays connected
   * while the new gate fades in and the old one out over `chainFadeSeconds`; the old edges are removed afterwards. A device in both chains crosses from its old
   * source to its new one in the same time, so it never gets the sound twice. Devices that change places would feed each other while both chains are connected,
   * so then the old chain fades out before the new one is connected. The `leaving` devices are disposed when the old chain is gone.
   */
  private wireDevices(
    runtime: TrackRuntime,
    fade = false,
    widths?: { before: 1 | 2 | undefined; after: 1 | 2 | undefined },
    leaving: readonly WebClapHost[] = [],
  ): void {
    runtime.chain?.settle?.();
    const old = runtime.chain;
    const live = fade && !!old;
    const hosts = [...runtime.hosts.values()];
    const stay = hosts.map((host) => host.input).filter((input) => old?.feeds.has(input));
    const placed = [...(old?.feeds.keys() ?? [])].filter((input) => stay.includes(input));
    const moved = live && stay.some((input, index) => input !== placed[index]);
    const gate = this.context.createGain();
    const edges: Array<readonly [AudioNode, AudioNode]> = [];
    const feeds = new Map<AudioNode, { from: AudioNode; gain: GainNode }>();
    const crossing: Array<readonly [GainNode, GainNode]> = [];
    let previous: AudioNode = runtime.input;
    for (const host of hosts) {
      const before = old?.feeds.get(host.input);
      const gain = before?.from === previous ? before.gain : this.context.createGain();
      if (live && before && gain !== before.gain) {
        gain.gain.value = 0;
        crossing.push([before.gain, gain]);
      }
      feeds.set(host.input, { from: previous, gain });
      edges.push([previous, gain], [gain, host.input]);
      previous = host.output;
    }
    edges.push([previous, gate]);
    const connect = () => edges.forEach(([from, to]) => from.connect(to));
    if (!moved) connect();
    const chain: NonNullable<TrackRuntime["chain"]> = { gate, edges, feeds, ...(live ? { changing: moved ? "order" : "cross" } : {}) };
    runtime.chain = chain;
    // A live change connects the new chain silent; the gate fades in when the crossfade begins.
    if (live) gate.gain.value = 0;
    // The channel pans a mono input with the mono law and a stereo one with the stereo law, and follows the widest connection, so connecting a stereo chain
    // to a mono track would step its level in whatever render quantum the edit lands in. A track that changes width crosses between two ways into the strip
    // (`WidthPath`) with scheduled gains instead, so no graph edit is ever heard.
    const flip = fade && !!old && !!widths && !!widths.before && !!widths.after && widths.before !== widths.after;
    const path = flip ? this.widthPathOf(runtime) : undefined;
    const handled = path && !path.busy;
    // From mono to stereo the strip's own input is held mono while the stereo chain connects (its signal is mono, so nothing changes).
    if (handled && widths?.after === 2 && path.mode === "natural") path.pinInput(true);
    gate.connect(runtime.effects.input);
    if (!old) return;
    const keep = (edge: readonly [AudioNode, AudioNode]) => edges.some(([from, to]) => from === edge[0] && to === edge[1]);
    const release = () => {
      for (const edge of old.edges)
        if (!keep(edge)) {
          try {
            edge[0].disconnect(edge[1]);
          } catch {
            // already disconnected
          }
        }
      old.gate.disconnect();
      for (const host of leaving) host.dispose();
    };
    const done = () => (chain.changing = undefined);
    if (!fade) return release();
    const ramp = ({ gain }: GainNode, from: number, to: number, at: number) => {
      gain.cancelScheduledValues(at);
      gain.setValueAtTime(from, at);
      gain.linearRampToValueAtTime(to, at + chainFadeSeconds);
    };
    const crossfade = () => {
      // Re-read the clock right before scheduling, so a slow main thread moves the start forward instead of putting events in the past.
      const at = this.context.currentTime + chainLead;
      for (const [out, into] of [[old.gate, gate] as const, ...crossing]) {
        ramp(into, 0, 1, at);
        ramp(out, out.gain.value, 0, at);
      }
      return at;
    };
    const settle = (work: () => void) => this.afterAudio(chainLead + chainFadeSeconds + 0.04, work);
    if (moved) {
      chain.settle = () => {
        if (!chain.settle) return;
        chain.settle = undefined;
        release();
        if (this.disposed || this.tracks.get(runtime.id) !== runtime) return;
        connect();
        const at = this.context.currentTime + chainLead;
        for (const into of [gate, ...crossing.map(([, gain]) => gain)])
          if (this.context.state === "running") ramp(into, 0, 1, at);
          else into.gain.value = 1;
        settle(done);
      };
      // Nothing sounds while the audio clock stands still, and a fade would wait for it and take the start of the song.
      if (this.context.state !== "running") return chain.settle();
      const at = this.context.currentTime + chainLead;
      for (const out of [old.gate, ...crossing.map(([gain]) => gain)]) ramp(out, out.gain.value, 0, at);
      settle(() => chain.settle?.());
      return;
    }
    if (!handled) {
      crossfade();
      settle(() => {
        release();
        done();
      });
    } else if (widths?.after === 2) {
      // Mono to stereo: the sound moves to the stereo path while the chains cross; the strip's own input is let go once it is silent.
      path.busy = true;
      path.toStereo(crossfade(), chainFadeSeconds);
      settle(() => {
        release();
        path.pinInput(false);
        path.busy = false;
        done();
      });
    } else {
      // Stereo to mono: first the sound moves to the stereo path (the same law, so nothing changes), then the strip's own input is made mono while silent,
      // and the chains cross as the sound moves back to it.
      path.busy = true;
      const back = () => {
        path.pinInput(true);
        path.toNatural(crossfade(), chainFadeSeconds);
        settle(() => {
          release();
          path.busy = false;
          done();
          // The old stereo chain's edges may leave a render quantum after `release`; the strip's input stays mono, which is what it carries, until they are gone.
          this.afterAudio(0.06, () => {
            if (!path.busy && path.mode === "natural") path.pinInput(false);
          });
        });
      };
      if (path.mode === "natural") {
        path.toStereo(this.context.currentTime + chainLead, chainFadeSeconds);
        settle(back);
      } else back();
    }
  }

  /**
   * Resolves when the change of the track's chain that is under way has ended, so the next one starts from a chain at rest: half-faded gains would
   * jump. It takes about 0.2 s at most. A clock that stands still ends no fade, so that is not waited for.
   */
  private async chainAtRest(runtime: TrackRuntime): Promise<void> {
    const until = performance.now() + 1000;
    while (runtime.chain?.changing && this.context.state === "running" && !this.disposed && performance.now() < until)
      await new Promise<void>((resolve) => this.later(10, resolve));
  }

  /**
   * How many channels reach the track's strip: 2 when a plug-in or an effect is on the track, otherwise the width of its sources. An audio track's
   * is read from its clips; any other track's (an instrument sound, a bus) was measured in the graph (`runtime.sourceWidth`, undefined until it has been).
   */
  private channelWidth(runtime: TrackRuntime, track: ProjectTrack): 1 | 2 | undefined {
    if (runtime.hosts.size > 0 || runtime.effects.effects.length > 0) return 2;
    // Not measured (nothing was sounding): taken as mono, which is inaudible to get wrong while nothing sounds and is what the plain strip does today.
    if (track.kind !== "audio") return runtime.sourceWidth ?? 1;
    return track.clips.some((clip) => clip.kind === "audio" && audioChannelCount(clip) > 1) ? 2 : 1;
  }

  /** The track's stereo path, built on first use; undefined when this context cannot build it (the switch then plays the plain crossfade). */
  private widthPathOf(runtime: TrackRuntime): WidthPath | undefined {
    try {
      return (runtime.widthPath ??= new WidthPath(this.context, runtime.automationGain, runtime.channel));
    } catch {
      return undefined;
    }
  }

  /** Run `work` once the audio clock has advanced `seconds`: a fade is measured on that clock, which falls behind the wall clock when the machine is busy. */
  private afterAudio(seconds: number, work: () => void): void {
    const until = this.context.currentTime + seconds;
    const poll = () => {
      if (this.disposed || this.context.currentTime >= until) work();
      else this.later(10, poll);
    };
    this.later(10, poll);
  }

  /** Run `work` after `ms`, or at once when the Workspace is disposed first, so nothing waits on a timer that will never matter. */
  private later(ms: number, work: () => void): () => void {
    const run = () => {
      this.pending.delete(run);
      clearTimeout(timer);
      work();
    };
    const timer = setTimeout(run, ms);
    this.pending.add(run);
    return run;
  }

  /**
   * Where a MIDI track plays: its first loaded instrument plug-in; else, when it has none, its `instruments` entry; else its patch; else its saved sampler (`track.sampler`).
   * Those three play into the track's input, so their sound passes the effect plug-ins, and a change of the chain does not interrupt them.
   * A sampler built from `instruments` is kept once built; one built from the saved sampler is rebuilt when the track's sampler changes.
   */
  private pointMidi(runtime: TrackRuntime, track: ProjectTrack, instruments: WorkspaceOptions["instruments"], fade = false): void {
    // A sampler or patch that goes keeps sounding into the old chain's gate while it fades out.
    const drop = (sound: { dispose(): void }) =>
      fade ? this.afterAudio(chainLead + chainFadeSeconds + 0.03, () => sound.dispose()) : sound.dispose();
    const release = () => {
      if (runtime.sampler) {
        runtime.midi?.allNotesOff();
        drop(runtime.sampler);
        runtime.sampler = undefined;
      }
      if (runtime.patch) {
        runtime.midi?.allNotesOff();
        drop(runtime.patch);
        runtime.patch = undefined;
      }
    };
    if (track.kind !== "midi") return;
    const playing = track.devices.filter((device) => {
      const host = runtime.hosts.get(device.id);
      return ((host && pluginRole(host)) ?? device.role) !== "effect";
    });
    const plugged = playing.length > 0;
    const first = playing.map((device) => runtime.hosts.get(device.id)).find((host) => host !== undefined);
    if (first) {
      release();
      runtime.midi = first;
      return;
    }
    if (runtime.midi && !runtime.sampler && !runtime.patch) runtime.midi = undefined;
    const instrument = plugged ? undefined : typeof instruments === "function" ? instruments(track) : instruments?.[track.id];
    const patched = instrument || plugged ? undefined : (track.patch ?? undefined);
    const stored = instrument || patched || plugged ? undefined : (track.sampler ?? undefined);
    if (!instrument && !patched && !stored) {
      if (runtime.sampler || runtime.patch) {
        release();
        runtime.midi = undefined;
      }
      return;
    }
    if (instrument) {
      if (runtime.sampler && !(runtime.sampler instanceof StoredSampler)) return;
      release();
      const sampler = new Sampler(this.context, instrument);
      sampler.connect(runtime.input);
      runtime.sampler = sampler;
      runtime.midi = new SamplerSink(sampler, this.context);
      return;
    }
    if (patched) {
      if (runtime.patch && runtime.patchVoices === patched.voices) return;
      release();
      const built = new PatchInstrument(this.context, runtime.input, {
        catalog: this.catalogOf(this.options.modules),
        patch: patched.patch,
        voices: patched.voices,
        apply: (edit, next) => this.patchHost(track.id, () => true, this.liveStage()).edit(undefined, edit, next),
      });
      built.rack.modules.value.forEach((module) => (module.activeVoices = patched.voices));
      runtime.patch = built;
      runtime.patchVoices = patched.voices;
      runtime.midi = built.sink;
      return;
    }
    if (runtime.sampler instanceof StoredSampler && runtime.sampler.source === stored) return;
    release();
    const built = new StoredSampler(this.context, stored!);
    built.output.connect(runtime.input);
    runtime.sampler = built;
    runtime.midi = built;
  }

  /** What a track's racks build from and where their edits go: the song's Undo, as one step per edit of the patch. */
  private patchHost(trackId: string, live: () => boolean, stage: TrackStage): PatchHost {
    const workspace = this;
    return {
      get catalog() {
        return workspace.catalogOf((live() ? workspace.options : stage.options).modules);
      },
      edit: (slotId, edit, next) => {
        if (!live()) return "The song is still opening; edit its patch once it is open.";
        try {
          const project = this.project;
          project.edit(describeRackEdit(edit), () => project.editPatch({ trackId, slotId }, next));
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
    };
  }

  /** What a track's modulators build from and where their edits go: the song's Undo, as one step per edit. */
  private modulationHost(trackId: string, live: () => boolean, stage: TrackStage): ModulationHost {
    const workspace = this;
    return {
      get catalog() {
        return workspace.catalogOf((live() ? workspace.options : stage.options).modules);
      },
      edit: (edit, next) => {
        if (!live()) return "The song is still opening; edit its modulators once it is open.";
        try {
          const project = this.project;
          project.edit(describeModulationEdit(edit), () => project.editModulation(trackId, next));
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
    };
  }

  private async createTrack(track: ProjectTrack, stage: TrackStage = this.liveStage()): Promise<TrackRuntime> {
    const automationGain = this.context.createGain();
    let strip: MixerStrip | undefined;
    let chain: TrackEffects | undefined;
    // Until the runtime joins `this.tracks` the effects answers to the stage it is built for; afterwards to the Workspace.
    const live = () => this.tracks.get(track.id)?.effects === chain;
    const modules = this.loadModules(track, stage.options);
    if (modules) await modules;
    const host: CustomSlotHost = {
      rack: this.patchHost(track.id, live, stage),
      modulation: this.modulationHost(track.id, live, stage),
      definition: (id) => (live() ? this.options : stage.options).effects?.find((definition) => definition.id === id),
      warn: (slotId, effectId, problem) => {
        const name = (live() ? this.project : stage.project).tracks.find((item) => item.id === track.id)?.name ?? track.name;
        (live() ? (message: string, code: WorkspaceWarningCode) => this.warn(message, code) : stage.warn)(
          effectInsertWarning(name, slotId, effectId, problem),
          "effect.insert-dry",
        );
      },
    };
    try {
      strip = this.mixer.createStrip(track.id, automationGain, track);
      if (effectsNeedPrepare(track.effects)) {
        // A custom insert may build asynchronously, and a compressor or limiter waits for its worklet: build them first so the settings go in as one synchronous step.
        chain = new TrackEffects(this.context, [], [], host);
        await chain.prepare(track.effects);
        chain.setPreset({ effects: track.effects, macros: track.effectMacros });
        chain.setModulation(track.modulation);
      } else chain = new TrackEffects(this.context, track.effects, track.effectMacros, host, track.modulation);
    } catch (error) {
      // Nothing is registered yet, so release whatever was built before the failure.
      chain?.dispose();
      automationGain.disconnect();
      if (strip) this.mixer.releaseStrip(strip);
      throw error;
    }
    // The track's own input: whatever feeds the track connects here, and the devices are spliced in behind it.
    const input = this.context.createGain();
    const runtime: TrackRuntime = {
      id: track.id,
      kind: track.kind,
      clips: track.clips,
      controllerLanes: track.controllerLanes,
      tuning: track.tuning ?? untracked(() => this.project.tuning),
      savedSampler: track.sampler,
      patchVoices: track.patch?.voices ?? 0,
      deviceKeys: deviceKeys(track),
      deviceStates: new Map(track.devices.map((device) => [device.id, device.state])),
      links: new Map(),
      channel: strip.channel,
      automationGain,
      effects: chain!,
      effectSettings: track.effects,
      macroSettings: track.effectMacros,
      modulationSettings: track.modulation,
      sendName: strip.sendName,
      sends: new Map(),
      lanes: new Map(),
      automated: new Set(),
      input,
      hosts: new Map(),
    };
    if (track.kind === "midi") {
      runtime.generator = new GeneratorPlayback(track.id, this.generatorHost);
      runtime.generator.changed(track);
      runtime.generator.check(stage.warn, track, stage.options.generators);
    }
    try {
      runtime.effects.output.connect(automationGain);
      for (const device of track.devices) {
        const host = await this.loadDeviceHost(device, stage);
        if (host) {
          runtime.hosts.set(device.id, host);
          this.linkDevice(runtime, stage.project, device.id, host);
        }
      }
      this.wireDevices(runtime);
      this.pointMidi(runtime, track, stage.options.instruments);
      this.watchLatency(track.id, runtime);
      this.mixer.connectReceive(strip, runtime.input);
      if (track.kind !== "bus") runtime.session = new AudioTrackSession(this.context, runtime.input);
      this.updateAutomation(runtime, track);
      this.releaseLanes(runtime, track);
      this.updateLanes(runtime, track);
      return runtime;
    } catch (error) {
      this.disposeTrack(runtime);
      throw error;
    }
  }

  /**
   * Make a live track's chain match `track.devices` without stopping anything: devices that went are disposed (their last state is kept for Redo),
   * new ones are loaded off to the side, then the new chain is wired in one synchronous step behind a gate that fades in over the old chain's (25 ms), and the old
   * devices are disposed after the fade. A device that leaves still sounds during the fade, except its held notes, which end at the swap.
   */
  private async applyDevices(project: Project, track: ProjectTrack, runtime: TrackRuntime): Promise<void> {
    const keys = deviceKeys(track);
    const before = new Map(runtime.deviceKeys.map((key) => [key.slice(0, key.indexOf("\u0000")), key] as const));
    const stays = new Set(track.devices.filter((device, index) => before.get(device.id) === keys[index]).map((device) => device.id));
    const leaving = [...runtime.hosts].filter(([id]) => !stays.has(id));
    // A device the Project no longer has keeps its last state in the history steps that can bring it back.
    for (const [id, host] of leaving) {
      if (track.devices.some((device) => device.id === id)) continue;
      try {
        const state = await host.saveState();
        if (!this.disposed) captureDeviceState(project, id, state, hostTable(host, []), laneDriven(runtime, id, host));
      } catch {
        // The device then comes back with the state its step recorded.
      }
    }
    const loaded = new Map<string, WebClapHost>();
    for (const device of track.devices) {
      if (stays.has(device.id)) continue;
      const host = await this.loadDeviceHost(device, this.liveStage());
      if (host) loaded.set(device.id, host);
    }
    if (this.disposed) {
      for (const host of loaded.values()) host.dispose();
      return;
    }
    await this.chainAtRest(runtime);
    // A track whose sources the project does not describe (an instrument sound, a bus) is asked what it carries before the swap, while the old chain still plays.
    // The input of a built-in instrument's track holds that sound alone, also in front of effect plug-ins.
    if (track.kind !== "audio" && (runtime.hosts.size === 0 || runtime.sampler || runtime.patch)) {
      const measured = await probeWidth(this.context, runtime.sampler?.output ?? runtime.input);
      if (measured) runtime.sourceWidth = measured;
    }
    if (this.disposed) {
      for (const host of loaded.values()) host.dispose();
      return;
    }
    // From here no await: the swap is one step.
    const midi = runtime.midi;
    const fade = !isOfflineContext(this.context);
    const widthBefore = this.channelWidth(runtime, track);
    for (const [id, host] of leaving) {
      host.allNotesOff();
      runtime.links.get(id)?.dispose();
      runtime.links.delete(id);
      runtime.hosts.delete(id);
      runtime.deviceStates.delete(id);
    }
    const hosts = new Map<string, WebClapHost>();
    for (const device of track.devices) {
      const host = loaded.get(device.id) ?? runtime.hosts.get(device.id);
      if (!host) continue;
      hosts.set(device.id, host);
      if (loaded.has(device.id)) {
        runtime.deviceStates.set(device.id, device.state);
        this.linkDevice(runtime, project, device.id, host);
      }
    }
    runtime.hosts = hosts;
    runtime.deviceKeys = keys;
    this.wireDevices(
      runtime,
      fade,
      { before: widthBefore, after: this.channelWidth(runtime, track) },
      leaving.map(([, host]) => host),
    );
    this.pointMidi(runtime, track, this.options.instruments, fade);
    this.watchLatency(track.id, runtime);
    if (runtime.midi !== midi) {
      // The track plays into another device now: sounding notes end, and its Session clips are rebuilt for the new one.
      midi?.allNotesOff();
      const slots = this.sessionLauncher?.tracks[track.id];
      if (slots) for (const clip of slots.clips) if (clip) this.sessionSources.delete(clip);
    }
    if (this.clock.state.value === "playing") void this.clock.refresh();
  }

  /**
   * Apply Project edits in place: the tracks that stay play on, a new track joins at the playhead and a removed one fades out.
   * After a failed `sync()` nothing is applied until the caller runs `sync()` again (`cells.needsSync`).
   */
  private async applyLight(): Promise<void> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    this.recordCurrentProject();
    const project = this.project;
    const tracks = project.tracks;
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id);
      const modules = runtime && this.loadModules(track, this.options);
      if (modules) await modules;
      if (runtime && effectsNeedPrepare(track.effects)) await runtime.effects.prepare(track.effects);
      if (this.disposed) return;
    }
    // A track that came back under its ID with another kind is another track.
    const kinds = new Map(tracks.map(({ id, kind }) => [id, kind]));
    const removed = [...this.tracks].filter(([id, runtime]) => kinds.get(id) !== runtime.kind);
    if (this.rebuildFailure) {
      this.topologyPending.value = true;
      throw this.rebuildFailure.cause;
    }
    // Devices added, removed or moved on a track that stays are spliced into that track's chain; the other tracks play on.
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id);
      if (runtime?.kind !== track.kind) continue;
      const keys = deviceKeys(track);
      if (runtime.deviceKeys.length === keys.length && runtime.deviceKeys.every((key, index) => key === keys[index])) continue;
      await this.applyDevices(project, track, runtime);
      if (this.disposed) return;
    }

    for (const track of tracks) {
      const runtime = this.tracks.get(track.id);
      if (runtime?.kind !== track.kind) continue;
      for (const device of track.devices) {
        if (runtime.deviceStates.get(device.id) === device.state) continue;
        const host = runtime.hosts.get(device.id);
        if (host && device.state.length) await host.loadState(device.state);
        if (this.disposed) return;
        runtime.deviceStates.set(device.id, device.state);
        if (host) {
          // The state brought its own parameter values: the table (or, when the state replaced it, the plug-in's report) decides again.
          this.reconcileParameters(project, device, host);
          runtime.links
            .get(device.id)
            ?.apply(project.tracks.flatMap((item) => item.devices).find((item) => item.id === device.id)?.parameters ?? [], true);
        }
        if (this.project !== project || project.tracks !== tracks) return this.applyLight();
      }
    }
    this.applyDeviceParameters(tracks);

    // Undo of a removal brings a plug-in back as it was last heard.
    for (const [, runtime] of removed) await this.keepDeviceStates(project, runtime);
    for (const id of this.unbuilt.keys()) if (!kinds.has(id)) this.unbuilt.delete(id);
    for (const [id, build] of this.building) {
      const track = tracks.find((item) => item.id === id);
      if (!track || !sameBuild(build.track, track)) this.dropBuild(id);
    }
    const created = new Map<string, TrackRuntime>();
    for (const track of tracks) {
      if (this.disposed) break;
      const { id } = track;
      if (this.tracks.get(id)?.kind === track.kind || this.building.has(id) || this.unbuilt.get(id)?.track === track) continue;
      this.unbuilt.delete(id);
      try {
        const early = await this.earlyBuild(track);
        if (early) created.set(id, early);
        // A plug-in can take seconds to load: the other edits do not wait for it.
        else if (track.devices.length && !isOfflineContext(this.context)) this.buildAside(project, track);
        else created.set(id, await this.createTrack(track));
      } catch (cause) {
        // The song plays on without the track that could not be built.
        this.missing(track, cause);
      }
    }
    if (this.disposed || this.project !== project || project.tracks !== tracks) {
      for (const [id, runtime] of created) this.joining.set(id, runtime);
      if (this.disposed || this.project !== project) this.dropJoining();
      return this.disposed ? undefined : this.applyLight();
    }
    this.dropJoining(kinds);
    // From here no await: the tracks leave and join in one step.
    for (const [id, runtime] of removed) if (this.tracks.get(id) === runtime) this.retireTrack(runtime);
    for (const [id, runtime] of created) this.tracks.set(id, runtime);
    // A parameter may have moved while the plug-in loaded.
    if (created.size) this.applyDeviceParameters(tracks);
    if (created.size || removed.length) this.audition.stopStale();
    this.joinTracks([...created.values()]);
    const present = tracks.filter((track) => this.tracks.has(track.id));
    const position = this.position;
    const tempoChanged = this.activeTempoMap !== project.tempoMap;
    const meterChanged = this.syncMeter(project);
    // A new track enters like new clips on a track that plays: the look-ahead is filled again from the playhead.
    const entered = [...created.values()].some((runtime) => runtime.kind !== "bus");
    let clipsChanged = entered || removed.some(([, runtime]) => runtime.kind !== "bus");
    let refreshClips = entered;
    const invalidatedAudio = new Set<string>();
    const gainEdits = new Map<string, AudioClipGainAutomation | undefined>();
    for (const track of present) {
      const runtime = this.tracks.get(track.id)!;
      if (runtime.clips !== track.clips && track.kind !== "bus") {
        clipsChanged = true;
        refreshClips = this.invalidateClips(runtime, track.clips, invalidatedAudio, gainEdits) || refreshClips;
      }
      runtime.clips = track.clips;
      if (runtime.controllerLanes !== track.controllerLanes) {
        runtime.controllerLanes = track.controllerLanes;
        // The messages already queued came from the old lanes: refill the look-ahead from the new ones.
        refreshClips = true;
      }
      const tuning = track.tuning ?? project.tuning;
      if (runtime.tuning !== tuning) {
        runtime.tuning = tuning;
        // The messages already queued came from the old table, and a sounding note's note-off would name another pitch: end them and refill the look-ahead.
        if (this.clock.state.value === "playing") {
          runtime.midi?.allNotesOff();
          runtime.generator?.reset();
          refreshClips = true;
        }
      }
      if (runtime.generator) {
        runtime.generator.check((message, code) => this.warn(message, code), track);
        const change = runtime.generator.changed(track);
        if (change !== "none" && this.clock.state.value === "playing") {
          if (change === "replaced") {
            // Notes the old generator started have no note-off from the new one: end them, and ask the new one fresh.
            runtime.midi?.allNotesOff();
            runtime.generator.reset();
          } else runtime.generator.invalidate(this.fold.toBeat(this.timeline.timeToBeat(this.context.currentTime)));
          refreshClips = true;
        } else if (change === "replaced") runtime.generator.reset();
      }
      if (runtime.savedSampler !== track.sampler || runtime.patchVoices !== (track.patch?.voices ?? 0)) {
        // The track's saved sampler or patch instrument changed: it plays the new one (unless a device or an `instruments` entry has the track), and what the old one was sounding ends.
        runtime.savedSampler = track.sampler;
        runtime.patchVoices = track.patch?.voices ?? 0;
        const midi = runtime.midi;
        this.pointMidi(runtime, track, this.options.instruments, !isOfflineContext(this.context));
        if (runtime.midi !== midi) {
          midi?.allNotesOff();
          const slots = this.sessionLauncher?.tracks[track.id];
          if (slots) for (const clip of slots.clips) if (clip) this.sessionSources.delete(clip);
          refreshClips = true;
        }
      }
      // A lane that goes lets its parameter take the table value again before the effects writes the new table.
      this.releaseLanes(runtime, track);
      updateEffects(runtime, track);
      this.updatePatch(runtime, track);
      this.updateAutomation(runtime, track);
      this.updateLanes(runtime, track);
    }
    if (clipsChanged) {
      // The clips of the other tracks are what generators follow: the windows that can sound keep their notes, the rest are asked again.
      const generated = [...this.tracks.values()].filter((runtime) => runtime.generator?.active);
      if (generated.length && this.clock.state.value === "playing") {
        const beat = this.fold.toBeat(this.timeline.timeToBeat(this.context.currentTime));
        for (const runtime of generated) runtime.generator!.invalidate(beat);
        refreshClips = true;
      }
    }
    this.mixer.applyRouting(present.map((track) => this.reachable(track)));
    this.mixer.applySidechains(tracks);
    this.refreshLanes();
    this.mixer.applyLatency();
    this.mixer.applyMixer();
    if (clipsChanged) {
      this.audition.stopStale();
      this.scheduler.prune(this.tracks.values());
    }
    // Session slots change without touching the timeline.
    this.reconcileSession();
    // While playing, a tempo edit keeps the playhead's beat and re-times what is scheduled from the next tick, without a stop or a seek; a burst of edits is applied at most once per `tempoCoalesceSeconds`.
    const live = tempoChanged && this.clock.state.value === "playing" && !this.resumingSeek;
    const deferred = live && this.context.currentTime - this.lastTempoRebase < tempoCoalesceSeconds;
    if (deferred) this.deferTempo();
    if (tempoChanged && !live) this.seek(this.keepBeat(position));
    else if (live && !deferred) {
      if (invalidatedAudio.size) this.scheduler.cancelAudio(invalidatedAudio);
      this.rebaseLive(tempoLeadSeconds);
      this.bindNotes();
    } else if (refreshClips) {
      this.scheduler.cancelAudio(invalidatedAudio);
      this.bindNotes();
      void this.clock.refresh();
    }
    if (gainEdits.size) this.scheduler.setGainAutomation(gainEdits);
    if (tempoChanged && !live && refreshClips) this.bindNotes();
    // A signature edit that reaches the look-ahead re-queues what schedulers placed on the old bar lines (a metronome, the song clock's bar pulse).
    if (meterChanged && this.clock.state.value === "playing" && !this.resumingSeek && !refreshClips && !(live && !deferred))
      void this.clock.refresh();
    // A track that left no longer listens to the notes it shared with a linked clip.
    if (removed.length) this.bindNotes();
    this.topologyPending.value = false;
  }

  private missing(track: ProjectTrack, cause: unknown, version = untracked(() => this.project.cells.version.value)): void {
    this.unbuilt.set(track.id, { track, cause, version });
  }

  /** Throws for a new track of the latest edit that could not be built. Later edits have their own outcome; `cells.error` keeps naming the track. */
  private assertBuilt(): void {
    const version = untracked(() => this.project.cells.version.value);
    for (const missing of this.unbuilt.values()) if (missing.version === version) throw missing.cause;
  }

  /** The runtime that was built for `track` before another edit overtook it, when it can still join as it is. */
  private async earlyBuild(track: ProjectTrack): Promise<TrackRuntime | undefined> {
    const early = this.joining.get(track.id);
    if (!early) return;
    this.joining.delete(track.id);
    // An insert that does not load is reported by the build that follows.
    const fits = await this.fitsStill(early, track).catch(() => false);
    if (fits) return early;
    this.disposeTrack(early);
  }

  /** Builds a new track next to the running song; when it is ready, an application of its own lets it join. */
  private buildAside(project: Project, track: ProjectTrack): void {
    const { id } = track;
    const version = untracked(() => project.cells.version.value);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => (finish = resolve));
    const build: AsideBuild = { track, done, finish };
    const warnings: WorkspaceWarning[] = [];
    const land = (arrive: () => void): boolean => {
      if (this.building.get(id) !== build) return false;
      arrive();
      if (warnings.length) this.commitWarnings([...untracked(() => this.warningStore.value), ...warnings]);
      this.building.delete(id);
      // Its failure is in cells.error, and flush() rejects with it.
      void this.serialize(() => this.applyProjectEdit(() => this.applyLight())).catch(() => {});
      finish();
      return true;
    };
    this.building.set(id, build);
    this.createTrack(track, { ...this.liveStage(), warn: (message, code) => void warnings.push(makeWarning(message, code)) }).then(
      (runtime) => {
        if (!land(() => this.joining.set(id, runtime))) this.disposeTrack(runtime);
      },
      (cause: unknown) => {
        land(() => {
          // A track that was changed meanwhile is built again by the application that follows.
          const now = project.tracks.find((item) => item.id === id);
          if (now && sameBuild(track, now) && now.effects === track.effects && now.patch === track.patch && now.modulation === track.modulation)
            this.missing(now, cause, version);
        });
      },
    );
  }

  /** Nobody waits for this build any more; it disposes itself when it lands. */
  private dropBuild(id: string): void {
    const build = this.building.get(id);
    this.building.delete(id);
    build?.finish();
  }

  /** `track` with the routes that lead somewhere: one to a bus that could not be built keeps the output it has, or goes to the master when that is gone too. */
  private reachable(track: ProjectTrack): ProjectTrack {
    const { outputBusId, sends } = track.routing;
    const live = (id: string) => this.tracks.has(id);
    if ((outputBusId === null || live(outputBusId)) && sends.every(({ busId }) => live(busId))) return track;
    const present = this.tracks.get(track.id)?.outputDestination;
    const kept = [...this.tracks.values()].find(({ input }) => input === present)?.id ?? null;
    return {
      ...track,
      routing: { outputBusId: outputBusId === null || live(outputBusId) ? outputBusId : kept, sends: sends.filter(({ busId }) => live(busId)) },
    };
  }

  /** Stores the state of a leaving track's plug-ins in the history steps that can bring the track back. */
  private async keepDeviceStates(project: Project, runtime: TrackRuntime): Promise<void> {
    for (const [id, host] of runtime.hosts) {
      try {
        const state = await host.saveState();
        if (!this.disposed) captureDeviceState(project, id, state, hostTable(host, []), laneDriven(runtime, id, host));
      } catch {
        // The device then comes back with the state its step recorded.
      }
    }
  }

  /** Whether a track built before another edit arrived can still join as it is; brings in what its effects need to load. */
  private async fitsStill(runtime: TrackRuntime, track: ProjectTrack): Promise<boolean> {
    const keys = deviceKeys(track);
    if (runtime.kind !== track.kind || runtime.deviceKeys.length !== keys.length || runtime.deviceKeys.some((key, index) => key !== keys[index]))
      return false;
    if (track.devices.some((device) => runtime.deviceStates.get(device.id) !== device.state)) return false;
    if (runtime.savedSampler !== track.sampler || runtime.patchVoices !== (track.patch?.voices ?? 0)) return false;
    const modules = this.loadModules(track, this.options);
    if (modules) await modules;
    if (effectsNeedPrepare(track.effects)) await runtime.effects.prepare(track.effects);
    return true;
  }

  /** Starts new tracks where the song is now: a Session column, their curves and controllers at the playhead, and a short fade in for a clip that is already under it. */
  private joinTracks(runtimes: readonly TrackRuntime[]): void {
    const playing = this.clock.state.value === "playing" && !this.resumingSeek;
    for (const runtime of runtimes) {
      if (runtime.session && this.sessionLauncher) {
        // A track that was removed and came back within its fade still has its old column.
        this.sessionLauncher.removeTrack(runtime.id);
        this.sessionLauncher.addTrack(runtime.id).connect(runtime.input);
      }
      // The playhead moved, or stopped, while the track was built. In a count-in the curves wait for the start as everything does.
      const start = playing
        ? Math.max(this.context.currentTime, this.timeline.beatToTime(this.timeline.timeToBeat(this.context.currentTime)))
        : undefined;
      this.positionAutomation(this.position, playing, start, [runtime]);
      if (!playing) continue;
      // A bus that takes over a track's output sounds at once, or that track would dip.
      if (isOfflineContext(this.context) || this.project.tracks.some(({ routing }) => routing.outputBusId === runtime.id)) continue;
      const now = this.context.currentTime;
      if (runtime.midi && untracked(() => this.arrangement.value))
        this.scheduler.handBack(runtime, now, this.fold.toBeat(this.timeline.timeToBeat(now)));
      const { gain } = runtime.chain!.gate;
      gain.setValueAtTime(0, now);
      gain.setValueAtTime(0, now + chainLead);
      gain.linearRampToValueAtTime(1, now + chainLead + chainFadeSeconds);
    }
  }

  /** Takes a track out of the running graph: it fades out, then its Session column, nodes and devices go. The other tracks play on. */
  private retireTrack(runtime: TrackRuntime): void {
    const { id } = runtime;
    this.liveNotes.release(id);
    const launcher = this.sessionLauncher;
    const column = launcher?.tracks[id];
    this.tracks.delete(id);
    const clips = new Set(runtime.clips.map((clip) => clip.id));
    if (clips.size) this.scheduler.retireAudio(clips);
    runtime.midi?.allNotesOff();
    // What still sends to a leaving bus feeds it until it has faded.
    const sends = [...this.tracks.values()].flatMap((source) => {
      const entry = source.sends.get(id);
      if (entry?.target !== runtime) return [];
      source.sends.delete(id);
      return [entry.send];
    });
    const release = () => {
      for (const send of sends) send.dispose();
      // The same track may be back (Undo) in a column of its own by now.
      if (launcher && column && launcher.tracks[id] === column) launcher.removeTrack(id);
      this.disposeTrack(runtime);
    };
    if (isOfflineContext(this.context) || this.clock.state.value !== "playing") return release();
    const { gain } = runtime.automationGain;
    runtime.automationBinding?.dispose();
    runtime.automationBinding = undefined;
    const at = this.context.currentTime + chainLead;
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(gain.value, at);
    gain.linearRampToValueAtTime(0, at + chainFadeSeconds);
    this.afterAudio(chainLead + chainFadeSeconds + 0.04, release);
  }

  /** Makes a live patch instrument follow the track's saved patch, except the params a lane drives. */
  private updatePatch(runtime: TrackRuntime, track: ProjectTrack): void {
    if (!runtime.patch || !track.patch) return;
    const device = patchDeviceId(track.id);
    runtime.patch.drive(track.patch.patch, (ref) => runtime.automated.has(laneId(device, ref)));
  }

  /** When a curve started now has to begin: now, or in a count-in when the transport starts. */
  private curveStart(): number {
    const now = this.context.currentTime;
    return Math.max(now, this.timeline.beatToTime(this.timeline.timeToBeat(now)));
  }

  private updateAutomation(runtime: TrackRuntime, track: ProjectTrack): void {
    // While `suspendAutomation` holds the track's volume the curve steps aside, so the fader is heard as it moves.
    const points = this.touched.has(laneId(mixerDeviceId(track.id), "volume")) ? noPoints : track.volumeAutomation;
    if (!points.length) {
      if (!runtime.automationBinding) return;
      runtime.automationBinding?.dispose();
      runtime.automationBinding = undefined;
      runtime.automationCurve = undefined;
      runtime.automationPoints = undefined;
      smoothGain(this.context, runtime.automationGain.gain, 1);
      return;
    }
    if (runtime.automationPoints === points) return;
    runtime.automationPoints = points;
    if (runtime.automationCurve) {
      runtime.automationCurve.value = points;
      // The binding's own clock runs straight past a wrap, so re-anchor it and let the refill program the next wrap.
      if (this.fold.region && this.clock.state.value === "playing") {
        runtime.automationBinding?.start({ from: this.position, when: this.curveStart() });
        void this.clock.refresh();
      }
    } else {
      runtime.automationCurve = new AutomationCurve(points);
      runtime.automationBinding = new AutomationBinding(this.context, runtime.automationCurve, audioParamTarget(runtime.automationGain.gain));
      if (this.clock.state.value === "playing") runtime.automationBinding.start({ from: this.position, when: this.curveStart() });
    }
    if (this.clock.state.value !== "playing")
      runtime.automationGain.gain.setValueAtTime(runtime.automationCurve.valueAt(this.position), this.context.currentTime);
  }

  /** The `LaneTarget` of `lane` on `runtime`, or `undefined` when it cannot be played now: a dry slot, a plain Param, a plug-in that is not loaded, a send that is not wired yet. */
  private laneDrives(runtime: TrackRuntime, track: ProjectTrack, lane: ProjectTrack["parameterAutomation"][number]): LaneTarget | undefined {
    if (splitMixerDeviceId(lane.deviceId)?.trackId === track.id) {
      const param =
        lane.parameterId === "pan" ? runtime.channel.params.pan : runtime.sends.get(lane.parameterId.slice("send:".length))?.send.params.gain;
      return param && audioParamLane(param.audioParam, this.context);
    }
    // A generator's lanes are read when a window is asked for, not played on a node.
    if (splitGeneratorDeviceId(lane.deviceId)?.trackId === track.id) return undefined;
    if (splitPatchDeviceId(lane.deviceId)?.trackId === track.id) {
      const param = runtime.patch?.paramOf(lane.parameterId);
      return param && audioParamLane(param.audioParam, this.context);
    }
    const host = runtime.hosts.get(lane.deviceId);
    if (host) return webClapLane(host, lane.parameterId, this.context);
    const slotId = splitEffectDeviceId(lane.deviceId)?.slotId;
    const param = slotId === undefined ? undefined : runtime.effects.automationTarget(slotId, lane.parameterId);
    return param && audioParamLane(param, this.context);
  }

  /**
   * Stops the lanes of `runtime` that `track` no longer holds (or that `suspendAutomation` has taken over) and tells the effects, the mixer and the plug-in links which parameters its lanes drive, so a removed lane's
   * parameter takes the stored value again: an effect or mixer parameter when the Workspace next writes it, a plug-in parameter here.
   */
  private releaseLanes(runtime: TrackRuntime, track: ProjectTrack): void {
    const wanted = new Set(track.parameterAutomation.map((lane) => laneId(lane.deviceId, lane.parameterId)).filter((key) => !this.touched.has(key)));
    for (const [key, lane] of runtime.lanes)
      if (!wanted.has(key)) {
        lane.binding.dispose();
        runtime.lanes.delete(key);
        this.restoreDeviceParameter(runtime, track, key, lane);
      }
    if (wanted.size === runtime.automated.size && [...wanted].every((key) => runtime.automated.has(key))) return;
    runtime.automated = wanted;
    const automated = new Set<string>();
    for (const lane of track.parameterAutomation) {
      const key = laneId(lane.deviceId, lane.parameterId);
      const slotId =
        wanted.has(key) &&
        lane.deviceId.includes(":") &&
        !splitMixerDeviceId(lane.deviceId) &&
        !splitGeneratorDeviceId(lane.deviceId) &&
        !splitPatchDeviceId(lane.deviceId)
          ? splitEffectDeviceId(lane.deviceId)?.slotId
          : undefined;
      if (slotId !== undefined) automated.add(automatedKey(slotId, lane.parameterId));
    }
    runtime.effects.setAutomated(automated);
  }

  /** A plug-in parameter whose lane went takes the song's value again: the plug-in holds the lane's last value until it is told. */
  private restoreDeviceParameter(runtime: TrackRuntime, track: ProjectTrack, key: string, lane: LaneRuntime): void {
    const [deviceId, parameterId] = key.split("\u0000");
    if (splitPatchDeviceId(deviceId)?.trackId === track.id) {
      // A patch parameter whose lane went takes the song's value again.
      const row = track.patch?.parameters.find((item) => item.id === parameterId);
      const param = runtime.patch?.paramOf(parameterId);
      if (row && param) param.value = row.value;
      if (track.patch) runtime.patch?.drive(track.patch.patch, (ref) => runtime.automated.has(laneId(deviceId, ref)));
      return;
    }
    const row = track.devices.find((device) => device.id === deviceId)?.parameters.find((item) => item.id === parameterId);
    if (!row || !runtime.hosts.has(deviceId)) return;
    lane.drives.set(row.value);
    runtime.links.get(deviceId)?.restored(parameterId, row.value);
  }

  /** Builds, re-points or reprograms the parameter lanes of `track` to match it, like the volume curve. */
  private updateLanes(runtime: TrackRuntime, track: ProjectTrack): void {
    const playing = this.clock.state.value === "playing";
    for (const lane of track.parameterAutomation) {
      const key = laneId(lane.deviceId, lane.parameterId);
      if (!runtime.automated.has(key)) continue;
      const drives = this.laneDrives(runtime, track, lane);
      const live = runtime.lanes.get(key);
      if (!drives) {
        // A dry slot, a parameter that is not schedulable or a send not wired yet: the lane stays in the song and is not played.
        live?.binding.dispose();
        runtime.lanes.delete(key);
        continue;
      }
      let current: LaneRuntime;
      if (live && live.drives.source === drives.source) {
        if (live.points === lane.points) continue;
        live.points = lane.points;
        live.curve.value = lane.points;
        current = live;
        // The binding's own clock runs straight past a wrap, so re-anchor it and let the refill program the next wrap.
        if (this.fold.region && playing) {
          live.binding.start({ from: this.position, when: this.curveStart() });
          void this.clock.refresh();
        }
      } else {
        live?.binding.dispose();
        const curve = new AutomationCurve(lane.points);
        current = { points: lane.points, curve, binding: new AutomationBinding(this.context, curve, drives.target), drives };
        runtime.lanes.set(key, current);
        if (playing) current.binding.start({ from: this.position, when: this.curveStart() });
      }
      if (!playing) current.drives.set(current.curve.valueAt(this.position));
    }
  }

  /** Brings the lanes of every live track back in line with the Project after the routing changed, or `suspendAutomation` took over or gave back a parameter. */
  private refreshLanes(): void {
    for (const track of this.project.tracks) {
      const runtime = this.tracks.get(track.id);
      if (!runtime) continue;
      this.releaseLanes(runtime, track);
      this.updateAutomation(runtime, track);
      this.updateLanes(runtime, track);
    }
  }

  private positionAutomation(seconds: number, playing: boolean, when?: number, runtimes: Iterable<TrackRuntime> = this.tracks.values()): void {
    for (const runtime of runtimes) {
      if (runtime.automationCurve && runtime.automationBinding) {
        if (playing) runtime.automationBinding.start({ from: seconds, when });
        else {
          runtime.automationBinding.stop();
          runtime.automationGain.gain.setValueAtTime(runtime.automationCurve.valueAt(seconds), this.context.currentTime);
        }
      }
      for (const lane of runtime.lanes.values()) {
        if (playing) lane.binding.start({ from: seconds, when });
        else {
          lane.binding.stop();
          lane.drives.set(lane.curve.valueAt(seconds));
        }
      }
    }
  }

  /**
   * The launcher clip of a Session slot clip, found by its id: `session.value.tracks[trackId].clips[i]` for the clip's scene, or null when the
   * clip is not a slot clip of that track, file-backed audio, or MIDI on a track without a device or instrument (a timeline clip has none). Audio Session clips loop at their original sample rate and length and keep their recorded speed (`warp: false`), except a warped clip, which follows the song tempo with its warp mode (`warp` is `"stretch"` or `"repitch"`, `bpm` its overall source tempo); `clip.configure({ loop: false })` makes one a one-shot that returns the track to Arrangement at its exact audio end.
   * A MIDI Session clip loops over its length through the track's instrument; notes still sounding are released when the track changes clip, stops or returns to Arrangement, and that track's Arrangement MIDI is not sent while a Session clip holds it. Non-note MIDI events in a clip are not sent from Session.
   * It sends its controllers, pitch bend, program changes and pressure as the Arrangement does for the same content: the values before the clip's window (its loop, for a looped clip) are carried to the start of every pass, and a pedal still down at a pass end is released there.
   * When the clip stops, is replaced, or the transport stops or pauses, each performance controller it moved goes back to rest (pedal up, bend centre), unless a later clip took it over; a seek chases the new position instead, so a pedal held on both sides is not lifted.
   * The Session launches a looped audio clip as a launcher buffer clip over the whole recording, looping the clip's loop; one beat equals one second there. A clip shorter than its first pass loops only up to where the Arrangement stops, and the same holds for a MIDI loop that ends after the clip.
   * A looped MIDI clip plays `[startBeat, startBeat + min(loop length, duration))` on each pass.
   * A tracked reader: it re-runs when the Session grid changes and the launcher clips are replaced to match.
   */
  sessionClip(trackId: string, clipId: string): SessionClip | null {
    this.sessionClipEdits.$();
    this.project.cells.revision.$();
    const grid = sessionFor(this.project);
    const index = grid.scenes.findIndex((scene) => grid.clipAt({ trackId, sceneId: scene.id })?.id === clipId);
    return index < 0 ? null : (this.cells.session.value.tracks[trackId]?.clips[index] ?? null);
  }

  /** A launcher over the audio tracks built so far; session clips play through each track's input and take it away from Arrangement while they sound. */
  private buildSession(): ClipLauncher {
    const grid = sessionFor(this.project);
    const specs: Record<string, (ClipSpec | null)[]> = {};
    for (const track of this.project.tracks)
      if (this.tracks.get(track.id)?.session)
        specs[track.id] = grid.scenes.map((scene) => {
          const clip = grid.clipAt({ trackId: track.id, sceneId: scene.id });
          return clip ? this.sessionSpec(clip, track.id) : null;
        });
    const launcher = new ClipLauncher(specs, {
      context: this.context,
      scenes: grid.scenes.map(({ name }) => ({ name })),
      stretch: this.options.warpStretch,
      warn: (message, code) => this.warn(message, code),
      // A scene launch stops the tracks whose slot in that scene is empty, as a Session view does.
      emptySlots: "stop",
      onSchedule: ({ track, clip, when, endsAt }) => {
        const runtime = this.tracks.get(track.name);
        const handle = runtime?.session?.follow(when, clip !== null, endsAt);
        if (!handle || !runtime?.midi) return handle;
        // A MIDI track hands over at `when`, to a clip or back to Arrangement: notes sounding there are released, and the look-ahead is refilled for whoever plays next.
        const host = runtime.midi;
        const releases = Array.from({ length: 16 }, (_, channel) => host.scheduleMidi([0xb0 | channel, 123, 0], when));
        // A track returning to the Arrangement (a stop, or the end of a one-shot) is brought to the controller state the Arrangement needs at that position.
        const backAt = clip === null ? when : endsAt;
        const chased =
          backAt !== null && this.clock.state.value === "playing" && untracked(() => this.arrangement.value)
            ? this.scheduler.handBack(runtime, backAt, this.fold.toBeat(this.timeline.timeToBeat(backAt)))
            : [];
        void this.clock.refresh();
        const withdraw = () => {
          for (const release of [...releases, ...chased]) release.cancel();
        };
        return {
          cancel: () => {
            withdraw();
            handle.cancel?.();
          },
          reset: () => {
            withdraw();
            handle.reset?.();
          },
        };
      },
    });
    for (const id of Object.keys(specs)) launcher.tracks[id]!.connect(this.tracks.get(id)!.input);
    this.clock.attach(launcher);
    this.project.tracks.forEach((track) => this.recordSessionSources(launcher, track));
    this.sessionSceneIds = grid.scenes.map(({ id }) => id);
    return launcher;
  }

  private sessionSpec(clip: ProjectClip, trackId: string): ClipSpec | null {
    if (clip instanceof MidiClip) {
      const host = this.tracks.get(trackId)?.midi;
      if (!host || !(clip.duration > 0)) return null;
      // The project's note model is itself a clock scheduler; it plays into the track's instrument and loops over the clip's length.
      const scheduler = sessionNotes(this.project, clip, trackId, host, (pitch) => this.pitchAudible(trackId, pitch));
      // Every pass plays one stretch of the content: the clip's window, or its loop (the lead-in before a loop is arrangement-only).
      const beats = sessionWindow(clip).length;
      // In note values, because a length in bars would change with the time signature where the clip is launched.
      return { scheduler, loop: true, length: `${4 / beats}n`, name: clip.id };
    }
    if (clip.kind !== "audio") return null;
    // A file-backed clip plays from a copy of its audio read into memory: null until it has been read, then the launcher clip arrives.
    const pcm = clip.media ? this.sessionPcm(clip) : (clip as PcmAudioClip);
    if (!pcm) return null;
    clip = pcm;
    if (clip.warp) return this.warpedSessionSpec(clip as PcmAudioClip & { warp: AudioClipWarp });
    const loop = clip.loop as SecondsRange | undefined;
    if (loop) {
      // The launcher counts a buffer's material in beats at `bpm`; 60 makes a beat one second of the recording, so the loop and the entry point are the clip's seconds.
      const plan = audioLoopFrames(clip as PcmAudioClip & { loop: SecondsRange });
      const reach = plan.entry / clip.sampleRate + clip.duration;
      const sessionLoopEnd = reach > loop.startSeconds && reach < loop.endSeconds ? reach : loop.endSeconds;
      return {
        buffer: this.scheduler.sessionLoopBufferFor(clip as PcmAudioClip),
        // A clip shorter than its first pass never reaches the loop end, so the Session stops the loop where the Arrangement does.
        loop: { startBeat: loop.startSeconds, endBeat: sessionLoopEnd },
        offsetBeats: plan.entry / clip.sampleRate,
        bpm: 60,
        warp: false,
        name: clip.id,
      };
    }
    return { buffer: this.scheduler.sessionBufferFor(clip as PcmAudioClip), loop: true, warp: false, name: clip.id };
  }

  /**
   * A warped slot clip follows the tempo as one launcher buffer clip: it plays its window on repeat at one steady speed, the clip's overall source seconds per beat, with the clip's warp mode (`"stretch"` or `"repitch"`),
   * so its markers' own shape and its loop are not played in the Session. A pass is the clip's `duration` in beats, and `bpm` is the tempo the recording has at that speed.
   */
  private warpedSessionSpec(clip: PcmAudioClip & { warp: AudioClipWarp }): ClipSpec | null {
    const { mode, bpm, from, to } = sessionWarp(clip);
    const seconds = clip.channels[0].length / clip.sampleRate;
    return {
      buffer: this.scheduler.sessionWarpedBufferFor(clip),
      loop: true,
      bpm,
      // A window longer than the clip's span is cut at the span, as the Arrangement cuts it.
      ...(to - from < seconds - 1e-9 ? { length: to - from } : {}),
      warp: mode,
      name: clip.id,
    };
  }

  /**
   * The in-memory audio of a file-backed Session clip: its window, or its whole recording when it loops (the loop can play any part of it). Reading is
   * asynchronous; the Session clip is replaced as soon as it is done.
   */
  private sessionPcm(clip: MediaAudioClip): PcmAudioClip | null {
    const ready = this.sessionMedia.get(clip);
    if (ready || this.sessionMediaLoading.has(clip)) return ready ?? null;
    this.sessionMediaLoading.add(clip);
    const [first, count] = clip.loop && !clip.warp ? [0, clip.media.frameCount] : [clip.startFrame, clip.frameCount];
    void clip.media.readFrames(first, count).then(
      (channels) => {
        if (this.disposed) return;
        const { media: _media, startFrame: _start, frameCount: _count, ...rest } = clip;
        this.sessionMedia.set(clip, Object.freeze({ ...rest, channels }) as PcmAudioClip);
        this.reconcileSession();
      },
      (error) => {
        this.sessionMediaLoading.delete(clip);
        if (!this.disposed) this.mediaError.value = error instanceof Error ? error.message : String(error);
      },
    );
    return null;
  }

  private recordSessionSources(launcher: ClipLauncher, track: ProjectTrack): void {
    const grid = sessionFor(this.project);
    grid.scenes.forEach((scene, index) => {
      const clip = grid.clipAt({ trackId: track.id, sceneId: scene.id });
      const sessionClip = launcher.tracks[track.id]?.clips[index];
      if (clip && sessionClip) this.recordSessionSource(sessionClip, clip, track.id);
    });
  }

  private recordSessionSource(sessionClip: SessionClip, clip: ProjectClip, trackId: string): void {
    this.sessionSources.set(sessionClip, clip);
    this.sessionTunings.set(sessionClip, this.tuningOf(trackId));
  }

  /** The table a track sounds with: its own, else the song's, else `null` (12-TET). */
  private tuningOf(trackId: string): Tuning | null {
    return untracked(() => this.project.tracks.find((track) => track.id === trackId)?.tuning ?? this.project.tuning);
  }

  /** Bring the session clips in line with the Project's Session grid: a clip that changed or went away is replaced or removed (stopped at once if it was playing). */
  private reconcileSession(): void {
    const launcher = this.sessionLauncher;
    if (!launcher) return;
    const grid = sessionFor(this.project);
    const scenes = grid.scenes;
    const wanted = scenes.map(({ id }) => id);
    const known = this.sessionSceneIds;
    // Slots follow the scenes in place, so clips in other scenes keep playing: removed scenes first (last to first), then the others into place, inserted or moved.
    for (let index = known.length - 1; index >= 0; index--)
      if (!wanted.includes(known[index])) {
        launcher.removeScene(index);
        known.splice(index, 1);
      }
    wanted.forEach((id, index) => {
      if (known[index] === id) return;
      const from = known.indexOf(id);
      if (from < 0) launcher.insertScene(index, { name: scenes[index].name });
      else {
        launcher.moveScene(from, index);
        known.splice(from, 1);
      }
      known.splice(index, 0, id);
    });
    scenes.forEach(({ name }, index) => launcher.scenes[index].rename(name));
    let replaced = false;
    for (const track of this.project.tracks) {
      const sessionTrack = launcher.tracks[track.id];
      if (!sessionTrack) continue;
      const count = Math.max(scenes.length, sessionTrack.clips.length);
      for (let index = 0; index < count; index++) {
        const wanted = scenes[index] ? (grid.clipAt({ trackId: track.id, sceneId: scenes[index].id }) ?? undefined) : undefined;
        const spec = wanted ? this.sessionSpec(wanted, track.id) : null;
        const existing = sessionTrack.clips[index] ?? null;
        const source = existing ? this.sessionSources.get(existing) : undefined;
        // A MIDI clip is built for the table its track sounded; another table plays it again.
        const tuned = !(wanted instanceof MidiClip) || (existing !== null && this.sessionTunings.get(existing) === this.tuningOf(track.id));
        if ((spec === null && existing === null) || (spec !== null && existing !== null && source === wanted && tuned)) continue;
        replaced = true;
        const clip = sessionTrack.setClip(index, spec);
        if (clip && wanted) this.recordSessionSource(clip, wanted, track.id);
      }
    }
    if (replaced) this.sessionClipEdits.value++;
  }

  /**
   * Start or resume playback from `position` (starts the audio context if needed) and resolve once it is running; does nothing if already playing.
   * With `options.at` (AudioContext seconds) the transport starts there to the sample: `position` sounds at exactly that time and nothing sounds before it, so a count-in of clicks
   * placed with `countInClicks(bars, startBeat, { when: at, bpm })` ends one beat before the first note. An `at` sooner than the earliest start the workspace can make (now plus the lead that
   * preparing the media and stretch nodes takes) starts at that earliest time instead, like `AudioScheduledSourceNode.start`; `takeAnchor()` maps audio time to project time either way.
   * `isPlaying` and `clock.state` read `playing` from the call on, while the position holds until `at`.
   */
  async play(options: WorkspacePlayOptions = {}): Promise<void> {
    if (options.at !== undefined && !Number.isFinite(options.at))
      throw new RangeError(`Workspace play needs a finite start time in seconds, got ${options.at}.`);
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (untracked(() => this.clock.state.value === "playing")) return this.seekResume;
    const request = ++this.playRequest;
    const fresh = untracked(() => this.clock.state.value === "stopped");
    // The song plays without a track that still loads.
    await this.settleEdits(false);
    if (request !== this.playRequest) return;
    // An offline render is started by its owner; its context cannot be resumed before then.
    if (!isOfflineContext(this.context)) await this.context.resume();
    // A track that makes way for a new order of its plug-ins would miss the start.
    for (const runtime of this.tracks.values()) if (runtime.chain?.changing === "order") await this.chainAtRest(runtime);
    const position = this.position;
    this.scheduler.retryFailures();
    await this.prefetchMediaAt(position);
    // A Session clip that waits for the start plays through a stretch node, which has its audio before the transport starts.
    await this.sessionLauncher?.prepare();
    if (request !== this.playRequest) return;
    this.resumingSeek = false;
    if (fresh) this.levelMeters.resetLoudness();
    await this.startArrangement(position, options.at);
  }

  /** Forget the master's integrated loudness and true peak in `cells.levels.value.loudness`, so a new measurement starts now. `play()` from a stop does this itself; a resume after `pause()` does not. */
  resetLoudness(): void {
    this.levelMeters.resetLoudness();
  }

  private startArrangement(position: number, at?: number): Promise<void> {
    this.activeTempoMap = untracked(() => this.project.tempoMap);
    const beat = this.activeTempoMap.secondsToBeat(position);
    const now = this.context.currentTime;
    // An offline render starts at once, unless a warped stretch clip sounds at the start: its node needs a lead of its own, as live.
    const arrangementLead = isOfflineContext(this.context)
      ? this.scheduler.warpLead(this.tracks.values(), position, this.activeTempoMap)
      : this.scheduler.startLead(this.tracks.values(), position, this.activeTempoMap);
    // A Session launch that waits for the start and plays through a stretch node needs that lead as well.
    const lead = isOfflineContext(this.context) ? arrangementLead : Math.max(arrangementLead, this.sessionStretchLead());
    const soonest = isOfflineContext(this.context) ? now : Math.ceil((now + lead) * this.context.sampleRate) / this.context.sampleRate;
    // A requested start later than the soonest one is kept exactly; an earlier one is clamped to what the workspace can make.
    const when = at !== undefined && at > soonest ? at : soonest;
    this.rebaseTempo(beat, when);
    this.scheduler.armSeekFade(when);
    this.clock.start(when, beat);
    this.positionAutomation(position, true, when);
    return this.clock.refresh();
  }
  /** The lead a transport start needs for the Session clips waiting for it: that of a stretch node, or 0 when none of them is a stretch clip. */
  private sessionStretchLead(): number {
    const queued = this.sessionLauncher ? untracked(() => this.sessionLauncher!.queued.value) : [];
    return queued.some((change) => change.clip && untracked(() => change.clip!.options.value.warp) === "stretch") ? warpStartLead : 0;
  }
  /** Stop the sound and keep `position` where it is, so `play()` continues from there. */
  pause(): void {
    this.playRequest++;
    this.resumingSeek = false;
    untracked(() => this.positionAutomation(this.position, false));
    this.clock.pause();
    this.cancelAudio();
    this.allNotesOff();
  }
  /** Stop the sound and put `position` back at 0. */
  stop(): void {
    this.playRequest++;
    this.resumingSeek = false;
    batch(() => {
      this.clock.stop();
      this.seekPoint.value = { seconds: 0 };
    });
    untracked(() => this.positionAutomation(0, false));
    this.cancelAudio();
    this.allNotesOff();
  }
  /** Move `position` to `seconds` (project seconds, 0 or more; else a RangeError). Playback, if running, carries on from there. */
  seek(seconds: number): void {
    untracked(() => this.seekUntracked(seconds));
  }
  private seekUntracked(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError("Workspace seek needs non-negative seconds.");
    const request = ++this.playRequest;
    const playing = this.clock.state.value === "playing";
    this.scheduler.retryFailures();
    const prefetched = playing ? this.prefetchMediaAt(seconds) : undefined;
    this.resumingSeek = !!prefetched;
    this.allNotesOff(false);
    this.scheduler.cancelAudio(undefined, playing, undefined, !prefetched);
    this.activeTempoMap = this.project.tempoMap;
    const beat = this.activeTempoMap.secondsToBeat(seconds);
    if (prefetched) {
      // Hold the transport playing at the target: a start in the far future keeps `playing` with the position frozen at `beat` and schedules
      // nothing until `startArrangement` re-anchors it once the chunks are in.
      const hold = this.context.currentTime + holdSeconds;
      this.rebaseTempo(beat, hold);
      // Schedulers get the real seek first (an armed take is cancelled, as on any seek), then the hold.
      this.clock.seek(beat);
      this.clock.start(hold, beat);
      this.seekPoint.value = { seconds };
      this.positionAutomation(seconds, false);
      const resume = prefetched.then(() => {
        if (request !== this.playRequest || this.disposed) return;
        this.resumingSeek = false;
        if (this.clock.state.value === "playing") return this.startArrangement(seconds);
      });
      this.seekResume = resume;
      void resume.finally(() => {
        if (this.seekResume === resume) this.seekResume = undefined;
      });
      return;
    }
    this.rebaseTempo(beat);
    this.clock.seek(beat);
    // A seek to the same target still moves a paused or advancing playhead.
    this.seekPoint.value = { seconds };
    this.positionAutomation(seconds, playing);
    if (playing) void this.clock.refresh();
  }
  private invalidateClips(
    runtime: TrackRuntime,
    clips: ProjectTrack["clips"],
    invalidatedAudio: Set<string>,
    gainEdits: Map<string, AudioClipGainAutomation | undefined>,
  ): boolean {
    if (runtime.clips === clips) return false;
    if (runtime.kind === "midi") {
      if (runtime.midi && this.clock.state.value === "playing") {
        const next = new Set(clips);
        const arrangementBeat = this.fold.toBeat(this.timeline.timeToBeat(this.context.currentTime));
        let endAll = false;
        for (const clip of runtime.clips) {
          if (!(clip instanceof MidiClip)) continue;
          const time = this.midiClipPositions.get(clip) ?? clip.time;
          // The playhead in the clip's own unit: a seconds clip is placed in project seconds.
          const beat = this.inClipUnit(clip, arrangementBeat);
          if (!(time <= beat && beat <= time + clip.duration) || (next.has(clip) && clip.time === time)) continue;
          // A clip that left or loops plays through its pass bookkeeping: everything ends. A clip that only moved keeps the notes it still covers.
          if (!next.has(clip) || clip.loop) endAll = true;
          else this.carryMovedNotes(runtime, clip, time, beat);
        }
        if (endAll) runtime.midi.allNotesOff();
      }
      return true;
    }
    if (collectGainAutomationEdits(runtime.clips, clips, gainEdits)) return false;
    const next = new Set(clips);
    for (const clip of runtime.clips) if (clip.kind === "audio" && !next.has(clip)) invalidatedAudio.add(clip.id);
    return true;
  }

  /** The arrangement beat `beat` as a position in `clip`'s unit: the same beat for a clip in beats, project seconds for a seconds clip. */
  private inClipUnit(clip: MidiClip, beat: number): number {
    return clip.timeBase === "beats" ? beat : this.project.tempoMap.beatToSeconds(beat);
  }

  /** The note-offs that end `note`, as it sounds (`tuneNote`): on its own channel, and on every MPE channel when it has detune or expression (it may sound on any of them). */
  private noteOffs(note: MidiNote): Uint8Array[] {
    if (!note.detune && !note.expression) return [Uint8Array.of(0x80 | note.channel, note.pitch, 0)];
    return [Uint8Array.of(0x80 | note.channel, note.pitch, 0), ...Array.from({ length: 15 }, (_, i) => Uint8Array.of(0x80 | (i + 1), note.pitch, 0))];
  }

  /**
   * `clip` moved from `from` to its current time while it plays. A note that sounds at `beat` before and after the move, at the same pitch and channel,
   * keeps sounding (the refresh that follows queues its release where the moved note ends); a sounding note the new place no longer covers ends with its
   * normal release, and a note the new place covers that did not sound before starts now with its own velocity.
   */
  private carryMovedNotes(track: TrackRuntime, clip: MidiClip, from: number, beat: number): void {
    if (!track.midi) return;
    // Notes are compared and released as they sound under the track's table.
    const notes = untracked(() => clip.midi.notes.value).map((note) => tuneNote(track.tuning, note));
    const sounding = (time: number) =>
      notes.filter((note) => {
        const start = Math.max(time, time + note.start - clip.sourceOffset);
        return start <= beat && beat < Math.min(time + clip.duration, time + note.start - clip.sourceOffset + note.duration);
      });
    const key = (note: MidiNote) => `${note.channel}:${note.pitch}`;
    const before = sounding(from);
    const after = sounding(clip.time);
    const kept = new Set(after.map(key));
    const was = new Set(before.map(key));
    this.replaceNotes(
      track,
      clip,
      beat,
      before.filter((note) => !kept.has(key(note))),
      after.filter((note) => !was.has(key(note))),
    );
  }

  /**
   * Ends the notes in `ended` and starts the notes in `started`, which the playhead, at `beat` of `clip`, is already inside. Both happen at one time a little ahead, so a page
   * that stalls between the two messages leaves no gap in the sound.
   */
  private replaceNotes(track: TrackRuntime, clip: MidiClip, beat: number, ended: readonly MidiNote[], started: readonly MidiNote[]): void {
    const midi = track.midi;
    if (!midi) return;
    const now = this.context.currentTime;
    const map = this.project.tempoMap;
    const timeOf = (position: number) => now + (clip.timeBase === "beats" ? map.beatToSeconds(position) - map.beatToSeconds(beat) : position - beat);
    const startOf = (note: MidiNote) => clip.time + note.start - clip.sourceOffset;
    // A note with detune or expression is not started mid-way: it plays from its next start.
    const audible = started.filter((note) => !note.detune && !note.expression && this.pitchAudible(track.id, note.pitch));
    // A release that waited would cut a note of its pitch that begins meanwhile.
    const begins = untracked(() => clip.midi.notes.value).some((note) => startOf(note) > beat && timeOf(startOf(note)) <= now + playbackLead);
    const lead = audible.length && !begins && !isOfflineContext(this.context) ? playbackLead : 0;
    // Never before the notes an earlier edit started, or their releases would come first and leave them hanging.
    const at = Math.max(now + lead, track.notesStartAt ?? 0);
    for (const note of ended) for (const off of this.noteOffs(note)) midi.scheduleMidi(off, at);
    for (const note of audible) {
      if (timeOf(Math.min(clip.time + clip.duration, startOf(note) + note.duration)) <= at) continue;
      midi.scheduleMidi([0x90 | note.channel, note.pitch, midiVelocityByte(note.velocity)], at);
      track.notesStartAt = at;
    }
  }

  /** End the notes of `clip` that sound at `beat` and that an edit moved, re-pitched or removed, or shortened to before `beat`. */
  private releaseEditedNotes(track: TrackRuntime, clip: MidiClip, previous: readonly MidiNote[], next: readonly MidiNote[], beat: number): void {
    if (!track.midi) return;
    previous = previous.map((note) => tuneNote(track.tuning, note));
    next = next.map((note) => tuneNote(track.tuning, note));
    const ended: MidiNote[] = [];
    const started: MidiNote[] = [];
    const byId = new Map(next.map((note) => [note.id, note]));
    for (const note of previous) {
      const start = clip.time + note.start - clip.sourceOffset;
      if (!(start <= beat && beat < start + note.duration)) continue;
      const edited = byId.get(note.id);
      if (edited && edited.pitch === note.pitch && edited.channel === note.channel && edited.start === note.start && start + edited.duration > beat)
        continue;
      ended.push(note);
    }
    // A note the edit made sound at `beat` (re-pitched, moved or lengthened over the playhead) starts now with its own velocity; the refresh
    // that follows queues its release, and only schedules note-ons that lie ahead.
    const before = new Map(previous.map((note) => [note.id, note]));
    const end = clip.time + clip.duration;
    for (const note of next) {
      const start = Math.max(clip.time, clip.time + note.start - clip.sourceOffset);
      if (!(start <= beat && beat < Math.min(end, clip.time + note.start - clip.sourceOffset + note.duration))) continue;
      const old = before.get(note.id);
      if (old && old.pitch === note.pitch && old.channel === note.channel && old.start === note.start) {
        const oldStart = clip.time + old.start - clip.sourceOffset;
        if (oldStart <= beat && beat < oldStart + old.duration) continue;
      }
      started.push(note);
    }
    this.replaceNotes(track, clip, beat, ended, started);
  }

  private bindNotes(): void {
    for (const off of this.noteOff.splice(0)) off();
    for (const track of this.tracks.values()) {
      for (const clip of track.clips) {
        if (!(clip instanceof MidiClip)) continue;
        this.midiClipPositions.set(clip, clip.time);
        this.noteSnapshots.set(
          clip,
          untracked(() => clip.midi.notes.value),
        );
        this.noteOff.push(
          clip.midi.revision.subscribe(() => {
            const previous = this.noteSnapshots.get(clip) ?? [];
            const next = untracked(() => clip.midi.notes.value);
            this.noteSnapshots.set(clip, next);
            if (this.clock.state.value !== "playing") return;
            const beat = this.fold.toBeat(this.timeline.timeToBeat(this.context.currentTime));
            const position = this.inClipUnit(clip, beat);
            if (clip.time <= position && position <= clip.time + clip.duration) {
              // A looped clip plays through its pass bookkeeping: end everything there. Otherwise only the sounding notes the edit changed or removed end,
              // and the refresh below re-queues the rest, so a held note an edit did not touch keeps sounding.
              if (clip.loop) track.midi?.allNotesOff();
              else this.releaseEditedNotes(track, clip, previous, next, position);
            }
            // The song changed under the generators: the notes already started keep their note-offs, and later windows are asked again.
            for (const other of this.tracks.values()) other.generator?.invalidate(beat);
            void this.clock.refresh();
          }),
        );
      }
    }
  }

  /** The current position (0 to 1) of a track's macro as a readable value, or `undefined` for an unknown track or macro. Write it with `project.setTrackMacroValue`. */
  trackMacroValue(trackId: string, macroId: string): Readable<number> | undefined {
    return this.tracks.get(trackId)?.effects.macro(macroId)?.param;
  }

  /** The macro's native automation target for an `AutomationBinding`: the normalized curve fans out to every mapped parameter on the audio thread. Linear or hold segments in the curve produce native ramps or steps on the mapped parameters, and exponential targets require positive endpoints. Stop a running binding before taking manual control, so later curve edits do not reprogram the target. */
  trackMacroAutomation(trackId: string, macroId: string): AutomationTarget | undefined {
    return this.tracks.get(trackId)?.effects.macro(macroId)?.automation;
  }

  /** Borrow the post-insert, pre-mixer output for an analyser or display. Disconnect only the analyser you connected, or remount it if a structural edit rebuilt that track. */
  trackEffectOutput(trackId: string): AudioNode | undefined {
    return this.tracks.get(trackId)?.effects.output;
  }

  /**
   * Fill `magnitudes` (linear gain) and `phases` (radians) with the response of one Filter or EQ slot of a track at `frequencies` (Hz, all the arrays the same length).
   * Returns `false`, leaving them untouched, for an unknown track or slot and for a Delay slot. Use it to draw the live response of a Filter or Equalizer slot.
   */
  trackFilterResponse(
    trackId: string,
    slotId: string,
    frequencies: Float32Array<ArrayBuffer>,
    magnitudes: Float32Array<ArrayBuffer>,
    phases: Float32Array<ArrayBuffer>,
  ): boolean {
    return this.tracks.get(trackId)?.effects.readFilterResponse(slotId, frequencies, magnitudes, phases) ?? false;
  }

  /** Borrow a post-fader track output for the mixer's meter, or use output for the master meter. Exported individual stems are taken there, before downstream bus processing, while the exported mix passes through all buses. The per-track stems are taps before latency compensation, cut at the same frame as the mix. */
  trackMixerOutput(trackId: string): AudioNode | undefined {
    return this.mixer.tap(trackId);
  }

  /**
   * Takes one value's automation off it until the returned function gives it back, so direct writes (`project.setTrackVolume`, `setTrackPan`, `setTrackSendGain`, `setDeviceParameter`) are heard while the lane would
   * otherwise overrule them: `{ deviceId, parameterId }` as `setParameterAutomation` takes them, or `{ deviceId: mixerDeviceId(trackId), parameterId: "volume" }` for a track's volume curve.
   * The lane itself stays in the song; the returned function resumes it and is safe to call twice. Several suspensions of one value hold it until each has resumed, and `dispose()` ends all of them.
   * Throws for what `setParameterAutomation` would refuse (an unknown device or parameter, a switch, a macro-driven parameter).
   */
  suspendAutomation(target: Readonly<{ deviceId: string; parameterId: string }>): () => void {
    if (this.disposed) throw new Error("Workspace is disposed.");
    const { deviceId, parameterId } = target ?? ({} as Partial<typeof target>);
    if (typeof deviceId !== "string" || typeof parameterId !== "string")
      throw new TypeError("Workspace suspendAutomation needs a deviceId and a parameterId.");
    const mixer = splitMixerDeviceId(deviceId);
    if (mixer && parameterId === "volume") {
      if (!this.project.tracks.some((track) => track.id === mixer.trackId))
        throw new Error(`Workspace suspendAutomation needs an existing device; "${deviceId}" does not exist.`);
    } else this.project.parameterAutomationTarget(deviceId, parameterId);
    const key = laneId(deviceId, parameterId);
    this.suspensions.set(key, (this.suspensions.get(key) ?? 0) + 1);
    this.touched.add(key);
    this.refreshLanes();
    this.mixer.applyMixer();
    let resumed = false;
    return () => {
      if (resumed) return;
      resumed = true;
      const left = (this.suspensions.get(key) ?? 0) - 1;
      if (left > 0) return void this.suspensions.set(key, left);
      this.suspensions.delete(key);
      this.touched.delete(key);
      if (!this.disposed) this.refreshLanes();
    };
  }

  /**
   * The parameters of a device, one row shape for a WebCLAP plug-in (its device ID) and a built-in effect (`effectDeviceId(trackId, slotId)`): `id`, `name`, `min`, `max`,
   * `default`, `value` and, where known, `unit`, `step` and the display `text`. The values are the song's (the Project's), which a running plug-in keeps equal to what it reports;
   * `text` is the plug-in's own display string and appears while it matches `value`. Tracked: an effect that reads it re-runs on an edit and on a value the plug-in moves itself (its own automation, the person turning its GUI), which is stored in the table without an Undo step or a new version and is what `expectedValue` is compared against. Change one with
   * `project.setDeviceParameter(deviceId, row.id, value)`. Throws for an unknown device. A WebCLAP device that no Workspace has loaded yet has no rows.
   */
  deviceParameters(deviceId: string): readonly DeviceParameter[] {
    const tracks = this.project.tracks;
    const device = tracks.flatMap((track) => track.devices).find((item) => item.id === deviceId);
    if (device) {
      const info = this.host(deviceId)?.parameterInfo;
      return tableParameters(device.parameters, (id) => {
        const reported = info?.find((item) => String(item.id) === id);
        const record = device.parameters.find((item) => item.id === id);
        return reported && record && reported.value === record.value ? reported.text : undefined;
      });
    }
    const generated = splitGeneratorDeviceId(deviceId);
    if (generated) {
      const generator = tracks.find((track) => track.id === generated.trackId)?.generator;
      if (!generator) throw new Error(`Workspace device "${deviceId}" does not exist; the track has no generator.`);
      return generatorParameters(generator.parameters);
    }
    const patched = splitPatchDeviceId(deviceId);
    if (patched) {
      const patch = tracks.find((track) => track.id === patched.trackId)?.patch;
      if (!patch) throw new Error(`Workspace device "${deviceId}" does not exist; the track has no patch instrument.`);
      return patchParameters(patch.parameters);
    }
    const at = splitEffectDeviceId(deviceId);
    const slot = at && tracks.find((track) => track.id === at.trackId)?.effects.find((item) => item.id === at.slotId);
    if (!slot)
      throw new Error(
        `Workspace device "${deviceId}" does not exist; a built-in effect is addressed as "trackId:slotId", a track's generator as "trackId::generator" and its patch instrument as "trackId::patch".`,
      );
    return effectSlotParameters(slot);
  }

  /**
   * The notes a track's generator plays in `range` (arrangement beats, half-open; a note belongs to the range its start is in): the same notes, from the same windows, that live play and renders ask
   * for, with the generator's parameter lanes and the song as they are now, so the same song gives the same notes. It returns the generator's keys as written; they sound through the tuning table once they are written into a clip. A note may ring past `range.endBeat`. Nothing is written and nothing is cached or reported:
   * a `generate` that throws or returns notes that break its rules throws here, where playback would report it in `cells.error` and drop the notes. Throws for an invalid range, a track without a
   * generator and a generator that `WorkspaceOptions.generators` does not hold.
   */
  generatedNotes(trackId: string, range: BeatRange): readonly GeneratedNote[] {
    if (this.disposed) throw new Error("Workspace is disposed.");
    if (!range || !Number.isFinite(range.startBeat) || !Number.isFinite(range.endBeat) || range.startBeat < 0 || range.startBeat >= range.endBeat)
      throw new RangeError("Workspace generatedNotes needs a range with 0 <= startBeat < endBeat.");
    const playback = this.tracks.get(trackId)?.generator ?? new GeneratorPlayback(trackId, this.generatorHost);
    return untracked(() => playback.notesIn(range.startBeat, range.endBeat));
  }

  /**
   * The live rack of a patch: a rack insert (`{ trackId, slotId }`) or a MIDI track's patch instrument (`{ trackId }`), or `undefined` when the track has none running. It is a hosted rack:
   * its verbs (`add`, `connect`, `setParam`...) check the edit and hand it to the Project (`project.editPatch`), so each is one Undo step, and a refusal answers as the verb's verdict. A rack is rebuilt when its
   * insert is added again or its track's instrument changes its voices, so read it again after a `sync()` or an edit of the track list or devices instead of keeping it.
   */
  patchRack(target: Readonly<{ trackId: string; slotId?: string }>): Rack | undefined {
    const runtime = this.tracks.get(target.trackId);
    if (!runtime) return undefined;
    return target.slotId === undefined ? runtime.patch?.rack : runtime.effects.rackOf(target.slotId);
  }

  /**
   * The live rack of a track's modulators, or `undefined` when the track is not running or the Workspace has no module catalog for it. It is a hosted rack, made on the first call: its verbs
   * (`add("lfo")`, `connect`, `setParam`, `remove`) check the edit against the module catalog (a delay-free loop between modulators is refused with `check`) and hand it to the Project (`project.editModulation`), so each is
   * one Undo step. The modulators are modules of `WorkspaceOptions.modules`, and the Workspace's own `song-clock`. Route a modulator's output to an insert's parameter with `project.addTrackModulationRoute`.
   */
  modulationRack(trackId: string): Rack | undefined {
    return this.tracks.get(trackId)?.effects.modulationBank(true)?.rack;
  }

  /**
   * What a track's modulation could not wire: a route from a modulator that is not running (its type is not in the catalog) or from a jack it lacks, or to an insert that passes dry. One sentence each; empty
   * when every route plays. The modulators' own cables are in `modulationRack(trackId).problems`.
   */
  modulationProblems(trackId: string): readonly string[] {
    return this.tracks.get(trackId)?.effects.modulationBank()?.problems.value ?? [];
  }

  /**
   * The sidechains that do not play: one row per insert input whose source track is gone (`reason: "source-missing"`: the input is silent; Undo of the delete or a new source brings it back) or whose live insert has
   * no input of that name (`"input-missing"`), each with a sentence. Empty when every sidechain plays. Also warned once under the codes `sidechain.source-missing` and `sidechain.input-missing`. Tracked.
   */
  sidechainProblems(): readonly SidechainProblem[] {
    return this.mixer.sidechainProblems.value;
  }

  /** The gain reduction in dB (0 or less; -Infinity when silent) the live insert reports now (a `Ducker`, `Compressor` or `Limiter`; any effect with a `reduction` cell), or `undefined` for an insert with none or an unknown one. Not tracked: read it once per frame, as a meter does. */
  insertReduction(trackId: string, slotId: string): number | undefined {
    return this.tracks.get(trackId)?.effects.reduction(slotId);
  }

  /** The extra audio inputs the live insert `slotId` of a track has (`"sidechain"` on a Ducker, a Compressor and a rack insert with a Sidechain In module; a module effect's other audio inputs), or none for an unknown or dry insert. Tracked. */
  sidechainInputs(trackId: string, slotId: string): readonly string[] {
    return this.tracks.get(trackId)?.effects.keyJacks(slotId) ?? [];
  }

  /**
   * The base, the heard value and the reachable range of an insert parameter (`slotId` and the parameter ID `effectSlotParameters` lists, as `project.setDeviceParameter` names it), or `undefined` for an
   * unknown track, insert or parameter, one a route cannot move (a switch), or an insert that passes dry. `base` is the parameter's own value: the song's value, a macro or an automation lane, which routes never
   * write; `heard` is the base plus what the routes add now, inside the parameter's range; `low` and `high` are the range the routes can sweep from the base. A parameter with no route reports all of them equal to the base.
   * Not tracked: read it once per frame, as a meter does.
   */
  effectModulation(trackId: string, slotId: string, parameterId: string): EffectModulationReading | undefined {
    return this.tracks.get(trackId)?.effects.effectModulation(slotId, parameterId);
  }

  /**
   * Exposes (or hides) the number param `ref` (`"moduleId.paramName"`) of a patch as a device parameter of its rack insert (`{ trackId, slotId }`) or patch instrument (`{ trackId }`), as one Undo step: the row takes its
   * name, range, unit, step and default from the module type's description and its value from the patch. Exposing a param that is exposed, or hiding one that is not, changes nothing. A lane on a hidden param goes with it.
   * Throws for an unknown track or patch, a module or param the patch or catalog lacks, and a param that is not a number.
   */
  exposePatchParameter(target: Readonly<{ trackId: string; slotId?: string }>, ref: string, exposed = true): void {
    if (this.disposed) throw new Error("Workspace is disposed.");
    const track = this.project.tracks.find((item) => item.id === target.trackId);
    const state = target.slotId === undefined ? track?.patch : track?.effects.find((slot) => slot.id === target.slotId);
    if (!track || !state || (target.slotId !== undefined && (state as { type?: string }).type !== "rack"))
      throw new Error(`Workspace exposePatchParameter needs a track with a patch instrument or a rack insert; ${JSON.stringify(target)} is neither.`);
    const { patch, parameters } = state as { patch: Patch; parameters: readonly DeviceParameterRecord[] };
    const has = parameters.some((row) => row.id === ref);
    if (!exposed) {
      if (has)
        this.project.edit(`Hide ${ref}`, () =>
          this.project.editPatch(
            target,
            patch,
            parameters.filter((row) => row.id !== ref),
          ),
        );
      return;
    }
    if (has) return;
    const at = /^([^.\s]+)\.([^.\s]+)$/.exec(ref);
    const module = at && patch.modules.find((item) => item.id === at[1]);
    if (!at || !module)
      throw new Error(`Workspace exposePatchParameter: the patch has no module for "${ref}"; name a param as "moduleId.paramName".`);
    const description = this.catalogOf(this.options.modules).get(module.type)?.describe().params[at[2]];
    if (!description) throw new Error(`Workspace exposePatchParameter: module "${module.id}" (${module.type}) has no param "${at[2]}".`);
    if (description.kind !== "number" || description.min === undefined || description.max === undefined)
      throw new Error(`Workspace exposePatchParameter: "${ref}" is a ${description.kind} param; only number params can be exposed.`);
    const clash = parameters.some((row) => row.name === description.label);
    const row: DeviceParameterRecord = {
      id: ref,
      name: clash ? `${module.id} ${description.label}` : description.label,
      min: description.min,
      max: description.max,
      default: description.default as number,
      value: (module.params?.[at[2]] as number | undefined) ?? (description.default as number),
      ...(description.step === 1 ? { step: 1 as const } : {}),
      ...(description.unit === undefined ? {} : { unit: description.unit }),
    };
    this.project.edit(`Expose ${ref}`, () => this.project.editPatch(target, patch, [...parameters, row]));
  }

  /** The plug-in host of a WebCLAP device by its device ID, or `undefined` when no running track has it (while its track is still loading, after removal). */
  host(deviceId: string): WebClapHost | undefined {
    for (const track of this.tracks.values()) {
      const host = track.hosts.get(deviceId);
      if (host) return host;
    }
    return undefined;
  }

  /**
   * Audition the current audio clip through master output independently of Arrangement, replacing any running audition. It plays the clip window from its start, including trims, stretch and its gain envelope, for in-memory and file-backed clips, on the timeline or in a Session slot.
   * It goes through master volume, bypasses track devices and mixer settings, and leaves the Arrangement playhead and transport alone. `stopClipAudition()` cancels it, or let the clip finish; committing an edit that replaces the clip stops it.
   * With `range` it plays that part of the clip's whole recording instead (`project.clipRecording(clipId)`), in recording seconds, raw:
   * clip fades, gain automation, stretch and loop do not apply, and the range may reach outside the clip's window. It must satisfy
   * `0 <= start < end <= recording duration`, else a RangeError.
   */
  auditionAudioClip(clipId: string, options: { range?: { start: number; end: number } } = {}): Promise<void> {
    return this.audition.auditionClip(clipId, options);
  }

  /** Stop a running `auditionAudioClip`; does nothing when none plays. */
  stopClipAudition(): void {
    this.audition.stopClip();
  }

  /**
   * Repeat one project-second range over a group of audio and MIDI tracks, independently of Arrangement: the transport is not started, stopped or moved.
   * Omit `trackIds` to include every audio and MIDI track. Audio clips play straight to master output with their gain and fades, bypassing the track
   * devices and mixer; MIDI clips play into the track's own instrument, so they sound through its devices and mixer strip. One clock loops the range,
   * so short tracks stay silent until the next common repeat. A new clip or range audition replaces the previous one, and any edit to the selected
   * tracks' clips or notes stops it; stopping ends only the notes the audition started.
   */
  auditionRange(range: LoopRange, options: { trackIds?: readonly string[] } = {}): Promise<void> {
    return this.audition.auditionRange(range, options);
  }

  /**
   * Where the running audition is now, or null. `{ kind: "range", seconds }` is a project second inside the range, wrapped at each repeat;
   * `{ kind: "clip", seconds }` is seconds into the clip (or into the `range` of its recording) from its scheduled start, up to its duration.
   * It is null while the audition loads (before its audio start is fixed), when none plays, and after another audition replaced it. A plain
   * reader of the audio clock, not a cell: call it each animation frame. It does not subtract output latency.
   */
  auditionPosition(): AuditionPosition | null {
    return this.audition.position();
  }

  /** Stop a running `auditionRange`; does nothing when none plays. */
  stopRangeAudition(): void {
    this.audition.stopRange();
  }

  /**
   * Render a clip from its retained source and defer the project mutation to the caller's undo transaction. It borrows a `WaveStretchProcessor`; `ratio` is the desired length divided by the original length.
   * Call `apply()` on the prepared result inside the app's undo transaction (once), then await `workspace.flush()` if the next action depends on the applied render. Preparation leaves Project unchanged.
   * Moving, trimming, deleting or replacing the clip invalidates a prepared edit; preparing a newer result for that clip, cancelling `signal` and disposing the Workspace cancel outstanding work.
   * A clip stores its rendered playback plus the original audio window, and a later ratio always uses that original window. Ratio `1` without anchors restores it without a processor. The clip's position and ID stay, and fade lengths scale with the clip. Offline processing loads the selected source window into memory.
   * To warp a clip, pass strictly increasing interior `{ sourceFrame, outputFrame }` `anchors` and an anchor-capable processor. Trimming or splitting projects each cut back to a retained source frame and rebases interior anchors.
   */
  prepareAudioClipStretch(
    clipId: string,
    ratio: number,
    processor?: WaveStretchProcessor,
    options: { signal?: AbortSignal; anchors?: readonly WaveStretchAnchor[] } = {},
  ): Promise<PreparedClipStretch> {
    return this.stretch.prepare(clipId, ratio, processor, options);
  }

  /**
   * Wait for queued Project edits and fold live device state into the Project, serialized with sync.
   * Returns the Project, which is then safe to hand to a file codec.
   */
  async checkpoint(): Promise<Project> {
    if (this.disposed) throw new Error("Workspace is disposed.");
    // An edit that could not be applied is in cells.error; it is in the Project all the same.
    // A plug-in that still loads has no state to fold in.
    await this.settleEdits(false).catch(() => {});
    await this.pitchRenders.settled();
    await this.settleEdits(false).catch(() => {});
    if (this.disposed) throw new Error("Workspace is disposed.");
    await this.serialize(() => this.captureStates());
    return this.project;
  }

  /** @internal `checkpoint()` for a render, which also waits for the plug-ins of new tracks: it needs their latency. */
  async renderCheckpoint(): Promise<Project> {
    await this.settleEdits().catch(() => {});
    return this.checkpoint();
  }

  /** @internal Makes the stretch nodes warped clips need before an offline render starts. Await it after `play()` and before `startRendering()`. */
  prepareRender(): Promise<void> {
    return this.scheduler.warmWarps(this.tracks.values());
  }

  /** @internal Resolves when the audio and device messages scheduled by the transport so far are in place. An offline render awaits it while suspended. */
  renderSettled(): Promise<void> {
    return this.scheduler.settled();
  }

  private prefetchMediaAt(position: number): Promise<void> | undefined {
    return this.scheduler.prefetchMediaAt(
      this.tracks.values(),
      position,
      untracked(() => this.project.tempoMap),
    );
  }

  private async captureStates(): Promise<void> {
    const project = this.project;
    for (const track of project.tracks)
      for (const device of track.devices) {
        const host = this.host(device.id);
        const runtime = this.tracks.get(track.id);
        if (host && runtime?.deviceStates.get(device.id) === device.state) {
          const state = await host.saveState();
          if (this.disposed || this.project !== project) return;
          const currentTrack = () => project.tracks.find(({ id }) => id === track.id);
          if (currentTrack()?.devices.find(({ id }) => id === device.id)?.state !== device.state) continue;
          this.reflectProjectEdit(() => {
            captureDeviceState(project, device.id, state);
            const installed = currentTrack()?.devices.find(({ id }) => id === device.id);
            if (installed) runtime.deviceStates.set(device.id, installed.state);
          });
        }
      }
  }

  private schedule(window: TickWindow<Record<never, never>>): void {
    // File-backed media is scheduled further ahead than the window, so the tempo must be on the timeline that far too.
    let through = window.beat.end;
    for (let pass = 0; pass < 8; pass++) {
      this.extendLoopTempo(through);
      const next = this.timeline.timeToBeat(window.time.lookAheadEnd + 0.35);
      if (next <= through) break;
      through = next;
    }
    if (untracked(() => this.arrangement.value))
      this.scheduler.scheduleArrangement(this.tracks.values(), window, this.activeTempoMap, this.timeline, this.fold);
    for (const wrap of this.fold.wraps(window.beat.start, window.beat.end)) this.programLoopAutomation(this.timeline.beatToTime(wrap));
  }

  /** Arrangement switched while playing: off releases its sound on tracks no Session clip holds; on refills the look-ahead. */
  private arrangementChanged(on: boolean): void {
    if (this.disposed || this.clock.state.value !== "playing") return;
    if (on) this.scheduler.requestChase();
    if (!on) {
      this.cancelAudio();
      const now = this.context.currentTime;
      for (const track of this.tracks.values()) if (!track.session?.playingAt(now)) track.midi?.allNotesOff();
    }
    void this.clock.refresh();
  }

  /**
   * Silence every held note. A stop or a pause (`reset`) then puts the pedal, bend and the other performance controllers playback moved back to rest, so nothing
   * is left sounding or stuck down. A seek does not: the run that follows chases its position and sends only what differs from where the device is.
   */
  private allNotesOff(reset = true): void {
    this.liveNotes.forget();
    for (const track of this.tracks.values()) {
      for (const host of track.hosts.values()) host.allNotesOff();
      if (track.sampler || track.patch) track.midi?.allNotesOff();
    }
    if (this.disposing) return;
    if (reset) this.scheduler.resetControllers(this.context.currentTime);
    else this.scheduler.forgetPedals();
  }

  private cancelAudio(crossfade = false): void {
    this.scheduler.cancelAudio(undefined, crossfade);
  }

  /** Re-solves the mixer's compensation whenever a host's or the effects's latency changes. Replaces the track's earlier watch, so call it again when its hosts change. */
  private watchLatency(trackId: string, runtime: TrackRuntime): void {
    runtime.stopLatencyWatch?.();
    let first = true;
    runtime.stopLatencyWatch = effect(() => {
      ownLatency(runtime);
      // The first run only registers what to follow: the caller's routing pass solves the initial state.
      if (first) first = false;
      else if (!this.disposed && this.tracks.get(trackId) === runtime) untracked(() => this.mixer.applyLatency());
    });
  }

  private disposeTrack(runtime: TrackRuntime): void {
    runtime.stopLatencyWatch?.();
    runtime.session?.dispose();
    runtime.effects.dispose();
    for (const link of runtime.links.values()) link.dispose();
    for (const host of runtime.hosts.values()) host.dispose();
    runtime.sampler?.dispose();
    runtime.patch?.dispose();
    runtime.automationBinding?.dispose();
    for (const lane of runtime.lanes.values()) lane.binding.dispose();
    runtime.lanes.clear();
    runtime.widthPath?.dispose();
    runtime.automationGain.disconnect();
    runtime.input.disconnect();
    runtime.chain?.gate.disconnect();
    this.mixer.disposeStrip(runtime);
  }

  private disposeTracks(): void {
    for (const off of this.noteOff.splice(0)) off();
    this.sessionLauncher?.dispose();
    this.sessionLauncher = undefined;
    for (const runtime of this.tracks.values()) this.disposeTrack(runtime);
    this.tracks.clear();
    this.dropJoining();
    for (const id of [...this.building.keys()]) this.dropBuild(id);
    this.unbuilt.clear();
    this.scheduler.forget();
  }

  /** Disposes the built tracks nobody will join any more: all, or those that are not in `wanted`. */
  private dropJoining(wanted?: ReadonlyMap<string, unknown>): void {
    for (const [id, runtime] of this.joining) {
      if (wanted?.has(id)) continue;
      this.joining.delete(id);
      this.disposeTrack(runtime);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.stopWatchingProject?.();
    this.stopWatchingArrangement?.();
    this.touched.clear();
    this.suspensions.clear();
    // The devices go with the Workspace: there is nothing left to reset.
    this.disposing = true;
    this.stop();
    this.disposed = true;
    if (this.tempoTimer !== undefined) clearTimeout(this.tempoTimer);
    for (const run of [...this.pending]) run();
    this.audition.stop();
    this.stretch.abortAll();
    this.clock.dispose();
    this.scheduler.disposeWarps();
    this.levelMeters.dispose();
    this.disposeTracks();
    this.output.disconnect();
    this.ownedProject?.dispose();
    this.ownedProject = undefined;
  }
}

/** What a loaded plug-in says it is, or undefined when its features do not tell. One that is both (a vocoder with keys) plays notes. */
function pluginRole(host: WebClapHost): DeviceRole | undefined {
  const features = host.descriptor?.features ?? [];
  if (features.includes("instrument")) return "instrument";
  return features.includes("audio-effect") || features.includes("analyzer") ? "effect" : undefined;
}

const laneDriven = (runtime: TrackRuntime, deviceId: string, host: WebClapHost): ReadonlySet<string> =>
  new Set(host.parameterInfo.map(({ id }) => String(id)).filter((id) => runtime.automated.has(laneId(deviceId, id))));

/** A device's parameter table from a running plug-in's report: ranges and defaults from the plug-in, values from `stored` where it still has the parameter (and the value is inside the range), else the plug-in's own. */
function hostTable(host: WebClapHost, stored: readonly DeviceParameterRecord[]): readonly DeviceParameterRecord[] {
  return host.parameterInfo.map((info) => {
    const id = String(info.id);
    const record = stored.find((item) => item.id === id);
    const live = host.param(info.id)?.value ?? info.value;
    // A row from another application's `unit="normalized"` is a fraction of this plug-in's range.
    const mapped = record?.normalized ? info.min + record.value * (info.max - info.min) : undefined;
    const wanted = (info.step === 1 && mapped !== undefined ? Math.round(mapped) : mapped) ?? record?.value ?? live;
    return {
      id,
      name: xmlSafe(info.name),
      min: info.min,
      max: info.max,
      default: info.defaultValue,
      value: Math.min(info.max, Math.max(info.min, wanted)),
      ...(info.step === 1 ? { step: 1 as const } : {}),
    };
  });
}

/** `text` with every character XML 1.0 cannot carry (control characters, unpaired surrogates, U+FFFE and U+FFFF) replaced by `?`, so a plug-in's parameter name always fits the project file. */
function xmlSafe(text: string): string {
  return Array.from(text, (char) => {
    const code = char.codePointAt(0)!;
    return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000
      ? char
      : "?";
  }).join("");
}
