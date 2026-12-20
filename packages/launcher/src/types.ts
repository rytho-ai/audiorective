import type { BeatTiming, CancellableEvent, Sound } from "@audiorective/core";

/** What a transport hands a scheduler when it attaches (the part of a clock's `SchedulerHandle` a clip's own scheduler may use). */
export type TransportHandle = Readonly<{
  /** Retracts and refills this scheduler's pending events after an edit. */
  refresh(): void;
  /** Stops following the transport and cancels this scheduler's owned events. */
  detach(): void;
  /** The beats the launcher clip's `loop` and `length` repeat every, or null when the clip does not loop (or has no `length`). A scheduler that loops itself, such as a `MidiClip`, follows it. */
  loopBeats(): number | null;
  /** The audio-context time now. */
  now(): number;
}>;

/** The part of a transport window `schedule` reads. Internal to transports: `clock.attach(launcher)` passes it; applications never build one. */
export type TransportWindow = Readonly<{
  /** Clip-relative scheduling interval in quarter-note beats, half-open [start, end). */
  beat: {
    /** Inclusive lower boundary in quarter-note beats. */
    start: number;
    /** Exclusive upper boundary in quarter-note beats. */
    end: number;
  };
  /** `current`: the audio-context time of the tick, in seconds. */
  time: {
    /** Absolute AudioContext seconds at this scheduling tick. */
    current: number;
  };
  /** Registers an event at absolute AudioContext `when` seconds for transport cancellation. */
  own(event: CancellableEvent, when: number): void;
}>;

/** Why a transport resets its schedulers: it started, stopped, paused or jumped, or the scheduler is leaving. */
export type ResetReason = "start" | "stop" | "pause" | "seek" | "detach";

/** One change of the transport as a clock reports it: `when` is the audio time it takes effect, `beat` the beat position there. */
export type TransportChange = Readonly<{
  /** Transport operation that produced this notification; used to retime pending work. */
  type: "start" | "stop" | "pause" | "resume" | "seek" | "tempo";
  /** Absolute AudioContext seconds at which the change takes effect. */
  when: number;
  /** Quarter-note transport beat position at the effective audio time. */
  beat: number;
}>;

/** The tempo curve of the transport a launcher follows (a clock's `timeline.bpm`). */
export type TransportTempo = Readonly<{
  /** Current tempo in quarter-note beats per minute. */
  readonly value: number;
  /** Tempo in BPM at audio-context `time` (seconds). */
  valueAtTime(time: number): number;
  /** Sets the tempo to `value` BPM at audio-context `time` (seconds). */
  setValueAtTime(value: number, time: number): unknown;
  /** Drops tempo changes scheduled at or after audio-context `time` (seconds). */
  cancelScheduledValues(time: number): unknown;
}>;

/** What a launcher learns about the clock it is attached to (a clock's `SchedulerHandle`). */
export type TransportAttachment = Readonly<{
  /** Borrowed beat/audio-time mapping and live tempo curve. */
  timeline: BeatTiming & {
    /** Live tempo curve in quarter-note beats per minute. */
    readonly bpm: TransportTempo;
  };
  /** Borrowed transport-state reader; never mutated by the scheduler. */
  state: Readonly<{
    /** Current playback phase: stopped, playing or paused. */
    readonly value: "stopped" | "playing" | "paused";
  }>;
  /** Borrowed meter reader used to resolve bar-based note values: the starting signature. */
  meter: Readonly<{
    /** Meter tuple [numerator, denominator]; [4, 4] means four quarter notes per bar. */
    readonly value: readonly [number, number];
  }>;
  /**
   * Optional bar lines of the transport (a clock's `bars`): when present, a bar-based quantize or length ("1m", "2m") follows every signature change instead of the starting `meter`.
   * Without it, bars are `meter` bars from beat 0.
   */
  bars?: Readonly<{
    /** The first bar line at or after `beat`; with `every` above 1, only a line that starts a bar whose number is a multiple of it. */
    ceilToBar(beat: number, every?: number): number;
    /** The beat `bars` whole bars after `beat`, keeping its place in the bar. */
    advanceBars(beat: number, bars: number): number;
  }>;
  /** Optional bar arithmetic of the transport (a clock's `meterMap`): replaced whenever a signature changes. A launcher watches it so a waiting bar-quantized launch follows the edit. */
  meterMap?: Readonly<{
    /** The current bar arithmetic; a new object whenever the signature changes. */
    readonly value: unknown;
  }>;
  /** Retracts and refills this scheduler's pending events after an edit. */
  refresh(): void;
  /** Revokes events scheduled at or after audio-context `time` (seconds). */
  cancelFrom(time: number): void;
  /** Stops following the transport and cancels this scheduler's owned events. */
  detach(): void;
}>;

/** A scheduler a launcher can be attached as: `clock.attach(launcher)`. */
export type Scheduler = {
  /** Fills one half-open quarter-note beat window and registers cancellable events with own. */
  schedule(window: TransportWindow, timing: BeatTiming): void;
  /** Optional notification after transport cancellation; reason distinguishes restart, jump and detach. */
  reset?(reason: ResetReason): void;
  /** Optional notification after a transport change has been applied. */
  transport?(change: TransportChange): void;
};

/** "none" starts at once; otherwise the next boundary: "1m" the next bar line of the clock (a bar of `clock.meter`, 4 beats in 4/4, through every `clock.meterChanges` signature), "2m" every second bar, "4n" a beat, "8n" half a beat. A call exactly on a boundary starts there, not on the next one. */
export type Quantize = "none" | `${number}m` | `${number}n`;

/** A length: seconds, or a note value ("1m" is a bar, "4n" a beat) measured at the tempo when the clip starts; bars are counted from where the clip starts, through the clock's signature changes. */
export type ClipLength = number | Exclude<Quantize, "none">;

/**
 * A scheduler a clip can play. The launcher routes its sound into the track's output: for a `StepSequencer` it connects every lane's output to the clip's gain on the track
 * (the caller does not call `lanes.x.connect`); for another scheduler that has `connect(node)` it calls `connect` once. A scheduler with neither makes no sound of its own (it drives something else).
 * It sees windows whose beat 0 is the clip's start, so a loop is the scheduler's own loop or a `length` period; the clip's `pitch` is not applied to it, `gainDb` is. Do not also `clock.attach` it.
 * Switching, stopping and replacing land on the boundary beat with no doubled or missing hit. Several pattern clips playing at once share the launcher's one scheduler on the clock; a switch inside the look-ahead retracts
 * the launcher's events from the boundary and feeds every playing pattern clip again, and another scheduler attached to the same clock is untouched. Edits to a playing pattern re-queue the look-ahead through its own `attached` handle.
 */
export type ClipScheduler = {
  /** Fills one clip-relative half-open beat window; beat 0 is the clip's start. */
  schedule(window: TransportWindow, timing: BeatTiming): void;
  /** Optional notification when this clip's scheduled playback is reset. */
  reset?(reason: ResetReason): void;
  /** Optional attachment callback; a returned cleanup runs when the scheduler leaves. */
  attached?(handle: TransportHandle): void | (() => void);
  /** Optional whole-scheduler output routing; used when no lane outputs are exposed. */
  connect?(destination: AudioNode): unknown;
  /** Optional per-lane outputs; the launcher connects each to the clip's track path. */
  readonly lanes?: Readonly<
    Record<
      string,
      {
        /** Routes this lane's audio to the supplied destination and returns the connected node. */
        connect(node: AudioNode): AudioNode;
      }
    >
  >;
};

/** A clip: an AudioBuffer, or options with one of `buffer`, `sound` or `scheduler`. A buffer alone plays once. */
export type ClipSpec = AudioBuffer | ClipOptions;

/**
 * How a clip reacts: "trigger" starts it; "gate" plays while held (`release()` ends it); "toggle" stops it when launched while playing or waiting;
 * "repeat" restarts it every `repeatBeats` while held. A gate or repeat clip started without a press (by `launchScene` or a follow) has nothing to release:
 * a gate plays like a trigger, a repeat retriggers until the track is stopped or another clip replaces it.
 */
export type ClipMode = "trigger" | "gate" | "toggle" | "repeat";

/** One outcome of a clip's `follow`, picked with probability weight / sum of the weights of `next`. */
export type FollowTarget = {
  /**
   * A slot index (0 is the first clip), the track's "next" or "previous" filled slot (wrapping) or a random other clip, or "stay": nothing is launched and the clip carries on
   * (a loop keeps looping, a one-shot ends at its end). A looping clip re-arms its follow and draws again `after` later; a one-shot does not (it draws again when the clip next starts).
   */
  clip: number | "next" | "previous" | "random" | "stay";
  /** Relative, so weights summing to 100 read as percentages. Default 1. */
  weight?: number;
};

/**
 * How a buffer clip follows the transport tempo. "repitch" plays at clock tempo / `bpm` times its natural speed (pitch moves with it); "stretch" plays at the same speed through a
 * Signalsmith Stretch node, so the pitch stays; false always plays at natural speed. A scene `tempo`, a `clock.bpm` step and a `clock.bpm` ramp move a warped clip too (a stretch clip follows a ramp in steps of
 * a quarter of a second). With "stretch", `clip.pitch` shifts the pitch only and the clip keeps its speed. A stretch clip needs the optional peer `signalsmith-stretch`; without it (or with
 * `LauncherOptions.stretch` false) it plays by repitch and `LauncherOptions.warn` is called once. A stretch clip holds a copy of its buffer in its node while it is in use, about 46 MB for 2 minutes of
 * stereo, and gives it up after 20 idle seconds.
 */
export type ClipWarp = "repitch" | "stretch" | false;

/** A loop: `true` repeats the whole material, a region repeats [startBeat, endBeat) of it (material beats from the first beat). */
export type LoopSetting =
  | boolean
  | {
      /** Inclusive repeat-region boundary in quarter-note material beats. */
      startBeat: number;
      /** Exclusive repeat-region boundary in quarter-note material beats. */
      endBeat: number;
    };

/** A follow action: `after` the clip's start one of `next` is picked by weight. */
export type FollowSetting = {
  /** Delay from the clip's start in seconds, or a tempo-aware note value such as "1m". */
  after: ClipLength;
  /** Weighted follow outcomes; "stay" keeps the current clip without launching another. */
  next: readonly FollowTarget[];
};

/** Every option a clip can change after construction, with defaults filled in; `null` means unset. */
export type ClipSettings = Readonly<{
  /** Resolved display text; defaults to the track name and slot number. */
  name: string;
  /** Resolved repeat rule; false plays once, true repeats all material, a range is half-open. */
  loop: LoopSetting;
  /** null: a buffer's own length, else endless. */
  length: ClipLength | null;
  /** Initial position in quarter-note material beats; defaults to 0. */
  offsetBeats: number;
  /** null: follows `launcher.quantize`. */
  quantize: Quantize | null;
  /** Press/release response; defaults to "trigger". */
  mode: ClipMode;
  /** Retrigger interval in quarter-note beats for repeat mode; defaults to 1. */
  repeatBeats: number;
  /** Probability of accepting a launch, 0..1; defaults to 1. */
  chance: number;
  /** Weighted follow action; null disables automatic follow launches. */
  follow: FollowSetting | null;
  /** Preserve the playing clip's material phase on launch; defaults to false. */
  legato: boolean;
  /** Tempo of a buffer's material; the clock tempo when the clip was created (or attached) for a buffer clip without `bpm`, unused otherwise. */
  bpm: number;
  /** Tempo-following rule for buffers; defaults to "repitch", "stretch" keeps the pitch, false keeps natural speed. */
  warp: ClipWarp;
}>;

/** What `Clip.configure` takes: any subset of `ClipSettings`, writable so a patch can be built field by field; a nullable setting accepts `null`. */
export type ClipPatch = { -readonly [K in keyof ClipSettings]?: ClipSettings[K] } & {
  /** Buffer clips: replaces the audio. A playing clip swaps to it at once, at the same position and without a gap (so an overdubbed or punched loop takes over seamlessly); `bpm` and the other settings stay. */
  buffer?: AudioBuffer;
};

/**
 * One clip, from exactly one of `buffer`, `sound` or `scheduler`. `sound` takes a `Sound`: a buffer plays like `buffer`; a factory is one hit held for the clip's `length` (endless without one, or while it loops),
 * built with `hit.pitch` = the clip's `pitch` at its start and released over the shared 5 ms fade when the clip ends. Material is measured in beats from its first beat (a buffer's seconds x `bpm` / 60; a factory or scheduler
 * clip's beats are transport beats), and one rule relates the options: the material is [0, `length`) (a buffer's own length when `length` is not given, endless for a factory or
 * scheduler); `loop` picks the part that repeats (`true`: all of it, a region: that region of a buffer; a factory or scheduler clip loops its whole `length`); `offsetBeats` only
 * says where the first pass begins inside the material; `bpm` only converts a buffer's seconds into material beats.
 */
export type ClipOptions = {
  /** Display name. Default "<track> <slot number>", e.g. "bass 2". */
  name?: string;
  /** Play until stopped or replaced, or repeat only the region [startBeat, endBeat) of the material, in material beats from its first beat. Default false: play once, then the clip is stopped. */
  loop?: LoopSetting;
  /** The material's length: where a one-shot ends and where a loop of a factory or scheduler clip wraps. A buffer uses its own duration (a shorter `length` cuts it); a factory or scheduler one-shot never ends by itself without it. A note value counts transport beats from the start, so a later tempo change moves its end in time. */
  length?: ClipLength;
  /** Where playback begins, in beats of the material (see `bpm`); 0 is its first beat (beat 2 is 1). A scheduler clip always begins at its beat 0. Default 0. */
  offsetBeats?: number;
  /** Overrides `launcher.quantize` for this clip's launch, stop and release. Not used when the clip starts through `launchScene`, which has one boundary for all its clips. */
  quantize?: Quantize;
  /** Start value of `clip.gainDb` (decibels). Default 0. */
  gainDb?: number;
  /** Start value of `clip.pitch` (semitones). Default 0. */
  pitch?: number;
  /** Default "trigger". */
  mode?: ClipMode;
  /** Interval of mode "repeat", in beats. Default 1. */
  repeatBeats?: number;
  /** Probability 0..1 that a launch of this clip happens, drawn from `launcher.seed`; a failed draw leaves what plays untouched and dispatches "skipped". Default 1. */
  chance?: number;
  /**
   * `after` the clip's start (time or note value) one of `next` is picked, by weight, and launched on this clip's track, replacing it; "stay" picks nothing.
   * A pending follow is cancelled when the clip is stopped, replaced (any launch on the track, including its own follow), the clock stops or seeks, or the clip is cancelled;
   * it is frozen by pause and continues on resume, like everything the launcher waits for (see `ClipLauncher`).
   */
  follow?: FollowSetting;
  /** Default of `launch({ legato })` for this clip. */
  legato?: boolean;
  /** Buffer clips: the tempo the buffer was recorded at, which sets its beat grid (a 4-beat loop at 120 is 2 s). Default the clock tempo when the clip is created (for a clip made before `clock.attach`, when it is attached). */
  bpm?: number;
  /** Buffer clips: how the clip follows tempo changes and ramps of the transport, scene tempo included. Default "repitch": it plays at clock tempo / `bpm` times its natural speed, so every buffer clip follows the song tempo; "stretch" does the same and keeps the pitch (see `ClipWarp`); `false` plays at its own speed. */
  warp?: ClipWarp;
} & (
  | {
      /** Decoded material to play; mutually exclusive with sound and scheduler. */
      buffer: AudioBuffer;
    }
  | {
      /** Buffer or event factory to play; mutually exclusive with buffer and scheduler. */
      sound: Sound;
    }
  | {
      /** Borrowed event scheduler; mutually exclusive with buffer and sound. */
      scheduler: ClipScheduler;
    }
);

/** One scene: the clips at one slot across all tracks. */
export interface SceneSpec {
  /** Optional display text; omitted to use the launcher's generated scene name. */
  name?: string;
  /** BPM the transport changes to at the scene's boundary; warped audio clips follow it. */
  tempo?: number;
}

/** What caused a launch or stop: a clip `launch`, a `scene` launch, a clip's `follow`, a gate or repeat `release`, a `repeat` retrigger, or a track `stop`. */
export type LaunchSource = "launch" | "scene" | "follow" | "release" | "repeat" | "stop";

/** A number in [0, 1) fixed by the seed, this request and `key`. */
export type Random = (key?: number | string) => number;

/** What a host returns from `onSchedule` to follow one change. */
export interface ScheduleHandle {
  /**
   * The change was withdrawn, replaced or reset before `when` (also when the tempo changed while it waited: the launcher then calls `onSchedule` again with the new `when`):
   * undo what the host scheduled. Never runs after `commit`.
   */
  cancel?(): void;
  /** `when` has arrived. */
  commit?(): void;
  /** The change was already underway and the launcher silenced the track: the clock stopped or seeked, the launcher was detached, or the clip was removed with `setClip`. A pause does not call it. */
  reset?(): void;
}

export interface LaunchOptions {
  /** Overrides the clip's `quantize`, then `launcher.quantize`, for this call. */
  quantize?: Quantize;
  /** Start the new clip where the playing one has reached at the boundary (its position within its loop), not at its `offsetBeats`. Default the clip's `legato`. */
  legato?: boolean;
  /**
   * `clip.launch` only: start the clip as if it had started at transport beat `at` (no quantize): a beat still ahead starts there; a beat already past starts now, from its `offsetBeats`
   * advanced by the beats elapsed since `at` (wrapped by the loop), so a take that resolved late loops in phase. It applies to buffer clips; `legato` takes precedence.
   */
  at?: number;
}

/** "queued" when a launch or stop is accepted, "started" and "ended" when it takes effect, "cancelled" when withdrawn, "skipped" when a draw or `transform` dropped it. */
export type ClipEventType = "queued" | "started" | "ended" | "cancelled" | "skipped";
