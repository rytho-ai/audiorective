import type { BuildHelpers, SchedulableParam } from "@audiorective/core";
import type { Disposer, WetArm } from "../Effect";
import { FEEDBACK_DELAY_WORKLET, FEEDBACK_DELAY_WORKLET_NAME } from "../worklets/feedback-delay.worklet";
import { SMOOTHING } from "./smoothing";
import { loadWorklet } from "./worklet-arm";

/** Longest `maxDelay`, seconds: the worklet's `delayTime` param tops out here. */
export const MAX_DELAY_LIMIT = 60;

export interface DelayArmOptions {
  /** Class name, for error messages. */
  name: string;
  pingPong: boolean;
  delayTime: number;
  feedback: number;
  tone: number;
  maxDelay: number;
}

export interface DelayArm extends WetArm {
  params: { delayTime: SchedulableParam; feedback: SchedulableParam; tone: SchedulableParam };
  /** Resolves when the worklet is wired; hand it to `track()`. */
  ready: Promise<void>;
}

/** The wet arm of `FeedbackDelay` and `PingPongDelay`: a stereo gate, the delay-line worklet and a gain out, with the worklet's params bound once it has loaded. */
export function delayArm(
  ctx: BaseAudioContext,
  { schedulableParam }: Pick<BuildHelpers, "schedulableParam">,
  own: <T extends AudioNode | Disposer>(node: T) => T,
  opts: DelayArmOptions,
): DelayArm {
  if (!(opts.maxDelay > 0) || opts.maxDelay > MAX_DELAY_LIMIT)
    throw new RangeError(`${opts.name}: maxDelay must be above 0 and at most ${MAX_DELAY_LIMIT} seconds, got ${opts.maxDelay}.`);
  const gate = own(new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" }));
  const sink = own(new GainNode(ctx));
  const params = {
    delayTime: schedulableParam({ default: opts.delayTime, min: 0, max: opts.maxDelay, smoothing: SMOOTHING }),
    feedback: schedulableParam({ default: opts.feedback, min: 0, max: 0.99, smoothing: SMOOTHING }),
    tone: schedulableParam({ default: opts.tone, min: 20, max: 20000, smoothing: SMOOTHING }),
  };
  const ready = loadWorklet(ctx, own, {
    name: FEEDBACK_DELAY_WORKLET_NAME,
    source: FEEDBACK_DELAY_WORKLET,
    options: {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
      processorOptions: { maxDelay: opts.maxDelay, pingPong: opts.pingPong },
    },
    params,
    connect: (node) => gate.connect(node).connect(sink),
  });
  return { input: gate, output: sink, loading: true, params, ready };
}
