import type { ParamOptions, SignalAccessor } from "./types";
import { Param } from "./Param";
import { ParamSync } from "./ParamSync";

/** Seconds a smoothed write waits before it starts: `currentTime` lags the audio thread by a render buffer, and an event in the past would start part-way along its curve. */
const SMOOTHING_LEAD = 0.01;
/** Seconds after a `.value` write in which Chromium may still report an older `AudioParam.value`: until the audio thread has finished the block it was rendering. */
const STALE_SECONDS = 0.03;

/** Options of `new SchedulableParam(...)`. The `param` and `schedulableParam` build helpers fill `audioParam`, `audioContext` and `map` for you. */
export interface SchedulableParamOptions extends ParamOptions<number> {
  /** Milliseconds between `ParamSync` read-backs of the native value into `.value`; default 100 (about 10 Hz). */
  syncInterval?: number;
  /** The native parameter this param drives and reads back. */
  audioParam: AudioParam;
  /** The context that owns `audioParam`; its clock times the scheduling methods. */
  audioContext: BaseAudioContext;
  /** Seconds a `.value` write takes to settle, like `setTargetAtTime`; 0 (default) jumps like a native AudioParam. */
  smoothing?: number;
  /** Conversion between this param's unit and the `AudioParam`'s: `to` for every value sent, `from` for every value read back. Omitted when both share a unit. */
  map?: {
    /** Param value to the native `AudioParam` unit, for every value sent. */
    to: (value: number) => number;
    /** Native `AudioParam` value back to the param's unit, for every value read back. */
    from: (native: number) => number;
  };
}

/**
 * Numeric Param that mirrors the Web Audio AudioParam scheduling API. `$(x)` and `.value = x` are the same write: both update
 * the signal and the backing `AudioParam`. Every scheduling method returns `this`, so calls chain.
 */

export class SchedulableParam extends Param<number> {
  // Not readonly: rebind() re-points this for sources whose node is recreated
  // (an AudioBufferSourceNode is one-shot, so each start() makes a fresh playbackRate).
  private _audioParam: AudioParam;
  private readonly _audioContext: BaseAudioContext;
  // The plain signal, for ParamSync read-back: it must update the value without writing the AudioParam.
  private readonly _signal: SignalAccessor<number>;
  // The constructor's default write must jump, whatever `smoothing` is.
  private _ready = false;
  // Context time before which a smoothed write is still travelling to the audio thread; ParamSync readback must not overwrite it with the stale AudioParam.value.
  private _settleAt = 0;
  private _writtenAt = -Infinity;
  // Param unit to AudioParam unit and back; the identity unless the param was bound with a map.
  private readonly _to: (value: number) => number;
  private readonly _from: (native: number) => number;

  /**
   * Fires on every change, including while a scheduled ramp moves the value (the `ParamSync` read-back, every 100 ms by
   * default), so a UI follows an automation without polling. A ramp on a node that nothing pulls does not move the value.
   */
  declare readonly subscribe: Param<number>["subscribe"];

  /**
   * Seconds a `.value` write takes to settle; 0 (default) jumps like a native AudioParam. A smoothed write is
   * `setTargetAtTime(x, currentTime + 0.01, smoothing / 5)`, so a dragged control does not click. Scheduled ramps, `rebind()`,
   * the initial value and writes before the context clock first runs are never smoothed.
   */
  smoothing = 0;

  /** Backing AudioParam, for graph param sinks. It keeps its native unit: with a `map`, values written to it directly are not converted. */
  get audioParam(): AudioParam {
    return this._audioParam;
  }

  constructor(options: SchedulableParamOptions) {
    super(options);
    const to = options.map?.to ?? ((value: number) => value);
    this._to = to;
    this._from = options.map?.from ?? ((native: number) => native);
    // Every write path (`.value` and raw `$(x)`) pushes to the AudioParam, so the two cannot diverge.
    const raw = this.$;
    this._signal = raw;
    const accessor = ((...args: [] | [number]) => {
      if (args.length === 0) return raw();
      raw(args[0]);
      // Nothing has been heard before the clock first runs, so a write at time 0 jumps (an offline render starts at the value you set).
      if (this.smoothing > 0 && this._ready && this._audioContext.currentTime > 0) {
        this._audioParam.setTargetAtTime(to(args[0]), this._audioContext.currentTime + SMOOTHING_LEAD, this.smoothing / 5);
        this._settleAt = this._audioContext.currentTime + SMOOTHING_LEAD + this.smoothing;
      } else {
        this._audioParam.value = to(args[0]);
        this._settleAt = 0;
        if (this._ready) this._writtenAt = this._audioContext.currentTime;
      }
    }) as SignalAccessor<number>;
    (this as { $: SignalAccessor<number> }).$ = accessor;
    this._audioContext = options.audioContext;
    this._audioParam = options.audioParam;

    ParamSync.for(this._audioContext).register(this, options.syncInterval);

    // actively sync default value to audioParam
    this.value = options.default;
    this.smoothing = options.smoothing ?? 0;
    this._ready = true;
  }

  /**
   * Re-point this param at a different AudioParam. For sources whose node is
   * recreated on each (re)start — the new node carries a fresh AudioParam with
   * no scheduling history. ParamSync is keyed on `this`, not the AudioParam, so
   * read()/syncFromAudio() follow the new target with no re-registration, and
   * any automation queued on the old (now-dead) param is gone with its node.
   *
   * `reassert` (default true) mirrors the current value onto the new param,
   * matching the constructor's `this.value = default`. Pass false to keep
   * whatever value the new param already holds.
   */
  rebind(audioParam: AudioParam, opts?: { reassert?: boolean }): void {
    this._audioParam = audioParam;
    if (opts?.reassert ?? true) {
      this._audioParam.value = this._to(this.value);
    }
  }

  /**
   * The live `AudioParam.value`, in this param's unit. More current than `.value` while a ramp runs (`ParamSync` updates `.value`
   * at about 10 Hz), but reading it is not tracked, so effects and subscribers do not follow it.
   */
  read(): number {
    return this._from(this._audioParam.value);
  }

  /** @internal Whether the audio thread may not have taken the last `.value` write yet, so a read-back could bring an older value back. */
  get _readsStale(): boolean {
    return this._audioContext.state === "running" && this._audioContext.currentTime < this._writtenAt + STALE_SECONDS;
  }

  /**
   * Copies the `AudioParam`'s current value into the signal without writing back. It leaves the signal alone while the
   * `AudioParam` holds the 32-bit twin of the stored number, so a value you wrote survives the read-back, and subscribers
   * hear only real moves (a ramp, an automation). `ParamSync` calls it on a timer.
   */
  syncFromAudio(): void {
    if (this._audioContext.currentTime < this._settleAt) return;
    const heard = this._audioParam.value;
    // An AudioParam holds 32 bits: reading back a value this param wrote itself (1234.5678 comes back as 1234.5677490234375) is no change, and
    // storing it would swap the number the caller chose for its float32 neighbour and tell every subscriber it moved.
    if (Math.fround(this._to(this._signal())) === heard) return;
    this._signal(this._from(heard));
  }

  /** What is scheduled next decides the value, so read-backs follow it at once. */
  private _scheduled(): void {
    this._settleAt = 0;
    this._writtenAt = -Infinity;
  }

  /** Sets the value to `value` (this param's unit) at AudioContext time `time` (seconds); returns this. */
  setValueAtTime(value: number, time: number): this {
    this._scheduled();
    this._audioParam.setValueAtTime(this._to(value), time);
    return this;
  }

  /** Ramps linearly to `value`, arriving at AudioContext time `endTime` (seconds); returns this. */
  linearRampToValueAtTime(value: number, endTime: number): this {
    this._scheduled();
    this._audioParam.linearRampToValueAtTime(this._to(value), endTime);
    return this;
  }

  /** Ramps exponentially to `value`, arriving at `endTime` (AudioContext seconds); `value` must be non-zero and share the current value's sign; returns this. */
  exponentialRampToValueAtTime(value: number, endTime: number): this {
    this._scheduled();
    this._audioParam.exponentialRampToValueAtTime(this._to(value), endTime);
    return this;
  }

  /** From `startTime` (AudioContext seconds) the value approaches `target` exponentially with `timeConstant` seconds; returns this. */
  setTargetAtTime(target: number, startTime: number, timeConstant: number): this {
    this._scheduled();
    this._audioParam.setTargetAtTime(this._to(target), startTime, timeConstant);
    return this;
  }

  /** Drops every scheduled change at or after `cancelTime` (AudioContext seconds); the value stays where it is now; returns this. */
  cancelScheduledValues(cancelTime: number): this {
    this._scheduled();
    this._audioParam.cancelScheduledValues(cancelTime);
    return this;
  }

  /** Drops scheduled changes after `cancelTime` (AudioContext seconds) and holds the value the automation had reached then; returns this. */
  cancelAndHoldAtTime(cancelTime: number): this {
    this._scheduled();
    this._audioParam.cancelAndHoldAtTime(cancelTime);
    return this;
  }

  /** Stops the bind effect and stops `ParamSync` reading this param back. Safe to call twice. */
  override dispose(): void {
    super.dispose();
    ParamSync.for(this._audioContext).unregister(this);
  }
}
