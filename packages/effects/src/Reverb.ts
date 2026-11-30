import type { Param, SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { SMOOTHING } from "./internal/smoothing";

export interface ReverbOptions extends EffectOptions {
  /** Seconds for the tail to fall 60 dB, 0.1..10. Default 1.5. */
  decay?: number;
  /** Silence before the tail starts, seconds, 0..1. Default 0.01. */
  preDelay?: number;
}

/** Natural-log ratio of a 60 dB fall: the tail's envelope is `exp(-REVERB_DECAY_RATE * t / decay)`. */
const REVERB_DECAY_RATE = Math.log(1000);

/** The tail's left and right noise streams start from these fixed seeds, so the two channels differ and every run agrees. */
const SEEDS = [0x9e3779b9, 0x85ebca6b] as const;

/** A small seeded generator (mulberry32): integer arithmetic only, so every JavaScript engine yields the same sequence. Returns numbers in [-1, 1). */
function noise(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/**
 * The stereo impulse response `Reverb` convolves with: seeded white noise under an exponential envelope that falls 60 dB over `decay` seconds, `ceil(decay * sampleRate)` frames long.
 * It is a pure function of `decay` and `sampleRate` (no `Math.random`), so a live context, an offline render and any other app that calls it get the same samples.
 * The arithmetic is deterministic; only the last bit of `Math.exp` may differ between JavaScript engines, which rounding to 32-bit floats hides in practice.
 */
export function reverbImpulse(decay: number, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  if (!Number.isFinite(decay) || decay <= 0) throw new RangeError("reverbImpulse decay must be a finite number of seconds above 0.");
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError("reverbImpulse sampleRate must be a finite number above 0.");
  const length = Math.max(1, Math.ceil(decay * sampleRate));
  const step = Math.exp(-REVERB_DECAY_RATE / (decay * sampleRate));
  return SEEDS.map((seed) => {
    const next = noise(seed);
    const channel = new Float32Array(length);
    let envelope = 1;
    for (let i = 0; i < length; i++) {
      channel[i] = next() * envelope;
      envelope *= step;
    }
    return channel;
  }) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}

function impulseBuffer(ctx: BaseAudioContext, decay: number): AudioBuffer {
  const [left, right] = reverbImpulse(Math.min(10, Math.max(0.1, decay)), ctx.sampleRate);
  const buffer = new AudioBuffer({ length: left.length, numberOfChannels: 2, sampleRate: ctx.sampleRate });
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  return buffer;
}

/**
 * Parametric convolution reverb with no audio file: its impulse response is generated from `decay` (see `reverbImpulse`), ready at once (`cells.status` is `"ready"`), no latency.
 * `params.preDelay` is a delay before the convolver, so it is sample-accurate schedulable and writes smooth over 10 ms. `params.decay` is a plain `Param`, not audio-rate:
 * a write (clamped to 0.1..10) regenerates the impulse response and swaps it in at once, cutting the ringing tail, so set it between notes rather than ramping it.
 */
export class Reverb extends Effect<{ decay: Param<number>; preDelay: SchedulableParam }> {
  static override readonly type: string = "Reverb";

  constructor(ctx: BaseAudioContext, opts: ReverbOptions = {}) {
    const initial = opts.decay ?? 1.5;
    const preDelay = opts.preDelay ?? 0.01;
    let decay = initial;
    const delay = new DelayNode(ctx, { maxDelayTime: 1, delayTime: preDelay });
    const convolver = new ConvolverNode(ctx, { buffer: impulseBuffer(ctx, initial) });
    delay.connect(convolver);
    super(
      ctx,
      { input: delay, output: convolver },
      ({ param }) => ({
        params: {
          decay: param<number>({
            default: initial,
            min: 0.1,
            max: 10,
            bind: {
              get: () => decay,
              set: (value) => {
                if (value === decay) return;
                decay = value;
                convolver.buffer = impulseBuffer(ctx, value);
              },
            },
          }),
          preDelay: param({ default: preDelay, bind: delay.delayTime, min: 0, max: 1, smoothing: SMOOTHING }),
        },
        cells: {},
        latency: 0,
      }),
      opts,
    );
  }
}
