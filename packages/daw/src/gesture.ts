import type { AutomationPoint } from "@audiorective/core/automation";
import { splitMixerDeviceId } from "./device-parameters";
import { laneId } from "./lane-targets";
import type { Project } from "./model";

/** What a gesture records: the parameter, by its device and parameter ID, and who made it. */
export type GestureOptions = Readonly<{
  /** `rackDeviceId(trackId, slotId)`, a WebCLAP device ID, or `mixerDeviceId(trackId)`. */
  deviceId: string;
  /** The parameter, as `setParameterAutomation` takes it; with `mixerDeviceId(trackId)` also `volume`, which keeps into the track's volume curve. */
  parameterId: string;
  /** Recorded on the Undo step `keep()` makes (`project.undo({ author })` can pick it out). */
  author?: string;
}>;

/**
 * One knob or fader movement being recorded (`workspace.gesture`). `set(value)` writes the value now and notes it with the transport position; `keep()` writes the movement into the parameter's lane as one Undo step;
 * `discard()` drops the recording. Exactly one of `keep()` and `discard()` ends it, and an open gesture holds the parameter's lane off, so always end it.
 */
export type GestureHandle = Readonly<{
  /** The device the gesture records on. */
  deviceId: string;
  /** The parameter the gesture records. */
  parameterId: string;
  /** Whether `keep()` or `discard()` has been called. */
  readonly ended: boolean;
  /** Writes `value` (in the parameter's own units) as a direct value write: heard at once, no Undo step, no new version. Records `{ time: position now, value }`. Throws for a value the parameter does not take. */
  set(value: number): void;
  /** Writes the recorded span into the lane (replacing its points inside the span, keeping the ones outside) as one Undo step, and ends the gesture. Nothing recorded writes nothing. */
  keep(): void;
  /** Ends the gesture without writing a lane. The value last `set` stays as the stored value. */
  discard(): void;
}>;

/** What a gesture needs from its Workspace. */
export type GestureHost = Readonly<{
  project: Project;
  /** Where playback is, in project seconds. */
  position(): number;
  /** Takes the lane `key` (`laneId`) off the parameter until the returned function gives it back. */
  hold(key: string): () => void;
}>;

/**
 * `existing` lane points with the recorded `span` written over them: the points of `existing` inside the span (first to last recorded time, both inclusive) are replaced by the recorded ones, the others stay.
 * Recorded points at one time collapse to the last, so a gesture with no transport movement leaves a single point. Returns the merged points sorted by time.
 */
export function mergeGestureSpan(
  existing: readonly AutomationPoint[],
  recorded: readonly Readonly<{ time: number; value: number }>[],
): AutomationPoint[] {
  const byTime = new Map<number, number>();
  for (const { time, value } of recorded) byTime.set(time, value);
  const times = [...byTime.keys()].sort((a, b) => a - b);
  if (!times.length) return [...existing];
  const [start, end] = [times[0], times[times.length - 1]];
  const kept = existing.filter(({ time }) => time < start || time > end);
  return [...kept, ...times.map((time) => ({ time, value: byTime.get(time)!, shape: "linear" as const }))].sort((a, b) => a.time - b.time);
}

/** Opens a gesture on `options`' parameter: validates it, takes its lane off, and records what `set` writes. See `Workspace.gesture`. */
export function openGesture(host: GestureHost, options: GestureOptions): GestureHandle {
  const { project } = host;
  const { deviceId, parameterId } = options;
  const author = options.author;
  if (typeof deviceId !== "string" || typeof parameterId !== "string") throw new TypeError("Workspace gesture needs a deviceId and a parameterId.");
  const mixer = splitMixerDeviceId(deviceId);
  const volume = !!mixer && parameterId === "volume";
  let trackId: string;
  if (volume) {
    if (!project.tracks.some((track) => track.id === mixer.trackId))
      throw new Error(`Workspace gesture needs an existing device; "${deviceId}" does not exist.`);
    trackId = mixer.trackId;
  } else trackId = project.parameterAutomationTarget(deviceId, parameterId).trackId;
  const base = project.tracks.find((track) => track.id === trackId)!.volume;
  const write = (value: number): number => {
    if (volume) {
      project.setTrackVolume(trackId, value);
      return value;
    }
    if (mixer && parameterId === "pan") {
      project.setTrackPan(trackId, value);
      return value;
    }
    if (mixer) {
      project.setTrackSendGain(trackId, parameterId.slice("send:".length), value);
      return value;
    }
    return project.setDeviceParameter(deviceId, parameterId, value);
  };
  const release = host.hold(laneId(deviceId, parameterId));
  const recorded: Array<{ time: number; value: number }> = [];
  let ended = false;
  const end = () => {
    ended = true;
    release();
  };
  const open = () => {
    if (ended) throw new Error("Workspace gesture has ended.");
  };
  return {
    deviceId,
    parameterId,
    get ended() {
      return ended;
    },
    set(value) {
      open();
      recorded.push({ time: host.position(), value: write(value) });
    },
    keep() {
      open();
      try {
        if (!recorded.length) return;
        const track = project.tracks.find((item) => item.id === trackId)!;
        // The volume curve multiplies the fader, which this gesture moved: the curve takes the movement relative to where the fader began, and the fader goes back there.
        if (volume && !(base > 0))
          throw new Error(`Workspace gesture cannot keep a volume that started at 0; raise "${trackId}" above 0 before the gesture.`);
        const points = volume ? recorded.map(({ time, value }) => ({ time, value: value / base })) : recorded;
        const label = `Keep ${volume ? "volume" : parameterId} gesture`;
        project.edit(
          label,
          () => {
            if (volume) {
              project.setVolumeAutomation(trackId, mergeGestureSpan(track.volumeAutomation, points));
              project.setTrackVolume(trackId, base);
            } else {
              const lane = track.parameterAutomation.find((item) => item.deviceId === deviceId && item.parameterId === parameterId);
              project.setParameterAutomation(deviceId, parameterId, mergeGestureSpan(lane?.points ?? [], points));
            }
          },
          author === undefined ? {} : { author },
        );
      } finally {
        end();
      }
    },
    discard() {
      open();
      end();
    },
  };
}
