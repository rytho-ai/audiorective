import type { Param, SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "./Effect";
import { LEAD, SMOOTHING } from "./internal/smoothing";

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

/** Seconds the incoming convolver's input fades in and the outgoing one's fades out. */
const CROSSFADE = 0.02;
/** Seconds a cut-short tail takes to fade out when more tails ring than the pool keeps. */
const CUT = 0.05;
/** Fewest seconds between two impulse-response swaps; changes inside it coalesce into one swap with the latest value. */
const MIN_GAP = 0.1;
/** Convolvers per reverb: the live one plus up to three outgoing tails. */
const POOL = 4;
/** Most outgoing tails left to ring out in full; an older one is faded out over `CUT`. */
const MAX_RINGING = 2;

interface Arm {
  convolver: ConvolverNode;
  gateIn: GainNode;
  gateOut: GainNode;
  /** Context time after which the arm is silent and can take a new impulse response. */
  freeAt: number;
  /** Seconds the impulse response lasts, which is how long its tail rings after the input stops. */
  tail: number;
}

/**
 * Parametric convolution reverb with no audio file: its impulse response is generated from `decay` (see `reverbImpulse`), ready at once (`cells.status` is `"ready"`), no latency.
 * `params.preDelay` is a delay before the convolver, so it is sample-accurate schedulable and writes smooth over 10 ms. `params.decay` is a plain `Param`, not audio-rate:
 * a write (clamped to 0.1..10) builds a new impulse response in a second convolver and crossfades the input to it over 20 ms while the old convolver rings its tail out, so a drag does not click.
 * Writes within 100 ms of the last swap coalesce into one swap with the latest value, and at most two older tails ring at once (an older one fades out over 50 ms).
 * Before the context has run (`currentTime` 0) a write simply replaces the impulse response. The convolver normalizes the impulse response, so `wet` sets the reverb's level against the dry signal.
 * It uses a `ConvolverNode` directly, not the `Convolver` effect, because it never loads anything.
 */
export class Reverb extends Effect<{ decay: Param<number>; preDelay: SchedulableParam }> {
  static override readonly type: string = "Reverb";
  private readonly _stop: () => void;

  constructor(ctx: BaseAudioContext, opts: ReverbOptions = {}) {
    const initial = opts.decay ?? 1.5;
    const preDelay = opts.preDelay ?? 0.01;
    let decay = initial;
    const delay = new DelayNode(ctx, { maxDelayTime: 1, delayTime: preDelay });
    const sum = new GainNode(ctx);
    const quantum = 128 / ctx.sampleRate;
    const lead = Math.max(LEAD, 3 * quantum);
    const arms: Arm[] = [];
    let live = 0;
    let lastSwap = -Infinity;
    let pending = false;
    let gone = false;
    let swapTimer: ReturnType<typeof setTimeout> | undefined;
    let sweepTimer: ReturnType<typeof setTimeout> | undefined;
    const clamp = (value: number) => Math.min(10, Math.max(0.1, value));

    const makeArm = (buffer: AudioBuffer | null, gain: number): Arm => {
      const convolver = new ConvolverNode(ctx, buffer ? { buffer } : {});
      const gateIn = new GainNode(ctx, { gain });
      const gateOut = new GainNode(ctx);
      delay.connect(gateIn).connect(convolver).connect(gateOut).connect(sum);
      const arm = { convolver, gateIn, gateOut, freeAt: 0, tail: buffer ? buffer.duration : 0 };
      arms.push(arm);
      return arm;
    };
    makeArm(impulseBuffer(ctx, initial), 1);

    // Drops the impulse response of a tail that has finished, so an idle convolver costs no CPU.
    const sweep = () => {
      sweepTimer = undefined;
      const now = ctx.currentTime;
      let wait = Infinity;
      arms.forEach((arm, i) => {
        if (i === live || !arm.convolver.buffer) return;
        if (arm.freeAt <= now) arm.convolver.buffer = null;
        else wait = Math.min(wait, (arm.freeAt - now) * 1000);
      });
      if (!gone && wait !== Infinity) sweepTimer = setTimeout(sweep, Math.max(50, wait + 20));
    };

    const swap = (): boolean => {
      const now = ctx.currentTime;
      if (now === 0) {
        // Nothing has been heard yet (or an offline render has not started): replace in place.
        const arm = arms[live]!;
        const buffer = impulseBuffer(ctx, decay);
        arm.convolver.buffer = buffer;
        arm.tail = buffer.duration;
        return true;
      }
      if (now < lastSwap + MIN_GAP) return false;
      let next = arms.find((arm, i) => i !== live && arm.freeAt <= now);
      if (!next && arms.length < POOL) next = makeArm(null, 0);
      if (!next) return false;
      const old = arms[live]!;
      const start = now + lead;
      const end = start + CROSSFADE;
      const buffer = impulseBuffer(ctx, decay);
      next.convolver.buffer = buffer;
      next.tail = buffer.duration;
      next.freeAt = Infinity;
      next.gateOut.gain.cancelScheduledValues(now);
      next.gateOut.gain.setValueAtTime(1, now);
      next.gateIn.gain.cancelScheduledValues(now);
      next.gateIn.gain.setValueAtTime(0, start);
      next.gateIn.gain.linearRampToValueAtTime(1, end);
      old.gateIn.gain.cancelScheduledValues(now);
      old.gateIn.gain.setValueAtTime(1, start);
      old.gateIn.gain.linearRampToValueAtTime(0, end);
      old.freeAt = end + old.tail;
      live = arms.indexOf(next);
      lastSwap = now;
      const ringing = arms.filter((arm, i) => i !== live && arm.freeAt > end + CUT + 2 * quantum);
      if (ringing.length > MAX_RINGING) {
        const oldest = ringing.reduce((a, b) => (b.freeAt < a.freeAt ? b : a));
        oldest.gateOut.gain.cancelScheduledValues(now);
        oldest.gateOut.gain.setValueAtTime(1, start);
        oldest.gateOut.gain.linearRampToValueAtTime(0, start + CUT);
        oldest.freeAt = start + CUT + 2 * quantum;
      }
      if (sweepTimer === undefined && !gone) sweepTimer = setTimeout(sweep, 50);
      return true;
    };

    const flush = () => {
      swapTimer = undefined;
      if (gone || !pending) return;
      if (swap()) pending = false;
      else arm();
    };
    const arm = () => {
      if (swapTimer !== undefined || gone) return;
      swapTimer = setTimeout(flush, Math.max(16, (lastSwap + MIN_GAP - ctx.currentTime) * 1000));
    };

    super(
      ctx,
      { input: delay, output: sum },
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
                decay = clamp(value);
                pending = !swap();
                if (pending) arm();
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
    this._stop = () => {
      gone = true;
      clearTimeout(swapTimer);
      clearTimeout(sweepTimer);
    };
  }

  override dispose(): void {
    this._stop();
    super.dispose();
  }
}
