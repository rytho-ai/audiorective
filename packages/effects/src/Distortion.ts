import type { Param } from "@audiorective/core";
import { OversampledShaperCore } from "./dynamics/OversampledShaperCore";
import { Effect, type EffectOptions, type WetArm } from "./Effect";
import { oversampleLatency } from "./internal/oversampling";
import { fadeTo, LEAD, SMOOTHING } from "./internal/smoothing";

export interface DistortionOptions extends EffectOptions {
  /**
   * 0..1 drive. Default 0.4; writes glide on every path, so a drag never clicks.
   * With the default curve it sets how hard the signal clips (0 passes a signal within ±1 unchanged, 1 is close to a square) and, with it, the level: see `Distortion`.
   * With a custom `curve` it is a pre-gain in front of the curve, from 0 dB at 0 to +24 dB at 1 (`10 ** (24 * distortion / 20)`, so the default 0.4 gives +9.6 dB); the curve itself never changes.
   * That pre-gain is never below 0 dB, so a stage that needs input gain below unity needs its own `GainNode` in front. Pass `distortion: 0` to hear the curve alone.
   */
  distortion?: number;
  /**
   * The transfer function, input -1..1 → output; default a soft clip that approaches a square as drive grows (Tone.js's shape, normalized to unity peak).
   * Sampled once at construction at 4097 points over -1..1 (both ends included) and read back with linear interpolation by the native `WaveShaperNode` and the oversampled worklet alike,
   * so every `oversample` setting plays the same shape apart from aliasing. An input beyond ±1 is clamped to the ends of the table.
   * Throws when the curve returns a non-finite number for any sampled input.
   */
  curve?: (x: number) => number;
  /**
   * Oversampling inside the effect, to keep high drive from aliasing. Default `"none"`: the native `WaveShaperNode`, latency 0, `ready` already resolved.
   * `"2x"` and `"4x"` run in the effect's own AudioWorklet with linear-phase half-band filters (23 taps at 2x; 35 and 9 taps at 4x) and follow the input's channel count.
   * They declare their exact latency, 11 (2x) or 19 (4x) samples at any sample rate, so a graph that sums a parallel dry path stays in phase.
   * `cells.status` is `"loading"` until the module is in; only the dry share passes meanwhile, so await `ready` before the first sound.
   * Stages in series add their latencies and resample separately; for a multi-stage nonlinearity where latency matters, write one custom worklet that oversamples once around all the stages.
   * Any other value throws.
   */
  oversample?: "none" | "2x" | "4x";
}

/** Points of the default curve over -1..1, both ends included. Odd, so the middle point is exactly x = 0: the native shaper maps an input of 0 to the middle of its table, and an even table would put 0 between two points and output a constant offset on silence. */
const CURVE_LENGTH = 4097;
/** Points a custom `curve` is sampled at over -1..1, both ends included; the native shaper and the worklet both interpolate linearly between them. */
const TABLE_POINTS = 4097;
/** Gain, dB, that `distortion = 1` applies in front of a custom `curve`. */
const CURVE_DRIVE_DB = 24;
/** Time constant, seconds, of a custom curve's pre-gain glide on the native path (the worklet glides with the same one). */
const DRIVE_GLIDE = 0.003;

type GainPoint = Readonly<{ time: number; value: number }>;
function gainAt(points: readonly GainPoint[], time: number): number {
  if (time <= points[0]!.time) return points[0]!.value;
  for (let i = 1; i < points.length; i++) {
    const point = points[i]!;
    if (time <= point.time) {
      const previous = points[i - 1]!;
      return previous.value + (point.value - previous.value) * ((time - previous.time) / (point.time - previous.time));
    }
  }
  return points.at(-1)!.value;
}

/** Tone.js's distortion curve normalized to unity peak: soft clipping that approaches a square as k grows. */
export function distortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const k = amount * 100;
  const deg = Math.PI / 180;
  const curve = new Float32Array(CURVE_LENGTH);
  // Calculate peak value at x=1 for normalization
  const peak = ((3 + k) * 20 * deg) / (Math.PI + k);
  for (let i = 0; i < CURVE_LENGTH; i++) {
    const x = (i * 2) / (CURVE_LENGTH - 1) - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x)) / peak;
  }
  return curve as Float32Array<ArrayBuffer>;
}

/** Samples a custom curve at `TABLE_POINTS` points over -1..1. */
function sampleCurve(curve: (x: number) => number): Float32Array<ArrayBuffer> {
  const table = new Float32Array(TABLE_POINTS);
  for (let i = 0; i < TABLE_POINTS; i++) {
    const x = (i * 2) / (TABLE_POINTS - 1) - 1;
    const y = curve(x);
    if (!Number.isFinite(y))
      throw new Error(`Distortion: curve(${x}) returned ${y}; a curve must return a finite number for every input from -1 to 1.`);
    table[i] = y;
  }
  return table as Float32Array<ArrayBuffer>;
}

type Arm = { arm: WetArm; set: (value: number) => void; latency: number; core?: OversampledShaperCore };

/** The default curve on the native shaper: prebuilt arms crossfade over 10 ms on a `distortion` change. */
function defaultNativeArm(ctx: BaseAudioContext, initial: number): Arm {
  const entry = new GainNode(ctx);
  const exit = new GainNode(ctx);
  const quantum = 128 / ctx.sampleRate;
  const lead = Math.max(LEAD, 3 * quantum);
  // Edits coalesce while an incoming arm is safely silent. Preallocate enough
  // arms to cover every handover before the oldest native gate reaches zero.
  const count = Math.ceil((lead + SMOOTHING) / (lead - quantum)) + 1;
  const shapers = Array.from({ length: count }, () => new WaveShaperNode(ctx, { oversample: "none", curve: distortionCurve(initial) }));
  const gates = shapers.map((_, i) => new GainNode(ctx, { gain: i === 0 ? 1 : 0 }));
  const envelopes: GainPoint[][] = gates.map((_, i) => [{ time: 0, value: i === 0 ? 1 : 0 }]);
  shapers.forEach((shaper, i) => {
    entry.connect(shaper);
    shaper.connect(gates[i]!);
    gates[i]!.connect(exit);
  });
  let live = 0;
  let first = true;
  let startsAt = 0;
  const set = (v: number) => {
    if (first) {
      first = false;
      return;
    }
    const now = ctx.currentTime;
    if (now === 0 || now + quantum < startsAt) {
      shapers[live]!.curve = distortionCurve(v);
      return;
    }
    const next = (live + 1) % count;
    shapers[next]!.curve = distortionCurve(v);
    const start = now + lead;
    const end = start + SMOOTHING;
    const held = gainAt(envelopes[live]!, start);
    gates[live]!.gain.cancelAndHoldAtTime(start);
    gates[live]!.gain.setValueAtTime(held, start);
    gates[live]!.gain.linearRampToValueAtTime(0, end);
    envelopes[live] = [...envelopes[live]!.filter((point) => point.time < start), { time: start, value: held }, { time: end, value: 0 }];
    // Preserve older outgoing fades. The incoming gate is their exact
    // piecewise-linear complement, so overlapping handovers keep unity gain.
    const times = [
      ...new Set([
        start,
        end,
        ...envelopes.flatMap((points, i) => (i === next ? [] : points.map((point) => point.time).filter((time) => time > start && time < end))),
      ]),
    ].sort((a, b) => a - b);
    const incoming = times.map((time) => ({
      time,
      value: Math.max(0, Math.min(1, 1 - envelopes.reduce((sum, points, i) => sum + (i === next ? 0 : gainAt(points, time)), 0))),
    }));
    const gain = gates[next]!.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0, start);
    for (const point of incoming.slice(1)) gain.linearRampToValueAtTime(point.value, point.time);
    envelopes[next] = incoming;
    startsAt = start;
    live = next;
  };
  return { arm: { input: entry, output: exit }, set, latency: 0 };
}

/** The pre-gain a custom curve gets for a `distortion` value: unity at 0, `CURVE_DRIVE_DB` at 1. */
const curveGain = (distortion: number) => 10 ** ((CURVE_DRIVE_DB * distortion) / 20);

/** A custom curve on the native shaper: the curve never changes, so `distortion` only glides a pre-gain. */
function curveNativeArm(ctx: BaseAudioContext, table: Float32Array<ArrayBuffer>, initial: number): Arm {
  const pre = new GainNode(ctx, { gain: curveGain(initial) });
  const shaper = new WaveShaperNode(ctx, { oversample: "none", curve: table });
  pre.connect(shaper);
  return { arm: { input: pre, output: shaper }, set: (v) => fadeTo(ctx, pre.gain, curveGain(v), DRIVE_GLIDE), latency: 0 };
}

/** Either curve in the worklet, oversampled; the worklet glides `distortion` itself. */
function workletArm(ctx: BaseAudioContext, oversample: "2x" | "4x", table: Float32Array<ArrayBuffer> | null, initial: number): Arm {
  const core = new OversampledShaperCore(ctx, oversample, table, initial);
  return { arm: { input: core, output: core, loading: true }, set: (v) => core.setDrive(v), latency: oversampleLatency(oversample), core };
}

/**
 * Waveshaper distortion. `distortion` is the drive: with the default curve it sets the curve's hardness (0 passes the signal unchanged; above 0 a quiet signal also comes out louder, up to about +13 dB at 0.23 peak, see docs/effects.md),
 * with a custom `curve` it is a pre-gain from 0 dB to +24 dB. Writes glide, so a drag never clicks.
 * The default curve is normalized so its peak is 1 at every `distortion`: its slope at 0 is `1 + k / π` with `k = 100 × distortion`, so a small signal is lifted more than a large one
 * and a drive control on a fixed-level source changes loudness, not only tone. A level that must stay put needs a gain after the effect that the app sets from `distortion`.
 * Inputs are clamped to ±1 on every path, also at `distortion: 0`: a signal that peaks above 1 is flattened to ±1, so lower the level before it or use a custom `curve` that covers the range.
 * Silence in is silence out (no DC offset) at every drive.
 * A drive change stays click-free: the default curve on `"none"` crossfades between prebuilt shaper arms over 10 ms, a custom curve on `"none"` glides the pre-gain (time constant 3 ms), and the oversampled worklet glides the drive itself with the same 3 ms constant.
 * `oversample: "2x" | "4x"` runs the shaper in the effect's own worklet at 2 or 4 times the sample rate with linear-phase
 * half-band filters; `latency` is then 11 (2x) or 19 (4x) samples at any sample rate, and `ready` resolves when the worklet is loaded.
 */
export class Distortion extends Effect<{ distortion: Param<number> }> {
  static override readonly type: string = "Distortion";
  private readonly core: OversampledShaperCore | undefined;
  constructor(ctx: BaseAudioContext, opts: DistortionOptions = {}) {
    const oversample = opts.oversample ?? "none";
    if (oversample !== "none" && oversample !== "2x" && oversample !== "4x") {
      throw new Error(`Distortion: oversample must be "none", "2x" or "4x", got ${JSON.stringify(oversample)}.`);
    }
    const initial = opts.distortion ?? 0.4;
    const table = opts.curve ? sampleCurve(opts.curve) : null;
    const built =
      oversample !== "none"
        ? workletArm(ctx, oversample, table, initial)
        : table
          ? curveNativeArm(ctx, table, initial)
          : defaultNativeArm(ctx, initial);
    super(
      ctx,
      built.arm,
      ({ param }) => ({
        params: { distortion: param<number>({ default: initial, min: 0, max: 1, bind: { set: built.set } }) },
        cells: {},
        latency: built.latency,
      }),
      opts,
    );
    this.core = built.core;
    if (built.core) this.track(built.core.ready);
  }

  override dispose(): void {
    this.core?.dispose();
    super.dispose();
  }
}
