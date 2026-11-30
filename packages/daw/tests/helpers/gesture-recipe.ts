// The "Keep a knob movement as automation" recipe of docs/daw.md as one reusable object, so the tests exercise the same code an app writes: suspend on pointer down, write directly and
// record on input, merge into the lane on pointer up. Keep it in step with the doc example; `set`, `keep` and `discard` stand for the input and pointerup handlers.
import type { AutomationPoint } from "@audiorective/core/automation";
import { splitMixerDeviceId, type Project, type Workspace } from "../../src";

export type Recorded = { time: number; value: number };

/** `existing` with `recorded` written over its span: points from the first to the last recorded time are replaced, the others stay. */
export function mergeSpan(existing: readonly AutomationPoint[], recorded: readonly Recorded[]): AutomationPoint[] {
  const byTime = new Map<number, number>();
  for (const { time, value } of recorded) byTime.set(time, value); // points at one time collapse to the last
  const times = [...byTime.keys()].sort((a, b) => a - b);
  if (!times.length) return [...existing];
  const kept = existing.filter(({ time }) => time < times[0]! || time > times[times.length - 1]!);
  return [...kept, ...times.map((time) => ({ time, value: byTime.get(time)!, shape: "linear" as const }))].sort((a, b) => a.time - b.time);
}

/** One recorded movement of a value: what the doc recipe does between pointer down and pointer up. */
export function recordGesture(workspace: Workspace, project: Project, target: { deviceId: string; parameterId: string; author?: string }) {
  const { deviceId, parameterId, author } = target;
  const mixer = splitMixerDeviceId(deviceId);
  const volume = !!mixer && parameterId === "volume";
  const trackId = mixer ? mixer.trackId : project.parameterAutomationTarget(deviceId, parameterId).trackId;
  const faderAtStart = project.tracks.find((item) => item.id === trackId)!.volume;
  const resume = workspace.suspendAutomation({ deviceId, parameterId });
  const recorded: Recorded[] = [];
  const write = (value: number): number => {
    if (volume) project.setTrackVolume(trackId, value);
    else if (mixer && parameterId === "pan") project.setTrackPan(trackId, value);
    else if (mixer) project.setTrackSendGain(trackId, parameterId.slice("send:".length), value);
    else return project.setDeviceParameter(deviceId, parameterId, value);
    return value;
  };
  return {
    set(value: number) {
      recorded.push({ time: workspace.position, value: write(value) });
    },
    keep() {
      try {
        if (!recorded.length) return;
        const track = project.tracks.find((item) => item.id === trackId)!;
        const options = author === undefined ? {} : { author };
        if (volume) {
          if (!(faderAtStart > 0)) throw new Error("a fader that began at 0 cannot be kept");
          const relative = recorded.map(({ time, value }) => ({ time, value: value / faderAtStart }));
          project.edit(
            "Keep volume gesture",
            () => {
              project.setVolumeAutomation(trackId, mergeSpan(track.volumeAutomation, relative));
              project.setTrackVolume(trackId, faderAtStart);
            },
            options,
          );
        } else {
          const lane = track.parameterAutomation.find((item) => item.deviceId === deviceId && item.parameterId === parameterId);
          project.edit(
            `Keep ${parameterId} gesture`,
            () => project.setParameterAutomation(deviceId, parameterId, mergeSpan(lane?.points ?? [], recorded)),
            options,
          );
        }
      } finally {
        resume();
      }
    },
    discard: resume,
  };
}
