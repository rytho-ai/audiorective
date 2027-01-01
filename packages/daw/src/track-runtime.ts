import type { AutomationBinding, AutomationCurve, AutomationPoint } from "@audiorective/core/automation";
import type { WebClapHost } from "@audiorective/host/webclap";
import type { Sampler } from "@audiorective/core";
import type { StoredSampler } from "./stored-sampler";
import type { TrackSampler } from "./track-sampler";
import type { MidiSink } from "./midi-sink";
import type { Channel, Send } from "@audiorective/effects";
import type { EffectSlot, EffectMacroSettings } from "./effect-preset";
import type { TrackModulation } from "./modulation";
import type { TrackEffects } from "./track-effects";
import type { PatchInstrument } from "./rack-runtime";
import type { AudioTrackSession } from "./audio-track-session";
import type { AudioClipGainAutomation, ProjectTrack } from "./model";
import type { ControllerLane } from "./controller-lane";
import type { WidthPath } from "./width-path";
import type { DeviceParameterLink } from "./device-parameter-link";
import type { LaneTarget } from "./lane-targets";
import type { GeneratorPlayback } from "./generator-playback";
import type { Tuning } from "./tuning";

/** Seconds of media decoded and scheduled as one chunk. */
export const audioChunkSeconds = 2;

export type AudioHandle = {
  /** Opaque ID of the audio clip played by this handle. */
  clipId: string;
  /** Replaces live gain automation in recording seconds; undefined removes the curve. */
  setGainAutomation(automation: AudioClipGainAutomation | undefined): void;
  /** Withdraws scheduled audio and releases its sources and envelope nodes. */
  cancel(): void;
  /** Moves the stop to absolute AudioContext seconds, capped at the natural end; null restores the natural end. */
  setStop(time: number | null): void;
  /** Registers a callback for natural completion or cancellation; called immediately if already ended. */
  onEnded(listener: () => void): void;
};

export type AudioClipWindow = {
  /** Inclusive scheduling-window start in project seconds. */
  start: number;
  /** Exclusive scheduling-window end in project seconds. */
  end: number;
  /** Project-second boundary where playback must stop, or Infinity when this window imposes no stop. */
  stop: number;
  /** Converts project seconds in this window to absolute AudioContext seconds. */
  audioTime(seconds: number): number;
  /** Loop-cycle prefix for scheduled-source keys; empty before the first arrangement wrap. */
  keyPrefix: string;
  /** Arrangement beats of this window where the audio clock's tempo changes without a step in the tempo map: a tempo edit that takes effect a little after it is made. Default: none. */
  tempoBreaks?: readonly number[];
  /** The tempo (BPM) the audio clock plays at an arrangement beat of this window. Default: the tempo map's. */
  bpmAtBeat?(beat: number): number;
  /** The project seconds at AudioContext time `time`. Default: one project second per second from `start`. */
  secondsAt?(time: number): number;
};

/** One playing automation lane of a parameter (effect, WebCLAP device or mixer): its curve, the binding that schedules it on the parameter, and the points it was built from. */
export type LaneRuntime = {
  /** The lane's points as last applied, to tell an edited lane from an unchanged one. */
  points: readonly AutomationPoint[];
  /** The lane's curve in project seconds. */
  curve: AutomationCurve;
  /** Schedules the curve on the parameter on the audio clock. */
  binding: AutomationBinding;
  /** What the binding drives: the parameter's `AudioParam` or plug-in host, its scheduling target, and how to give it one value now. */
  drives: LaneTarget;
};

/** The live Web Audio and device state of one Project track. The Workspace owns the map of these. */
export type TrackRuntime = {
  /** The Project track's ID. */
  id: string;
  /** Track role used to decide audio, MIDI or bus playback. */
  kind: ProjectTrack["kind"];
  /** Current arrangement clips; audio and seconds MIDI clips use project seconds, other MIDI clips project beats. */
  clips: ProjectTrack["clips"];
  /** The track's MIDI controller lanes: Arrangement plays them beside its clips. */
  controllerLanes: readonly ControllerLane[];
  /** The table this track's notes sound with now: its own, else the song's, else `null` (12-TET). Notes keep their keys; playback sends the sounding pitch and cents. */
  tuning: Tuning | null;
  /** The notes the track's generator makes while Arrangement plays, beside its clips; MIDI tracks only. */
  generator?: GeneratorPlayback;
  /** Device topology keys used to detect when the live plug-in chain needs rebuilding. */
  deviceKeys: readonly string[];
  /** Last applied opaque plug-in state bytes, keyed by device ID. */
  deviceStates: Map<string, Uint8Array>;
  /** Live mixer strip providing level, pan, mute and metering. */
  channel: Channel;
  /** Native gain stage carrying track volume automation as a linear factor. */
  automationGain: GainNode;
  /** Owned built-in insert chain and its live macro controls. */
  effects: TrackEffects;
  /** Last applied ordered built-in insert settings. */
  effectSettings: readonly EffectSlot[];
  /** Last applied normalized macro values and target mappings. */
  macroSettings: readonly EffectMacroSettings[];
  /** The modulation last applied to the effects, to tell an edited one from an unchanged one. */
  modulationSettings: TrackModulation;
  /** Last bound track gain points in project seconds; omitted before binding. */
  automationPoints?: readonly AutomationPoint[];
  /** Track gain curve in project seconds; omitted when no automation is bound. */
  automationCurve?: AutomationCurve;
  /** Schedules the track gain curve on the audio clock; omitted when no automation is bound. */
  automationBinding?: AutomationBinding;
  /** Playing parameter automation lanes, by `laneId(deviceId, parameterId)`; a lane that cannot play (dry slot, plain Param, a send that is not wired yet) has no entry. */
  lanes: Map<string, LaneRuntime>;
  /** The lanes (`laneId`) whose parameters keep what the lane gives them instead of the stored value: the effects, the mixer and the plug-in links skip them. Updated with the lanes, and not holding a lane `workspace.suspendAutomation` has taken over. */
  automated: ReadonlySet<string>;
  /** Currently connected output bus input or master input; omitted before routing is connected. */
  outputDestination?: AudioNode;
  /** Name of this track's receive point on the workspace SendBus. */
  sendName: string;
  /** Live post-fader sends keyed by opaque destination bus ID. */
  sends: Map<
    string,
    {
      /** Destination bus runtime receiving this post-fader send. */
      target: TrackRuntime;
      /** Live send level control and connection into the destination bus. */
      send: Send;
    }
  >;
  /** Input node feeding this track device chain or mixer path. */
  input: AudioNode;
  /** Audio Session clip playback helper for non-bus tracks; omitted for bus tracks. */
  session?: AudioTrackSession;
  /** Loaded WebCLAP host instances keyed by opaque device ID. */
  hosts: Map<string, WebClapHost>;
  /** Stops the subscription that re-solves latency compensation when this track's hosts or effects change their latency. */
  stopLatencyWatch?: () => void;
  /** Keeps each running device's parameter table and its plug-in equal, by device ID. */
  links: Map<string, DeviceParameterLink>;
  /** The wired device chain: its edges and the gate that feeds the effects, so a changed chain can fade in over the one it replaces. */
  chain?: {
    /** Gain stage used to fade a replacement device chain into the effects. */
    gate: GainNode;
    /** Ordered source/destination connections owned by this device chain. */
    edges: ReadonlyArray<readonly [AudioNode, AudioNode]>;
    /** What each device is fed by, through a gain of its own, by the device's input and in chain order: a device that stays in a changed chain crosses from its old source to its new one. */
    feeds: ReadonlyMap<AudioNode, Readonly<{ from: AudioNode; gain: GainNode }>>;
    /** Set while this chain takes over from the one before: `"cross"` when both sound meanwhile, `"order"` when the track makes way for a moment. */
    changing?: "cross" | "order";
    /** Completes a change of order that still waits for the old chain to fade out. */
    settle?: () => void;
  };
  /** How many channels the track's own sources carry, as last measured in the graph (instrument sounds and buses; audio tracks read it from their clips). */
  sourceWidth?: 1 | 2;
  /** The stereo way into the strip, built the first time a device change switches the track between mono and stereo. */
  widthPath?: WidthPath;
  /** Where the track's MIDI plays: its first instrument plug-in, or its built-in instrument. */
  midi?: MidiSink;
  /** The audio time of the last notes an edit started under the playhead: a little ahead of now when they were sent. */
  notesStartAt?: number;
  /** The sampler the track plays when it has no instrument plug-in: built from `WorkspaceOptions.instruments`, else from the track's saved sampler (a `StoredSampler`). */
  sampler?: Sampler | StoredSampler;
  /** The patch instrument the track plays when it has no instrument plug-in and no `instruments` entry: its rack and MIDI sink. Rebuilt when the track's patch gains or loses voices. */
  patch?: PatchInstrument;
  /** The voices of the track's patch instrument (`ProjectTrack.patch`) as last applied, 0 for none, to notice a change. */
  patchVoices: number;
  /** The track's saved sampler (`ProjectTrack.sampler`) as last applied, to notice a change. */
  savedSampler: TrackSampler | null;
};
