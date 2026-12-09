import { audioParamTarget, curveProgress, type AutomationPoint, type AutomationTarget } from "@audiorective/core/automation";
import { curveKnots } from "@audiorective/core/internal";
import type { WebClapHost, WebClapParamRun } from "@audiorective/host/webclap";

/**
 * What a parameter automation lane drives: the target its `AutomationBinding` programs, how to give the parameter one value now (a stopped transport shows the lane at its position),
 * and `source`, the thing driven (an `AudioParam`, or a plug-in host), so a lane whose source was replaced is rebuilt.
 */
export type LaneTarget = Readonly<{
  /** The native AudioParam or the WebCLAP host this lane drives; a lane keeps its binding only while this stays the same object. */
  source: object;
  /** Schedules the lane's curve on the audio clock. */
  target: AutomationTarget;
  /** Gives the parameter `value` now. */
  set(value: number): void;
}>;

/** The key of one lane within a track: its device ID and parameter ID (neither holds a NUL). */
export const laneId = (deviceId: string, parameterId: string) => `${deviceId}\u0000${parameterId}`;

/** A lane on a native `AudioParam` (pan, a send level, a built-in or custom effect parameter). Audio-rate: sample-accurate segments scheduled on the param itself. */
export function audioParamLane(param: AudioParam, context: Pick<BaseAudioContext, "currentTime">): LaneTarget {
  return {
    source: param,
    target: audioParamTarget(param),
    // Events left on the param (a smoothed write that has not finished) are dropped first, or they would pull the value away from this one.
    set: (value) => {
      param.cancelAndHoldAtTime(context.currentTime);
      param.setValueAtTime(value, context.currentTime);
    },
  };
}

/**
 * Seconds between the values a WebCLAP parameter lane gives the plug-in along a linear segment. A plug-in parameter is a value event, not an audio-rate signal, so a ramp is a staircase of
 * these steps (10 ms: finer than a control can be heard to move, 480 frames at 48 kHz); each step lands on its own sample, and a "hold" segment is one value.
 */
export const WEBCLAP_LANE_STEP_SECONDS = 0.01;
/** Closest two values of a bent segment's knots may be to each other in `laneEvents`: 0.1 ms, a few samples. */
const LANE_KNOT_GAP_SECONDS = 1e-4;

/**
 * The timed values that play `points` (relative seconds from zero, as `AutomationBinding` hands them to a target) from absolute audio time `when`: every point at its time, and along each linear segment
 * a value every `step` seconds (the segment's own end is the next point). `snap` fits a value to the parameter (its range, its step grid). A value equal to the one before it is not repeated.
 */
export function laneEvents(
  points: readonly AutomationPoint[],
  when: number,
  snap: (value: number) => number = (value) => value,
  step = WEBCLAP_LANE_STEP_SECONDS,
): Array<{ when: number; value: number }> {
  const events: Array<{ when: number; value: number }> = [];
  const push = (time: number, value: number) => {
    const fitted = snap(value);
    if (events.length && events[events.length - 1].value === fitted) return;
    events.push({ when: when + time, value: fitted });
  };
  points.forEach((point, index) => {
    push(point.time, point.value);
    const next = points[index + 1];
    if (!next || point.shape !== "linear") return;
    const length = next.time - point.time;
    // Steps are counted from the segment's start, so a long lane does not accumulate a rounding drift.
    if (!point.curve) {
      for (let k = 1; k * step < length - 1e-9; k++) push(point.time + k * step, point.value + ((next.value - point.value) * (k * step)) / length);
      return;
    }
    // A bent segment also gets a value at each knot of its approximation, so its steep end is not skipped between two steps; a knot within 0.1 ms of another value is the same event to a plug-in (a few samples).
    const offsets: number[] = [];
    for (let k = 1; k * step < length - 1e-9; k++) offsets.push(k * step);
    for (const knot of curveKnots(point.curve)) if (knot > 0 && knot < 1) offsets.push(knot * length);
    let last = 0;
    for (const offset of offsets.sort((a, b) => a - b)) {
      if (offset - last < LANE_KNOT_GAP_SECONDS || length - offset < LANE_KNOT_GAP_SECONDS) continue;
      last = offset;
      push(point.time + offset, point.value + (next.value - point.value) * curveProgress(offset / length, point.curve));
    }
  });
  return events;
}

/**
 * A lane on a WebCLAP plug-in parameter: the values of the curve go to the plug-in as timed parameter events (`host.scheduleParams`), `WEBCLAP_LANE_STEP_SECONDS` apart along a ramp. Live play and an offline
 * render program the same events, so they sound alike. `info` is the parameter's range and step, which every value is fitted to (`undefined` when the plug-in has no such parameter).
 */
export function webClapLane(host: WebClapHost, parameterId: string, context: Pick<BaseAudioContext, "currentTime">): LaneTarget | undefined {
  const info = host.parameterInfo.find((item) => String(item.id) === parameterId);
  if (!info) return undefined;
  const snap = (value: number) => {
    const clamped = Math.min(info.max, Math.max(info.min, value));
    if (!info.step) return clamped;
    const stepped = info.min + Math.round((clamped - info.min) / info.step) * info.step;
    return stepped > info.max ? stepped - info.step : stepped;
  };
  let runs: Array<{ run: WebClapParamRun; start: number; end: number }> = [];
  const hold = (time: number) => {
    for (const { run } of runs) run.cancelFrom(time);
    // A run that was withdrawn whole, or has been played out, is forgotten.
    runs = runs.filter(({ start, end }) => start < time && end >= context.currentTime);
  };
  return {
    source: host,
    target: {
      hold,
      program(points, when) {
        hold(when);
        const events = laneEvents(points, when, snap);
        if (!events.length) return;
        runs.push({ run: host.scheduleParams(parameterId, events), start: events[0].when, end: events[events.length - 1].when });
      },
    },
    set: (value) => void host.scheduleParam(parameterId, snap(value), context.currentTime),
  };
}
