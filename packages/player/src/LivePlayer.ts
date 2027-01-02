import { AudioProcessor, cell, readonlyCell, untracked, type Cell, type Param, type ReadonlyCell, type SchedulableParam } from "@audiorective/core";
import type { StretchFactory, StretchNode } from "./stretch-types";

/** A loop in source seconds. */
export interface LoopRegion {
  /** Loop start in source seconds. */
  start: number;
  /** Loop end in source seconds; greater than `start`. */
  end: number;
}

/** Parameters of a {@link LivePlayer}. */
export type LivePlayerParams = {
  /** Playback rate, 0.1 to 4, 1 = original speed. Schedulable: `.value`, `setValueAtTime` and the ramp methods work, and the player samples the param every 20 ms and re-times the engine, so a ramp is followed in steps well under a cent of pitch. Negative rates are not accepted; use `scrub`. */
  rate: SchedulableParam;
  /** `true` keeps the pitch when `rate` changes (Signalsmith Stretch); `false` lets pitch follow rate like a record (an `AudioBufferSourceNode`). Switchable while playing, through a 4 ms fade out, the other engine started at the same source position and a 4 ms fade in. Until `cells.stretchReady`, `true` quietly keeps the buffer engine. */
  keylock: Param<boolean>;
  /**
   * Key shift in semitones, -12 to +12 (fractions allowed: 0.01 is a cent), default 0; values outside the range are clamped. Moves the pitch without changing the speed, on top of
   * whatever `keylock` does: keylock on gives the original pitch plus `pitch`, and keylock off gives the record-like pitch of `rate` plus `pitch`.
   * Not schedulable. Switchable while playing. Needs the keylock engine (`cells.stretchReady`): until then, and for good with `stretch: false` or a failed load,
   * a non-zero value is kept but has no effect. Changing it re-tunes the running stretcher without a jump; a change between the buffer engine and the stretcher uses the 4 ms swap.
   */
  pitch: Param<number>;
};

/** Observable state of a {@link LivePlayer}. */
export type LivePlayerCells = {
  /** Source-time playhead in seconds, refreshed every ~20 ms while the player moves; wraps inside a loop. Use it to draw the playhead. It lags by up to 20 ms, so use `positionAt()` for anything that decides audio, such as sync or a loop point. */
  position: ReadonlyCell<number>;
  /** `true` between `play()` and `pause()` or the end of the buffer. Stays `true` while a playing player is scrubbed. */
  playing: ReadonlyCell<boolean>;
  /** `true` while a buffer is on the player. */
  loaded: ReadonlyCell<boolean>;
  /** `true` once the keylock engine holds the samples; keylock and scrub need it. */
  stretchReady: ReadonlyCell<boolean>;
  /** The active loop region, or `null`. */
  loop: ReadonlyCell<LoopRegion | null>;
  /** `true` between `scrub(rate)` and `scrub(null)`. */
  scrubbing: ReadonlyCell<boolean>;
};

export interface LivePlayerOptions {
  /** Initial `params.keylock`. Default false. */
  keylock?: boolean;
  /** Initial `params.pitch` in semitones. Default 0. */
  pitch?: number;
  /** Start rate. Default 1. */
  rate?: number;
  /**
   * The Signalsmith factory (the default export of `signalsmith-stretch`). Default: import the optional peer `signalsmith-stretch`
   * lazily. Pass `false` to skip it: no keylock and no scrub, and nothing to install.
   */
  stretch?: StretchFactory | false;
}

/** Seconds of the fade that hides an engine switch or a seek; the dip is twice this. */
const FADE = 0.004;
/** Seconds between a call and the audio it schedules; `currentTime` lags the audio thread by a render buffer. */
const LEAD = 0.01;
/** Scrub rates below this are muted: a frozen Signalsmith frame would otherwise hum while a held platter is still. */
const SCRUB_MUTE = 0.03;
const TICK_MS = 20;
const PITCH_LIMIT = 12;

/** A `pitch` value the engine can take: finite and inside +-12 semitones. */
function clampPitch(v: number): number {
  return Number.isFinite(v) ? Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, v)) : 0;
}

/** Fade from the current level and return the time the voice can safely stop. */
function fadeOut(node: GainNode, end: number): number {
  const gain = node.gain;
  // A stalled main thread may have spent the lead time. The audio thread can already
  // be rendering the next block, so keep the same scheduling margin as a fresh switch.
  end = Math.max(end, node.context.currentTime + LEAD);
  gain.cancelScheduledValues(end - FADE);
  gain.setTargetAtTime(0, end - FADE, FADE / 5);
  // If queuing the automation itself stalled, the fade may only be starting now.
  const now = node.context.currentTime;
  if (now > end - FADE) end = now + LEAD;
  gain.setValueAtTime(0, end);
  return end;
}

type Mode = "bp" | "ss";
interface BufferVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * A live player: one playhead on an `AudioBuffer` that can be moved, re-timed and scratched while it plays.
 *
 * - `rate` is a schedulable param; `keylock` switches pitch preservation live. Keylock off plays an `AudioBufferSourceNode` (pitch follows
 *   rate); keylock on plays a Signalsmith Stretch node. Switching, `seek()` and `pause()` hide the swap behind a 4 ms fade each way.
 * - `pitch` shifts the key in semitones without changing the speed. A non-zero pitch always plays through Signalsmith Stretch, with
 *   keylock off too (then the stretcher is also told the record-like pitch of `rate`); at 0 with keylock off the buffer path plays.
 * - `cells.position` is the source-time playhead, correct inside a loop. Neither engine reports a playhead, so the player keeps an
 *   (anchor, rate) model re-anchored on every change; it holds within ~3 ms of the audio.
 * - `scrub(rate)` plays at any rate, zero or negative, including while paused. Signalsmith Stretch accepts them, so scrub always
 *   uses that engine.
 *
 * With keylock off, a scrub's pitch follows the rate like a record (`12 * log2(|rate|)` semitones, clamped to -24..+12); with keylock on it stays. `pitch` is added on top of either.
 * Scrub rates under 0.03 in magnitude are muted, because a frozen frame would otherwise hum while a held platter is still.
 * `unload()` and `load()` release the Signalsmith copy of the samples.
 * The Signalsmith node keeps its own copy of the samples (about 21 MB for a 2-minute stereo track at 48 kHz) on top of the `AudioBuffer`.
 * It needs the optional peer dependency `signalsmith-stretch`; without it `ready` rejects and everything but keylock, pitch and scrub works (a non-zero `pitch` is kept and has no effect).
 */
export class LivePlayer extends AudioProcessor<LivePlayerParams, LivePlayerCells> {
  private readonly out: GainNode;
  private readonly ssGain: GainNode;
  private readonly _position: Cell<number>;
  private readonly _playing: Cell<boolean>;
  private readonly _loaded: Cell<boolean>;
  private readonly _ssReady: Cell<boolean>;
  private readonly _loop: Cell<LoopRegion | null>;
  private readonly _scrubbing: Cell<boolean>;
  private readonly _stopRate: () => void;
  private ss: StretchNode | null = null;
  private voice: BufferVoice | null = null;
  private mode: Mode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busyUntil = 0;
  private scrubRate = 0;
  // position(t) = anchorPos + (t - anchorTime) * rate while playing or scrubbing
  private anchorPos = 0;
  private anchorTime = 0;
  private rate = 1;
  /** The decoded audio on the deck, or `null`. */
  buffer: AudioBuffer | null = null;
  /** Seconds of delay the keylock engine adds (0 until `stretchReady`). Already compensated: the player schedules the engine early, so `latency` stays 0 and a graph's delay compensation must not add it again. */
  stretchLatency = 0;
  /** Called when playback reaches the end of the buffer outside a loop. */
  onEnded: (() => void) | null = null;
  /** Settles when the keylock engine is ready; rejects with an install hint when `signalsmith-stretch` cannot be loaded. Playback without keylock, pitch and scrub works either way. */
  readonly ready: Promise<void>;

  constructor(ctx: BaseAudioContext, options: LivePlayerOptions = {}) {
    const out = new GainNode(ctx);
    const ssGain = new GainNode(ctx, { gain: 0 });
    const position = cell(0);
    const playing = cell(false);
    const loaded = cell(false);
    const ssReady = cell(false);
    const loop = cell<LoopRegion | null>(null);
    const scrubbing = cell(false);
    const live: { player?: LivePlayer } = {};
    super(ctx, ({ param, schedulableParam }) => ({
      params: {
        rate: schedulableParam({ default: options.rate ?? 1, min: 0.1, max: 4 }),
        keylock: param<boolean>({ default: options.keylock ?? false, bind: { set: () => untracked(() => live.player?.applyEngine()) } }),
        pitch: param<number>({
          default: options.pitch ?? 0,
          min: -PITCH_LIMIT,
          max: PITCH_LIMIT,
          step: 0.01,
          bind: { set: () => untracked(() => live.player?.applyEngine()) },
        }),
      },
      cells: {
        position: readonlyCell(position),
        playing: readonlyCell(playing),
        loaded: readonlyCell(loaded),
        stretchReady: readonlyCell(ssReady),
        loop: readonlyCell(loop),
        scrubbing: readonlyCell(scrubbing),
      },
      latency: 0,
    }));
    live.player = this;
    this.out = out;
    this.ssGain = ssGain;
    ssGain.connect(out);
    this._position = position;
    this._playing = playing;
    this._loaded = loaded;
    this._ssReady = ssReady;
    this._loop = loop;
    this._scrubbing = scrubbing;
    this.rate = options.rate ?? 1;
    this._stopRate = this.params.rate.subscribe((v) => untracked(() => this.applyRate(v)));
    this.ready = options.stretch === false ? Promise.resolve() : this.initStretch(options.stretch);
    this.ready.catch(() => {});
  }

  /** The processor's output; connect it like any node. */
  get output(): AudioNode {
    return this.out;
  }

  /** Length of the loaded buffer in seconds; 0 when empty. */
  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  /** The rate the playhead is moving at: `params.rate`, or the scrub rate while scrubbing. */
  get effectiveRate(): number {
    return this.rate;
  }

  private get now(): number {
    return this.context.currentTime;
  }

  private get moving(): boolean {
    return this._playing.value || this._scrubbing.value;
  }

  private async initStretch(given?: StretchFactory) {
    let factory = given;
    if (!factory) {
      try {
        factory = (await import("signalsmith-stretch")).default as StretchFactory;
      } catch (cause) {
        throw new Error('LivePlayer keylock and scrub need the optional peer dependency "signalsmith-stretch" (pnpm add signalsmith-stretch).', {
          cause,
        });
      }
    }
    // A live node needs an input, even an unconnected one: `numberOfInputs: 0` (right for an offline render) is silent in a live context.
    const ss = await factory(this.context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    ss.connect(this.ssGain);
    this.ss = ss;
    if (this.buffer) await this.feedStretch(this.buffer);
    this.stretchLatency = await ss.latency();
    this._ssReady.value = true;
    if (this._playing.value && !this._scrubbing.value) this.applyEngine();
  }

  private async feedStretch(buffer: AudioBuffer) {
    const ss = this.ss;
    if (!ss) return;
    await ss.dropBuffers();
    await ss.addBuffers(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice()));
  }

  /** Source-time playhead at context time `at` (default now), wrapped inside a loop. Exact at the time you ask for, and it extrapolates from the player's model for any time after the latest change. */
  positionAt(at: number = this.now): number {
    if (!this.moving) return this.anchorPos;
    let p = this.anchorPos + Math.max(0, at - this.anchorTime) * this.rate;
    if (this._scrubbing.value) return Math.min(Math.max(p, 0), this.duration);
    const loop = this._loop.value;
    if (loop && this.rate > 0 && this.anchorPos < loop.end && p >= loop.end) p = loop.start + ((p - loop.start) % (loop.end - loop.start));
    return Math.min(p, this.duration);
  }

  /** Puts a buffer on the player (stops it, clears the loop) and resolves when the keylock engine holds the samples, if it is ready. */
  async load(buffer: AudioBuffer): Promise<void> {
    this.pause();
    this.buffer = buffer;
    this.anchorPos = 0;
    this._position.value = 0;
    this._loop.value = null;
    this._loaded.value = true;
    await this.feedStretch(buffer);
  }

  /** Stops the player and removes the buffer. */
  unload(): void {
    this.pause();
    this.buffer = null;
    this.anchorPos = 0;
    this._position.value = 0;
    this._loop.value = null;
    this._loaded.value = false;
    void this.ss?.dropBuffers();
  }

  /** Starts at the playhead behind a 4 ms fade-in; at the end of the buffer it starts from 0. No effect while playing or with no buffer. */
  play(): void {
    if (!this.buffer || this._playing.value) return;
    if (this._scrubbing.value) this.scrub(null);
    if (this.anchorPos >= this.duration - 0.05) this.anchorPos = 0;
    this.rate = this.params.rate.value;
    this._playing.value = true;
    this.transition(this.desiredMode(), this.anchorPos);
    this.startTimer();
  }

  /** Holds the playhead behind a 4 ms fade-out. Ends a scrub first. */
  pause(): void {
    if (this._scrubbing.value) this.scrub(null);
    if (!this._playing.value) return;
    const end = this.silence(this.now + LEAD);
    const p = this.positionAt(end);
    this.anchorPos = p;
    this._playing.value = false;
    this._position.value = p;
    this.stopTimer();
  }

  /** Moves the playhead, clamped into the buffer. During playback the jump normally takes 10 ms, with a 4 ms fade each way. If scheduling runs late, the jump waits for the fade-out. A paused player remembers the position. */
  seek(seconds: number): void {
    const p = Math.max(0, Math.min(seconds, Math.max(0, this.duration - 0.01)));
    if (this._scrubbing.value) {
      this.reanchor(this.now);
      this.anchorPos = p;
      void this.ss?.schedule({ output: this.now, input: p });
    } else if (this._playing.value) {
      this.transition(this.mode ?? this.desiredMode(), p);
    } else {
      this.anchorPos = p;
    }
    this._position.value = p;
  }

  /** Loops `{ start, end }` (source seconds, with `0 <= start < end`), set while the playhead is inside it, or `null` to release without a jump. */
  setLoop(loop: LoopRegion | null): void {
    if (loop && !(loop.end > loop.start && loop.start >= 0)) throw new RangeError("LivePlayer loop needs 0 <= start < end.");
    this.reanchor(this.now);
    this._loop.value = loop ? { ...loop } : null;
    if (!this._playing.value || this._scrubbing.value) return;
    if (this.mode === "bp" && this.voice) {
      this.voice.src.loopStart = loop?.start ?? 0;
      this.voice.src.loopEnd = loop?.end ?? 0;
      this.voice.src.loop = loop !== null;
    } else if (this.mode === "ss") {
      void this.ss!.schedule({ output: this.now, loopStart: loop?.start ?? 0, loopEnd: loop?.end ?? 0 });
    }
  }

  /**
   * Scratch: plays at `rate` (any sign, zero allowed) from the playhead, playing or paused, until `scrub(null)`.
   * Call it once per animation frame while the hand is on the platter, with the rate the hand moved since the last frame (source seconds per second), and `scrub(null)` on release.
   * Pointer events alone are not enough: a hand that stops sends no more moves, so the last rate would keep playing, while a frame loop sees no movement and sends rate 0.
   * Scrubbing a playing player pauses nothing: `cells.playing` stays `true`. Rates near zero are silent. With keylock off the pitch follows
   * the rate like a record; with keylock on it stays. `scrub(null)` resumes `params.rate` if the player was playing, else stays paused.
   * Needs `cells.stretchReady`; otherwise it does nothing.
   */
  scrub(rate: number | null): void {
    if (!this.buffer) return;
    if (rate === null) {
      if (this._scrubbing.value) this.endScrub();
      return;
    }
    if (!this.ss) return;
    const t = this.now;
    if (!this._scrubbing.value) {
      const p = this.positionAt(t);
      this.scrubRate = rate;
      this._scrubbing.value = true;
      if (this.mode === "ss") {
        this.anchorPos = p;
        this.anchorTime = t;
        this.rate = rate;
        this.pushScrub(t);
      } else {
        this.rate = rate;
        this.transition("ss", p);
      }
      this.startTimer();
      return;
    }
    this.reanchor(t);
    this.scrubRate = rate;
    this.rate = rate;
    this.pushScrub(t);
  }

  private endScrub() {
    const t = this.now;
    const p = this.positionAt(t);
    this._scrubbing.value = false;
    this.rate = this.params.rate.value;
    if (this._playing.value) {
      if (this.desiredMode() === "ss") {
        this.anchorPos = p;
        this.anchorTime = t;
        this.ssGain.gain.cancelScheduledValues(t);
        this.ssGain.gain.setTargetAtTime(1, t, 0.004);
        void this.ss!.schedule({ output: t, rate: this.rate, semitones: this.ssSemitones(), active: true });
      } else {
        this.transition("bp", p);
      }
    } else {
      this.silence(t + LEAD);
      this.anchorPos = p;
      this._position.value = p;
      this.stopTimer();
    }
  }

  /** Without keylock a scrub's pitch follows the rate like a record, within what the stretcher handles; `pitch` rides on top. */
  private scrubSemitones(): number {
    const a = Math.abs(this.scrubRate);
    const follow = this.params.keylock.value || a < SCRUB_MUTE ? 0 : Math.max(-24, Math.min(12, 12 * Math.log2(a)));
    return follow + this.pitch;
  }

  private get pitch(): number {
    return clampPitch(this.params.pitch.value);
  }

  /** The semitones the stretcher is told: `pitch`, plus the record-like pitch of `rate` when keylock is off. */
  private ssSemitones(): number {
    if (this._scrubbing.value) return this.scrubSemitones();
    return this.pitch + (this.params.keylock.value ? 0 : 12 * Math.log2(Math.max(this.rate, 1e-3)));
  }

  private pushScrub(t: number) {
    this.ssGain.gain.cancelScheduledValues(t);
    this.ssGain.gain.setTargetAtTime(Math.abs(this.scrubRate) < SCRUB_MUTE ? 0 : 1, t, 0.004);
    void this.ss!.schedule({ output: t, rate: this.scrubRate, semitones: this.scrubSemitones(), active: true });
  }

  private desiredMode(): Mode {
    return this.ss && (this.params.keylock.value || this.pitch !== 0) ? "ss" : "bp";
  }

  private reanchor(t: number) {
    this.anchorPos = this.positionAt(t);
    this.anchorTime = t;
  }

  private applyRate(r: number) {
    if (this._scrubbing.value || !this._playing.value) {
      if (!this._scrubbing.value) this.rate = r;
      return;
    }
    if (r === this.rate || this.now < this.busyUntil) return;
    const t = this.now;
    this.reanchor(t);
    this.rate = r;
    if (this.mode === "bp" && this.voice) this.voice.src.playbackRate.value = r;
    else if (this.mode === "ss") void this.ss!.schedule({ output: t, rate: r, semitones: this.ssSemitones() });
  }

  /** Follows a `keylock` or `pitch` change: swaps the engine when the wanted one differs, else re-tunes the stretcher in place. */
  private applyEngine() {
    if (!this._playing.value || this._scrubbing.value) return;
    const target = this.desiredMode();
    // Inside the 4 ms after a start the engine holds a pending segment that a plain schedule would drop, so restart it instead.
    if (target !== this.mode || (this.mode === "ss" && this.now < this.busyUntil)) this.transition(target, null);
    else if (this.mode === "ss") void this.ss!.schedule({ output: this.now, semitones: this.ssSemitones() });
  }

  /** Fades the current voice out by `end`, starts `mode` at source position `pos` (default: where the playhead will be) from `end`. */
  private transition(mode: Mode, pos: number | null) {
    const faded = this.mode ? this.silence(this.now + LEAD, mode === "ss" && this.mode === "ss") : null;
    const loop = this._loop.value;
    let voice: BufferVoice | null = null;
    if (mode === "bp") {
      const src = new AudioBufferSourceNode(this.context, { buffer: this.buffer, playbackRate: this.rate, loop: loop !== null });
      if (loop) {
        src.loopStart = loop.start;
        src.loopEnd = loop.end;
      }
      const gain = new GainNode(this.context, { gain: 0 });
      src.connect(gain);
      gain.connect(this.out);
      voice = { src, gain };
    }
    // Read after the nodes are built: building them can take longer than the lead, and a source that starts late stays behind the playhead.
    const end = faded ?? this.now + LEAD;
    const at = pos ?? this.positionAt(end);
    this.anchorPos = at;
    this.anchorTime = end;
    this.busyUntil = end + FADE;
    this.mode = mode;
    this.voice = voice;
    if (voice) {
      voice.gain.gain.setValueAtTime(0, end);
      voice.gain.gain.linearRampToValueAtTime(1, end + FADE);
      voice.src.start(end, at);
    } else {
      const g = this.ssGain.gain;
      g.setValueAtTime(0, end);
      g.linearRampToValueAtTime(this._scrubbing.value && Math.abs(this.scrubRate) < SCRUB_MUTE ? 0 : 1, end + FADE);
      void this.ss!.schedule({
        output: end,
        input: at,
        rate: this.rate,
        semitones: this.ssSemitones(),
        active: true,
        loopStart: loop?.start ?? 0,
        loopEnd: loop?.end ?? 0,
      });
    }
  }

  /** Releases the sounding voice and returns the actual fade deadline. `keepStretch`: a stretch start follows in the same call, so leave its time map alone. */
  private silence(end: number, keepStretch = false) {
    if (this.voice) {
      const { src, gain } = this.voice;
      end = fadeOut(gain, end);
      src.stop(end + 0.002);
      src.onended = () => {
        src.disconnect();
        gain.disconnect();
      };
      this.voice = null;
    }
    if (this.mode === "ss") {
      end = fadeOut(this.ssGain, end);
      // One future segment at a time: a second `schedule()` would drop the first.
      if (!keepStretch) void this.ss?.schedule({ output: end, active: false });
    }
    if (!keepStretch) this.mode = null;
    return end;
  }

  private startTimer() {
    if (this.timer === null) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private stopTimer() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private tick() {
    if (!this.moving) return this.stopTimer();
    const p = this.positionAt();
    this._position.value = p;
    if (this._scrubbing.value) return;
    if (this.now >= this.busyUntil) {
      const r = this.params.rate.read();
      if (Math.abs(r - this.rate) > 1e-4) this.applyRate(r);
    }
    if (!this._loop.value && p >= this.duration - 0.001) {
      this.silence(this.now + LEAD);
      this.anchorPos = this.duration;
      this._playing.value = false;
      this._position.value = this.duration;
      this.stopTimer();
      this.onEnded?.();
    }
  }

  override dispose(): void {
    this.stopTimer();
    this._stopRate();
    this.silence(this.now + 0.001);
    this.ss?.disconnect();
    this.out.disconnect();
    super.dispose();
  }
}
