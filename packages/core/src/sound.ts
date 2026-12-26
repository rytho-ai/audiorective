import { LiveExpression } from "./live-expression";
import { cell, readonlyCell, type Cell, type ReadonlyCell } from "./Cell";

/** A note name such as "C4" or "F#3" (C4 is MIDI 60). */
export type NoteName = `${"A" | "B" | "C" | "D" | "E" | "F" | "G"}${"#" | "b" | ""}${number}`;

/** One point of a hit's curve: seconds from the hit's start and the value there. */
export type HitPoint = Readonly<{
  /** Seconds from the hit's `when`, 0 or more. */
  time: number;
  /** Cents for the `pitch` curve, a linear multiplier of the voice level for the `gain` curve, 0 to 1 for the `timbre` curve. */
  value: number;
}>;
/** A note's curves as a sound hears them: linear between points, the first value held before the first point and the last value after the last. */
export type HitExpression = Readonly<{
  /** Cents added to the hit's pitch and `detune` over time. */
  pitch?: readonly HitPoint[];
  /** Linear multiplier of the voice's level over time. */
  gain?: readonly HitPoint[];
  /** One free value of the hit over time, 0 to 1. What it changes is the sound's choice: a built-in tone or buffer has no timbre and ignores it, a factory may read it. */
  timbre?: readonly HitPoint[];
}>;

/** One hit as a sound factory sees it. */
export type SoundHit = Readonly<{
  /** Audio-context seconds the voice starts; never in the past. */
  when: number;
  /** 0..1. The player already scales the voice's level by it after the factory's output; use it only to shape timbre. */
  velocity: number;
  /** Semitones from the sound's natural pitch (note minus `rootNote`, plus any `pitch` option or step pitch). A factory applies it itself; a buffer follows it as `playbackRate = 2 ** (pitch / 12)`. */
  pitch: number;
  /** Seconds the hit is held: a step's or clip's length, or Infinity for `trigger` and `noteOn` (held until `noteOff` or `stop`). */
  duration: number;
  /** Cents added to `pitch` for the whole hit (a note's `detune`); absent or 0 for none. A buffer follows it automatically; a factory applies it itself. */
  detune?: number;
  /** Curves over the hit's length (seconds from `when`): `pitch` in cents on top of `pitch` and `detune`, `gain` a multiplier of the level, `timbre` 0 to 1. A buffer and a built-in tone follow `pitch` and `gain` automatically and ignore `timbre`; a factory reads them itself. Absent for none. */
  expression?: HitExpression;
}>;

/** A voice made of several nodes, returned unconnected and unstarted. */
export type SoundVoice = Readonly<{
  /** The last node of the chain; the player connects it (velocity and release are applied after it). */
  output: AudioNode;
  /** Sources the player starts at `hit.when` and stops when the voice ends; the voice is freed once all have ended. */
  sources: readonly AudioScheduledSourceNode[];
  /** Seconds after `hit.when` at which a one-shot ends by itself, however long the hit is held. Default: the voice is held for `hit.duration`, then faded over `release`. */
  duration?: number;
}>;

/**
 * Builds one voice per hit without connecting or starting it: return a single source node (it is also the output), or `{ output, sources, duration? }` for a chain.
 * Schedule envelopes from `hit.when`; the player does the connecting, starting, holding for `hit.duration`, stopping, release fade and cleanup.
 */
export type SoundFactory = (context: BaseAudioContext, hit: SoundHit) => AudioScheduledSourceNode | SoundVoice;

/**
 * What a player plays per hit: a note name (the built-in triangle tone), a decoded sample or a sound factory. `Sampler`, `PadBank` pads, sequencer lanes and launcher clips all take it,
 * so one object serves a button and a lane. A note name plays a triangle oscillator at that note's frequency times `2 ** (hit.pitch / 12)`, with a 4 ms attack and,
 * for a finite `hit.duration` (at least 50 ms), an exponential decay over it; with `Infinity` it sustains at a peak of 0.5 (headroom for several voices) until stopped.
 */
export type Sound = NoteName | AudioBuffer | SoundFactory;

/** Per-hit options shared by `Sampler.trigger`, `Sampler.noteOn`, `PadBank.trigger` and `playSound` callers. */
export type PlayOptions = Readonly<{
  /** 0..1, scales this voice's level. Default 1. */
  velocity?: number;
  /** Audio-context seconds to start, the same unit as the `time` that `@audiorective/clock` hands out on each grid point. Default now; a time in the past plays now. */
  when?: number;
  /** Semitones added to the hit's transposition. Default 0. */
  pitch?: number;
  /** Seconds into a buffer where playback starts, like `AudioBufferSourceNode.start`'s offset. Default 0; ignored by factories and tones. */
  offset?: number;
  /**
   * Seconds to play: a buffer's portion length (default to its end, its length divided by the playback rate), or `hit.duration` for a factory or tone (default held until stop).
   * A buffer plays from `offset` for `duration` seconds of buffer, like `AudioBufferSourceNode.start(when, offset, duration)`; a sequencer step's or clip's length does not cut it.
   * With `loop` it is how long the loop is held before its release.
   */
  duration?: number;
  /**
   * Buffers only: repeat the buffer (or the region `loopStart`..`loopEnd`) until the voice is stopped or `duration` is over. Default false; ignored by factories and tones.
   * The loop plays at the hit's pitch and `offset` is where the first pass starts. A looping voice has no end of its own, so `duration` is the hold time, not a portion of the buffer.
   * For a finite `duration` (a sequencer step, `trigger({ duration })`) the loop ends after that long and fades over `release` like any held voice; a choke or `stopAll` fades it the same way.
   * `PadBank` pads take it per pad and per hit.
   */
  loop?: boolean;
  /** Seconds into the buffer where each repeat begins, with `loop`. Default 0. The part before it plays once, as an intro. */
  loopStart?: number;
  /** Seconds into the buffer where each repeat ends and jumps back to `loopStart`, with `loop`. Default the end of the buffer. A region where `loopEnd` is not after `loopStart` loops the whole buffer, like `AudioBufferSourceNode`. */
  loopEnd?: number;
  /** Cents added to the hit's pitch, -1200..1200 for a note's `detune` (any finite value here). Default 0. */
  detune?: number;
  /** Pitch (cents), gain (linear) and timbre (0 to 1) curves in seconds from `when`; see `HitExpression`. A built-in tone or buffer applies pitch and gain sample-accurately and has no timbre. `MidiClip` hands a note's `detune` and `expression` to a `Sampler` this way. */
  expression?: HitExpression;
}>;

/** One sounding hit, returned by `trigger` and `noteOn`. Freed by the player when it ends; you never construct one. */
export interface Voice {
  /** MIDI note it plays, or null when made by `trigger`. */
  readonly note: number | null;
  /** Audio-context seconds it starts. */
  readonly when: number;
  /** True until it has ended (stopped, stolen, choked, or ran out), including while it is still scheduled ahead. */
  readonly playing: ReadonlyCell<boolean>;
  /** False while the voice is scheduled ahead, true once the context clock has reached `when` (a timer aligned to audio time flips it); a voice stopped before it starts stays false. */
  readonly started: ReadonlyCell<boolean>;
  /**
   * Fades out over the player's `release` from `when` (default now), then ends. With no time or a past time the voice ends for its callers at once (`playing` is false and the player's voice count drops)
   * while the nodes ring out over `release` and then disconnect. A later `stop(when)` replaces an earlier pending one, like `AudioScheduledSourceNode.stop`.
   * Stopping a voice that has not started yet drops it silently (`playing` goes false, `started` stays false). Calling it again after the release does nothing.
   */
  stop(when?: number): void;
  /** Change one built-in buffer voice. Returns false after release or for a time at or beyond its stop. Supply pitch or one gain field. Omitted lanes keep their schedules. */
  express?(target: {
    /** Finite cents added to the scored pitch including detune. Initially 0. */
    pitchCents?: number;
    /** Nonnegative multiplier of the scored level, initially 1. Mutually exclusive with gainFactor. */
    gain?: number;
    /** Nonnegative factor times the live multiplier at when, instead of gain. Use gain: 1 to restore the score. */
    gainFactor?: number;
    /** Absolute audio seconds. Defaults to now, clamped to now and the onset. */
    when?: number;
    /** Linear transition in nonnegative seconds from the current gesture at when, replacing later values in that lane. Default 0. */
    ramp?: number;
  }): boolean;
}

const SOUND_ERROR = 'Sound needs a note name like "C4", an AudioBuffer or a sound factory function.';
const TONE_NOTE = /^([A-G])([#b]?)(-?\d+)$/;
const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Frequency in Hz of a note name (A4 = 440), or undefined when `text` is not a note name. */
function noteHz(text: string): number | undefined {
  const match = TONE_NOTE.exec(text);
  if (!match) return undefined;
  const midi = 12 * (Number(match[3]) + 1) + SEMITONES[match[1]!]! + (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Throws unless `sound` is a note name, an AudioBuffer or a function. */
export function assertSound(sound: unknown): asserts sound is Sound {
  if (typeof sound === "function") return;
  if (typeof sound === "string" && noteHz(sound) !== undefined) return;
  if (typeof AudioBuffer !== "undefined" && sound instanceof AudioBuffer) return;
  throw new Error(SOUND_ERROR);
}

const NOTE = /^([A-Ga-g])([#b]?)(-?\d+)$/;
const SEMITONE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI number of a note name or number. Throws for anything that is not a MIDI note from 0 to 127. */
export function noteNumber(note: number | NoteName): number {
  let value: number | undefined;
  if (typeof note === "number") value = note;
  else {
    const match = NOTE.exec(String(note));
    if (match) value = 12 * (Number(match[3]) + 1) + SEMITONE[match[1]!.toUpperCase()]! + (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0);
  }
  if (value === undefined || !Number.isFinite(value) || value < 0 || value > 127) {
    throw new Error('Note needs a MIDI number from 0 to 127 or a note name like "C4".');
  }
  return value;
}

/** What `playSound` takes besides the hit. */
export type PlaySoundOptions = Readonly<{
  /** Seconds a stopped voice fades out. Default 0.005. A function is read each time the voice is released, so the fade follows a live value. */
  release?: number | (() => number);
  /** MIDI note the voice reports. Default null. */
  note?: number | null;
  /** Hold an open-ended voice for `hit.duration` before fading it. Default true; false leaves `hit.duration` informational and only `stop` ends the voice. */
  hold?: boolean;
  /** Seconds into a buffer where playback starts. Default 0. */
  offset?: number;
  /** Seconds of a buffer to play. Default to its end. Ignored with `loop`: a looping voice is held for `hit.duration`. */
  span?: number;
  /** Buffers only: repeat the buffer, or the region `loopStart`..`loopEnd`, until the voice is stopped or `hit.duration` is over. Default false. */
  loop?: boolean;
  /** Seconds into the buffer where each repeat begins, with `loop`. Default 0. */
  loopStart?: number;
  /** Seconds into the buffer where each repeat ends, with `loop`. Default the end of the buffer. */
  loopEnd?: number;
  /** Called once when every node of the voice is disconnected, after a release has rung out. */
  onFree?: () => void;
}>;

const isSourceNode = (value: unknown): value is AudioScheduledSourceNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as AudioScheduledSourceNode).start === "function" &&
  typeof (value as AudioScheduledSourceNode).stop === "function";

/** Peak gain of a full-velocity tone before the player's velocity: leaves headroom for several voices summing. */
const TONE_PEAK = 0.5;
const TONE_ATTACK = 0.004;
const TONE_MIN_BODY = 0.05;
const TONE_RELEASE = 0.02;

/** Schedules `points` on `param` from `when`: the first value at the start, a linear ramp to each later point. */
function scheduleCurve(param: AudioParam, points: readonly HitPoint[], when: number, offset: number): void {
  param.setValueAtTime(offset + points[0]!.value, when);
  for (const point of points) if (point.time > 0) param.linearRampToValueAtTime(offset + point.value, when + point.time);
}

function resolveVoice(
  context: BaseAudioContext,
  sound: Sound,
  hit: SoundHit,
  region: { offset: number; span: number | undefined; loop?: { start: number | undefined; end: number | undefined } },
): {
  output: AudioNode;
  sources: readonly AudioScheduledSourceNode[];
  own: number | undefined;
  start?: [number, number | undefined];
} {
  const bent = (hit.detune ?? 0) !== 0 || !!hit.expression?.pitch?.length;
  const shaped = !!hit.expression?.gain?.length;
  /** The curve's gain stage after the source, when the hit has a gain curve. */
  const shape = (output: AudioNode): AudioNode => {
    if (!shaped) return output;
    const stage = new GainNode(context, { gain: 0 });
    scheduleCurve(stage.gain, hit.expression!.gain!, hit.when, 0);
    output.connect(stage);
    return stage;
  };
  /** Applies detune and the pitch curve to a source's own `detune` parameter. */
  const bend = (source: { detune: AudioParam }) => {
    if (!bent) return;
    scheduleCurve(source.detune, hit.expression?.pitch?.length ? hit.expression.pitch : [{ time: 0, value: 0 }], hit.when, hit.detune ?? 0);
  };
  if (typeof sound === "string") {
    const osc = new OscillatorNode(context, { type: "triangle", frequency: noteHz(sound)! * 2 ** (hit.pitch / 12) });
    bend(osc);
    const env = new GainNode(context);
    osc.connect(env);
    const { when } = hit;
    const out = shape(env);
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(TONE_PEAK, when + TONE_ATTACK);
    if (!Number.isFinite(hit.duration)) return { output: out, sources: [osc], own: undefined };
    const body = Math.max(hit.duration, TONE_MIN_BODY);
    env.gain.exponentialRampToValueAtTime(Math.max(TONE_PEAK * 0.001, 1e-5), when + body);
    env.gain.setValueAtTime(0, when + body + 1e-4);
    return { output: out, sources: [osc], own: body + TONE_RELEASE };
  }
  if (typeof sound !== "function") {
    const rate = 2 ** (hit.pitch / 12);
    const source = new AudioBufferSourceNode(context, { buffer: sound, playbackRate: rate });
    bend(source);
    if (region.loop) {
      // A looping voice has no end of its own: `hit.duration` or `stop` ends it, so there is no `own` and no span.
      source.loop = true;
      if (region.loop.start !== undefined) source.loopStart = region.loop.start;
      if (region.loop.end !== undefined) source.loopEnd = region.loop.end;
      return { output: shape(source), sources: [source], own: undefined, start: [region.offset, undefined] };
    }
    // Pitch can change mid-note. Let the source exhaust its buffer or span at the actual rate.
    return { output: shape(source), sources: [source], own: undefined, start: [region.offset, region.span] };
  }
  const made = sound(context, hit) as unknown;
  if (isSourceNode(made)) return { output: made, sources: [made], own: undefined };
  const voice = made as Partial<SoundVoice> | null;
  if (
    voice &&
    typeof voice === "object" &&
    voice.output instanceof AudioNode &&
    Array.isArray(voice.sources) &&
    voice.sources.length > 0 &&
    voice.sources.every(isSourceNode)
  ) {
    if (voice.duration !== undefined && (!Number.isFinite(voice.duration) || voice.duration < 0)) {
      throw new Error("Sound factory duration needs finite seconds from 0.");
    }
    return { output: voice.output, sources: voice.sources, own: voice.duration };
  }
  throw new Error("Sound factory needs to return an AudioScheduledSourceNode or { output, sources } with at least one source.");
}

class PlayedVoice implements Voice {
  readonly note: number | null;
  readonly when: number;
  private readonly state: Cell<boolean> = cell(true);
  readonly playing: ReadonlyCell<boolean> = readonlyCell(this.state);
  private readonly begun: Cell<boolean> = cell(true);
  readonly started: ReadonlyCell<boolean> = readonlyCell(this.begun);
  private readonly gain: GainNode;
  private readonly output: AudioNode;
  private readonly sources: readonly AudioScheduledSourceNode[];
  private readonly velocity: number;
  private readonly release: () => number;
  private readonly onFree: (() => void) | undefined;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private freed = false;
  private readonly context: BaseAudioContext;
  private readonly limit: number;
  private heldEnd = Infinity;
  private explicit: number | null = null;
  private open = 0;
  private done = false;
  private live?: LiveExpression;
  readonly express?: Voice["express"];

  constructor(context: BaseAudioContext, sound: Sound, destination: AudioNode, hit: SoundHit, release: () => number, options: PlaySoundOptions) {
    const hold = options.hold ?? true;
    this.onFree = options.onFree;
    this.context = context;
    this.note = options.note ?? null;
    this.when = hit.when;
    this.release = release;
    this.velocity = hit.velocity;
    const { output, sources, own, start } = resolveVoice(context, sound, hit, {
      offset: options.offset ?? 0,
      span: options.span,
      loop: options.loop ? { start: options.loopStart, end: options.loopEnd } : undefined,
    });
    this.output = output;
    this.sources = sources;
    this.limit = own === undefined ? Infinity : hit.when + own;
    this.gain = new GainNode(context, { gain: hit.velocity });
    output.connect(this.gain);
    this.gain.connect(destination);
    if (start) {
      this.express = (target) => {
        if (this.done || context.state === "closed") return false;
        const stop = Math.min(this.heldEnd, this.explicit ?? Infinity);
        if (context.currentTime >= stop) return false;
        this.live ??= new LiveExpression(
          sources[0] as AudioBufferSourceNode,
          output,
          this.gain,
          Boolean(hit.detune || hit.expression?.pitch?.length),
        );
        return this.live.apply(target, hit.when, stop);
      };
    }
    // A voice scheduled ahead has not started until its time; a timer aligned to audio time, like PadBank's cleanup timer, flips the cell.
    if (hit.when > context.currentTime) {
      this.begun.value = false;
      this.awaitStart();
    }
    this.open = sources.length;
    for (const source of sources) {
      source.addEventListener("ended", () => this.ended(), { once: true });
      if (start && source instanceof AudioBufferSourceNode) source.start(hit.when, start[0], start[1]);
      else source.start(hit.when);
    }
    if (own !== undefined) for (const source of sources) source.stop(hit.when + own);
    else if ((!start || options.loop) && hold && Number.isFinite(hit.duration)) {
      this.heldEnd = hit.when + Math.max(0, hit.duration);
      this.fade();
    }
  }

  /** Schedule the release at the earlier of the held end and the explicit stop; a later `stop(when)` replaces an earlier pending one, like `AudioScheduledSourceNode.stop`. */
  private fade(): void {
    const at = Math.min(this.heldEnd, this.explicit ?? Infinity);
    if (!Number.isFinite(at)) return;
    this.live?.freeze(at);
    const { gain } = this.gain;
    gain.cancelScheduledValues(0);
    gain.setValueAtTime(this.velocity, at);
    const release = Math.max(0, this.release());
    gain.linearRampToValueAtTime(0, at + release);
    for (const source of this.sources) {
      try {
        source.stop(Math.min(at + release, this.limit));
      } catch {
        // already stopped
      }
    }
  }

  /** Wait for the context clock to reach `when`, then mark the voice started. */
  private awaitStart(): void {
    const wait = Math.max(1, Math.ceil((this.when - this.context.currentTime) * 1000));
    this.startTimer = setTimeout(() => {
      this.startTimer = undefined;
      if (this.done) return;
      if (this.context.currentTime >= this.when) this.begun.value = true;
      else this.awaitStart();
    }, wait);
  }

  stop(when?: number): void {
    if (this.done) return;
    const now = this.context.currentTime;
    if (this.explicit !== null && this.explicit <= now) return;
    const at = Math.max(when ?? now, now);
    this.explicit = at;
    if (at <= this.when) {
      // Not started yet: Web Audio's stop before start, nothing is ever heard.
      for (const source of this.sources) {
        try {
          source.stop(at);
        } catch {
          // already stopped
        }
      }
      this.cleanup();
      this.finish();
      return;
    }
    this.fade();
    if (at <= now) this.finish();
  }

  private ended(): void {
    if (--this.open > 0) return;
    this.cleanup();
    this.finish();
  }

  private cleanup(): void {
    this.output.disconnect();
    this.gain.disconnect();
    if (this.freed) return;
    this.freed = true;
    this.live?.dispose();
    this.onFree?.();
  }

  /** The voice is over for its callers; nodes still ringing out disconnect themselves when their sources end. */
  private finish(): void {
    if (this.done) return;
    this.done = true;
    if (this.startTimer !== undefined) clearTimeout(this.startTimer);
    this.startTimer = undefined;
    this.state.value = false;
  }
}

/**
 * Plays one hit of `sound` into `destination`: connects the factory's output behind one velocity gain, starts every source at `hit.when`,
 * holds an open-ended voice for `hit.duration`, fades it over `options.release` when stopped, and frees every node when it ends.
 * This is the voice machinery under `Sampler`, `PadBank`, sequencer lanes and launcher clips, exported for blocks that own their own routing.
 * Use `Sampler` unless you need your own gating, as `PadBank` does for choke.
 */
export function playSound(context: BaseAudioContext, sound: Sound, destination: AudioNode, hit: SoundHit, options: PlaySoundOptions = {}): Voice {
  assertSound(sound);
  if (!Number.isFinite(hit.when)) throw new Error("Sound hit needs a finite time in seconds.");
  if (!Number.isFinite(hit.velocity)) throw new Error("Sound hit needs a velocity from 0 to 1.");
  if (!Number.isFinite(hit.pitch)) throw new Error("Sound hit needs finite semitones for pitch.");
  if (hit.detune !== undefined && !Number.isFinite(hit.detune)) throw new Error("Sound hit needs finite cents for detune.");
  for (const curve of [hit.expression?.pitch, hit.expression?.gain, hit.expression?.timbre])
    if (curve !== undefined && !(Array.isArray(curve) && curve.every((p) => Number.isFinite(p?.time) && p.time >= 0 && Number.isFinite(p?.value))))
      throw new Error("Sound hit needs expression curves of finite points with times from 0.");
  for (const seconds of [options.offset, options.span])
    if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0))
      throw new Error("Sound hit needs finite seconds from 0 for offset and duration.");
  for (const seconds of [options.loopStart, options.loopEnd])
    if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0))
      throw new Error("Sound hit needs finite seconds from 0 for loopStart and loopEnd.");
  const setting = options.release;
  const release = typeof setting === "function" ? setting : () => setting ?? 0.005;
  const at = Math.max(hit.when, context.currentTime);
  return new PlayedVoice(context, sound, destination, { ...hit, when: at, velocity: Math.min(1, Math.max(0, hit.velocity)) }, release, options);
}
