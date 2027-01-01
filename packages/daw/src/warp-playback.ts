import { AutomationCurve } from "@audiorective/core/automation";
import type { StretchFactory, StretchNode } from "@audiorective/player";
import { warpBeatToSource, warpChangePoints, warpContentBeat, warpSourcePerBeat, type WarpLoop } from "./clip-warp";
import { fadeSeconds, VoiceGain } from "./internal/playback-gain";
import { audioChannelCount, audioFrameCount, audioRecording } from "./model";
import type { AudioClip, AudioClipGainAutomation } from "./model";
import type { TempoMap } from "./tempo-map";
import type { AudioClipWindow, AudioHandle } from "./track-runtime";
import type { WarnFn } from "./workspace-warning";

/**
 * Real-time playback of warped audio clips: a clip on the beat grid is played by a Signalsmith Stretch node (`"stretch"`, pitch kept) or by plain
 * sources whose `playbackRate` follows the grid (`"repitch"`, pitch moves).
 *
 * One playback segment is scheduled per change point (a tempo step, a marker, the wrap of a loop, a seek or the start), never per tick: the stretch
 * worklet keeps one pending change, so a voice sends the next change only once the one before it has taken effect. The input time of every segment is
 * derived from the warp markers, the loop and the tempo map, so nothing accumulates between segments.
 */

/** Warped clips longer than this many seconds of recording hold a lot of memory in their stretch node (about 46 MB per stereo 2 minutes) and raise a warning. */
export const warpedClipWarnSeconds = 600;

/** Seconds a stretch node keeps sounding after it is told to go silent (its output tail), before a new clip may take it over. */
const stretchTail = 0.2;
/** Seconds a slot may sit unused before its node is released. */
const idleSeconds = 20;
/** Two source positions closer than this many seconds are one position; the same for two playback speeds closer than `RATE_NEAR`. */
const NEAR = 1e-4;
const RATE_NEAR = 1e-7;
/** A change this far in the past has taken effect in the worklet. */
const EFFECTIVE = 0.01;
/** An audio time no render reaches, for the change that wakes a stretch node of an offline render before it starts. */
const farFuture = 1e6;

/** One change of a voice's playback map: from `t` (AudioContext seconds) the voice plays `input` (seconds into its buffer) at `rate`, or is silent. */
export type Entry = { t: number; active: boolean; input: number; rate: number; sent: boolean; source?: AudioBufferSourceNode };

/** What a voice needs from the scheduler that owns it. */
export type WarpHost = {
  context: BaseAudioContext;
  /** Calls `fade` at once for an ordinary stop, or with the time of the cut when a live edit or a seek has chosen it. `fade` returns whether the voice sounded. */
  leave(fade: (at?: number) => boolean): void;
  /** When a voice that starts at `when` and joins a live cut begins to fade in; undefined for one that does not. */
  fadesIn(when: number): number | undefined;
  /** Called with the warning a voice's engine raised. */
  warn: WarnFn;
};

/** The audio a voice holds: a baked copy of the part of the recording it plays, and the second of the recording it starts at. */
type Baked = { channels: Float32Array[]; origin: number };

/** What identifies the baked audio of a clip: the recording, the span of it and everything baked into the samples. */
type LoadKey = {
  recording: object;
  lo: number;
  hi: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  automation: AudioClipGainAutomation | undefined;
  offset: number;
  window: number;
  looped: boolean;
};

const sameKey = (a: LoadKey | undefined, b: LoadKey): boolean =>
  !!a &&
  a.recording === b.recording &&
  a.lo === b.lo &&
  a.hi === b.hi &&
  a.gain === b.gain &&
  a.fadeIn === b.fadeIn &&
  a.fadeOut === b.fadeOut &&
  a.automation === b.automation &&
  a.offset === b.offset &&
  a.window === b.window &&
  a.looped === b.looped;

/** The loop of a warped clip as the warp helpers take it. */
const loopOf = (clip: AudioClip): WarpLoop | undefined => {
  const loop = clip.loop as { startBeat?: number; endBeat?: number } | undefined;
  return loop && loop.startBeat !== undefined && loop.endBeat !== undefined ? { startBeat: loop.startBeat, endBeat: loop.endBeat } : undefined;
};

/** The span of the recording, in seconds, that a warped clip reads: its window, and for a loop the loop's own range. */
function recordedSpan(clip: AudioClip): { lo: number; hi: number } {
  const warp = clip.warp!;
  const loop = loopOf(clip);
  const recording = audioRecording(clip);
  const total = recording.frames / clip.sampleRate;
  const first = warpBeatToSource(warp, clip.time);
  const last = warpBeatToSource(warp, clip.time + clip.duration);
  let lo = Math.min(first, last);
  let hi = Math.max(first, last);
  if (loop) {
    lo = Math.min(lo, warpBeatToSource(warp, loop.startBeat));
    hi = Math.max(hi, warpBeatToSource(warp, loop.endBeat));
  }
  lo = Math.max(0, Math.min(lo, clip.sourceOffset));
  hi = Math.min(total, Math.max(hi, clip.sourceOffset + audioFrameCount(clip) / clip.sampleRate));
  return { lo: Math.floor(lo * clip.sampleRate) / clip.sampleRate, hi: Math.ceil(hi * clip.sampleRate) / clip.sampleRate };
}

function loadKeyOf(clip: AudioClip): LoadKey {
  const { lo, hi } = recordedSpan(clip);
  const envelope = clip.envelope;
  return {
    recording: audioRecording(clip).key,
    lo,
    hi,
    gain: envelope?.gain ?? 1,
    fadeIn: envelope?.fadeIn ?? 0,
    fadeOut: envelope?.fadeOut ?? 0,
    automation: clip.gainAutomation,
    offset: clip.sourceOffset,
    window: audioFrameCount(clip),
    looped: !!clip.loop,
  };
}

/** Reads the part of a clip's recording a voice plays and bakes in the clip's gain, fades and gain automation. A looped clip keeps its gain but not its fades. */
async function readAudio(clip: AudioClip, key: LoadKey): Promise<Baked> {
  const recording = audioRecording(clip);
  const rate = clip.sampleRate;
  const first = Math.round(key.lo * rate);
  const count = Math.max(1, Math.round(key.hi * rate) - first);
  const source = recording.source;
  const channels: Float32Array[] = source.media
    ? (await source.media.readFrames(first, count)).map((channel) => Float32Array.from(channel))
    : source.channels.map((channel) => channel.slice(first, first + count));
  if (key.gain !== 1) for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= key.gain;
  const windowSeconds = key.window / rate;
  if (!key.looped && (key.fadeIn > 0 || key.fadeOut > 0))
    for (const channel of channels)
      for (let i = 0; i < channel.length; i++) {
        const inside = (first + i) / rate - key.offset;
        if (key.fadeIn > 0 && inside < key.fadeIn) channel[i] *= Math.max(0, inside / key.fadeIn);
        if (key.fadeOut > 0 && windowSeconds - inside < key.fadeOut) channel[i] *= Math.max(0, (windowSeconds - inside) / key.fadeOut);
      }
  const automation = key.automation;
  if (automation) {
    const curve = new AutomationCurve(automation.points);
    const shift = automation.sourceStart - key.offset;
    for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= curve.valueAt((first + i) / rate + shift);
  }
  return { channels, origin: first / rate };
}

/** `channels` at the sample rate `to`; a high-quality conversion by the browser's own resampler. */
async function resampled(channels: Float32Array[], from: number, to: number): Promise<Float32Array[]> {
  if (from === to) return channels;
  const length = Math.max(1, Math.round((channels[0].length * to) / from));
  const offline = new OfflineAudioContext(channels.length, length, to);
  const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: from });
  channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
  const player = new AudioBufferSourceNode(offline, { buffer });
  player.connect(offline.destination);
  player.start();
  const rendered = await offline.startRendering();
  return channels.map((_, index) => rendered.getChannelData(index));
}

/** One stretch node of a track, and the clip audio it holds. */
type Slot = {
  node: StretchNode;
  /** The audio the node holds, or is being given. */
  key: LoadKey | undefined;
  origin: number;
  /** True once the audio in `key` is in the node. */
  ready: boolean;
  loading: Promise<void>;
  owner: WarpVoice | null;
  /** When the slot last had a voice, for the least recently used pick and for idle release. */
  lastUsed: number;
};

type Pool = { destination: AudioNode; slots: Slot[]; creating: number };

/** One clip's playback: its planned changes and the engine that plays them. */
export class WarpVoice implements AudioHandle {
  readonly clipId: string;
  /** Planned changes in time order. */
  private entries: Entry[] = [];
  private readonly listeners = new Set<() => void>();
  private ended = false;
  private cancelled = false;
  private stopLimit: number | null = null;
  private lastSent: Entry | undefined;
  private endAt = Infinity;
  private readonly lane: VoiceGain;
  private startedAt = Infinity;
  private fadeIn = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private clip: AudioClip,
    private readonly engine: Engine,
    private readonly mode: "stretch" | "repitch",
    private readonly slot: Slot | undefined,
    private readonly gain: GainNode,
    repitch: Promise<{ buffer: AudioBuffer; origin: number }> | undefined,
  ) {
    this.clipId = clip.id;
    this.lane = new VoiceGain(gain.gain, 0);
    this.lane.setInitialValue(1);
    if (repitch) void repitch.then((loaded) => (this.repitchAudio = loaded));
  }

  private repitchAudio: { buffer: AudioBuffer; origin: number } | undefined;
  private current: AudioBufferSourceNode | undefined;
  private readonly sources = new Set<AudioBufferSourceNode>();

  /** The origin of the audio this voice plays: input times are seconds after it. */
  get origin(): number {
    return this.slot?.origin ?? this.repitchAudio?.origin ?? 0;
  }

  /** Whether the engine already holds the audio, so changes can be sent. */
  private get ready(): boolean {
    return this.mode === "stretch" ? !!this.slot && this.slot.ready && this.slot.owner === this : !!this.repitchAudio;
  }

  /** The origin the plan uses: known before the audio is in, because it comes from the clip. */
  readonly planOrigin = (): number => recordedSpan(this.clip).lo;

  /** Plan the part of this clip that lies in `span`, replacing what was planned from there on. */
  plan(clip: AudioClip, span: AudioClipWindow, tempo: TempoMap, now: number): void {
    if (this.ended || this.cancelled) return;
    this.clip = clip;
    const warp = clip.warp!;
    const loop = loopOf(clip);
    const origin = this.planOrigin();
    const startSeconds = tempo.beatToSeconds(clip.time);
    const endSeconds = tempo.beatToSeconds(clip.time + clip.duration);
    const stopSeconds = Math.min(span.stop, endSeconds, this.stopLimit === null ? Infinity : this.stopLimit);
    const from = Math.max(span.start, startSeconds);
    const to = Math.min(span.end, stopSeconds);
    if (from >= to - 1e-9) {
      // A window that holds only the end of the clip still ends the voice.
      if (stopSeconds <= span.end && stopSeconds >= span.start - 1e-9) this.setEnd(span.audioTime(stopSeconds), now);
      return;
    }
    const secondsAt = span.secondsAt ?? ((time: number) => span.start + (time - span.audioTime(span.start)));
    const t0 = span.audioTime(from);
    const first = Math.max(t0, now);
    const fromSeconds = Math.min(to, first === t0 ? from : secondsAt(first));
    const fromBeat = tempo.secondsToBeat(fromSeconds);
    const toBeat = tempo.secondsToBeat(to);
    const inner = warpChangePoints(warp, tempo, { fromBeat, toBeat }, { loop, start: clip.time }).map((point) => point.beat);
    // Where the audio clock changes tempo with no step in the map (a tempo edit ahead of now) is a change point too.
    for (const beat of span.tempoBreaks ?? [])
      if (beat > fromBeat + 1e-9 && beat < toBeat - 1e-9 && !inner.some((other) => Math.abs(other - beat) < 1e-9)) inner.push(beat);
    inner.sort((a, b) => a - b);
    const beats = [fromBeat, ...inner, toBeat];
    const planned: Entry[] = [];
    let rate = NaN;
    let input = NaN;
    let time = NaN;
    for (let index = 0; index + 1 < beats.length; index++) {
      const a = beats[index];
      const b = beats[index + 1];
      if (b - a < 1e-9) continue;
      const mid = (a + b) / 2;
      const content = warpContentBeat(mid, loop, clip.time);
      const perSecond = (warpSourcePerBeat(warp, content) * (span.bpmAtBeat ? span.bpmAtBeat(mid) : tempo.bpmAtBeat(mid))) / 60;
      const timeA = span.audioTime(tempo.beatToSeconds(a));
      const at = index === 0 ? first : timeA;
      const source = warpBeatToSource(warp, content) - perSecond * (span.audioTime(tempo.beatToSeconds(mid)) - timeA) - origin;
      const previous = index === 0 ? this.stateBefore(first - 1e-6) : { active: true, input: input + (at - time) * rate, rate };
      const continues = previous.active && Math.abs(previous.input - source) < NEAR && Math.abs(previous.rate - perSecond) < RATE_NEAR;
      if (!continues) planned.push({ t: at, active: true, input: source, rate: perSecond, sent: false });
      rate = perSecond;
      input = source;
      time = at;
    }
    // The end of the clip, or the stop the loop or an edit sets.
    const stoppedHere = stopSeconds <= span.end + 1e-9 && stopSeconds >= from - 1e-9;
    const endTime = stoppedHere ? span.audioTime(stopSeconds) : undefined;
    if (endTime !== undefined) planned.push({ t: endTime, active: false, input: 0, rate: 1, sent: false });
    this.replaceFrom(first - 1e-6, planned, now, to <= from ? first : span.audioTime(to));
    if (!this.fadeIn && this.startedAt === Infinity && planned[0]?.active) {
      this.startedAt = planned[0].t;
      const from = this.engine.host.fadesIn(planned[0].t);
      if (from !== undefined) {
        this.fadeIn = true;
        this.lane.setInitialValue(0);
        this.lane.setValueAtTime(0, from);
        this.lane.linearRampToValueAtTime(1, from + fadeSeconds);
      }
    }
  }

  /** What the planned changes before `time` say the voice is doing at `time`. */
  private stateBefore(time: number): { active: boolean; input: number; rate: number } {
    let last: Entry | undefined;
    for (const entry of this.entries) if (entry.t <= time) last = entry;
    if (!last || !last.active) return { active: false, input: 0, rate: 1 };
    return { active: true, input: last.input + (time - last.t) * last.rate, rate: last.rate };
  }

  private setEnd(t: number, now: number): void {
    this.replaceFrom(Math.max(t, now) - 1e-6, [{ t: Math.max(t, now), active: false, input: 0, rate: 1, sent: false }], now, t);
  }

  /** Replace every change from `from` on with `planned`; a change already sent that the new plan does not repeat is answered by one that puts the model back. */
  private replaceFrom(from: number, planned: Entry[], now: number, planEnd: number): void {
    const dropped = this.entries.filter((entry) => entry.t >= from);
    this.entries = this.entries.filter((entry) => entry.t < from);
    for (const entry of dropped) {
      if (!entry.sent) continue;
      const same = planned.find(
        (next) => Math.abs(next.t - entry.t) < 1e-6 && next.active === entry.active && Math.abs(next.input - entry.input) < NEAR,
      );
      if (same) {
        // Already in the engine: keep the sent entry and let the new plan carry on from it.
        planned.splice(planned.indexOf(same), 1, entry);
        continue;
      }
      this.engine.drop(this, entry);
      if (entry.t < now - 0.005) continue;
      // The engine still holds a change the plan no longer has: send what the plan says instead, at the same time.
      const state = this.stateWith(planned, entry.t);
      planned.push({ t: entry.t, active: state.active && entry.t <= planEnd + 1e-6, input: state.input, rate: state.rate, sent: false });
    }
    planned.sort((a, b) => a.t - b.t);
    this.entries.push(...planned);
    // What was sent and is still kept has taken effect or is pending; a dropped change no longer holds the next one back.
    this.lastSent = this.entries.findLast((entry) => entry.sent);
  }

  private stateWith(planned: readonly Entry[], time: number): { active: boolean; input: number; rate: number } {
    let last: Entry | undefined;
    for (const entry of [...this.entries, ...[...planned].sort((a, b) => a.t - b.t)]) if (entry.t < time - 1e-6) last = entry;
    if (!last || !last.active) return { active: false, input: 0, rate: 1 };
    return { active: true, input: last.input + (time - last.t) * last.rate, rate: last.rate };
  }

  /** Send the changes that fall within the look-ahead, one at a time for a stretch node; ends the voice once its last change has passed. */
  pump(now: number, horizon: number): void {
    if (this.ended) return;
    if (this.cancelled) {
      if (now >= this.endAt) this.finish();
      return;
    }
    if (this.ready) {
      for (const entry of this.entries) {
        if (entry.sent) continue;
        if (entry.t > horizon) break;
        if (this.mode === "stretch" && this.lastSent && this.lastSent.t > now - EFFECTIVE) break;
        this.engine.send(this, entry);
        entry.sent = true;
        this.lastSent = entry;
      }
    }
    // Changes that took effect long ago are no longer needed, apart from the last one.
    while (this.entries.length > 2 && this.entries[1].sent && this.entries[1].t < now - 2) this.entries.shift();
    const last = this.entries.at(-1);
    if (last && !last.active && last.sent && last.t < now - (this.mode === "stretch" ? stretchTail : 0.02)) this.finish();
  }

  /** Whether this voice still has something to play or to send. */
  get alive(): boolean {
    return !this.ended;
  }

  /** Whether `cancel()` has been called: the voice only fades out. */
  get isCancelled(): boolean {
    return this.cancelled;
  }

  /** The engine's node of a stretch voice. */
  get node(): StretchNode | undefined {
    return this.slot?.node;
  }

  get buffer(): AudioBuffer | undefined {
    return this.repitchAudio?.buffer;
  }

  get output(): AudioNode {
    return this.gain;
  }

  get currentSource(): AudioBufferSourceNode | undefined {
    return this.current;
  }
  set currentSource(source: AudioBufferSourceNode | undefined) {
    this.current = source;
    if (source) this.sources.add(source);
  }

  forgetSource(source: AudioBufferSourceNode): void {
    this.sources.delete(source);
    if (this.current === source) this.current = undefined;
  }

  setGainAutomation(): void {
    // The gain curve is part of the audio the voice holds: an edit sounds from the next start of the clip.
  }

  /** Fade out and let go of the engine, at the cut of a live edit when there is one. */
  cancel(): void {
    if (this.ended || this.cancelled) return;
    this.cancelled = true;
    this.entries = [];
    this.release();
    this.engine.host.leave((at) => {
      if (this.ended) return false;
      const now = this.engine.host.context.currentTime;
      const silent = this.lane.fadeOut(Math.max(at ?? now + 0.01, now + 0.005), fadeSeconds);
      this.engine.silence(this, silent);
      this.endAt = silent + (this.mode === "stretch" ? stretchTail : 0.02);
      // Nothing may tick any more (a stop or pause): the node and the gain are let go by a timer.
      this.timer = setTimeout(() => this.finish(), (this.endAt - now) * 1000 + 50);
      return true;
    });
  }

  /** Moves the end of what plays to `time` (the loop changed). */
  setStop(time: number | null): void {
    this.stopLimit = time;
    if (this.ended || this.cancelled) return;
    if (time === null) return;
    const now = this.engine.host.context.currentTime;
    this.replaceFrom(Math.max(time, now) - 1e-6, [{ t: Math.max(time, now), active: false, input: 0, rate: 1, sent: false }], now, time);
  }

  onEnded(listener: () => void): void {
    if (this.ended || this.cancelled) listener();
    else this.listeners.add(listener);
  }

  private release(): void {
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }

  /** Let go of the engine: the node is free for another clip and the gain stage is disconnected. */
  finish(): void {
    if (this.ended) return;
    this.ended = true;
    if (this.timer) clearTimeout(this.timer);
    this.release();
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop(0);
      } catch {
        // already stopped
      }
      source.disconnect();
    }
    this.sources.clear();
    this.engine.free(this);
    this.gain.disconnect();
  }
}

/** The warped-clip engine of one scheduler: the stretch factory, the per-track pools of nodes and every live voice. */
export class Engine {
  private factory: StretchFactory | undefined;
  private state: "unknown" | "loading" | "ready" | "missing" = "unknown";
  private loading: Promise<void> | undefined;
  private readonly pools = new Map<string, Pool>();
  private readonly voices = new Set<WarpVoice>();
  private readonly repitchAudio = new WeakMap<object, { key: LoadKey; audio: Promise<{ buffer: AudioBuffer; origin: number }> }>();
  private readonly warned = new Set<string>();
  private disposed = false;
  private sweeping: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly host: WarpHost,
    private readonly option: StretchFactory | false | undefined,
  ) {}

  /** Loads and messages to a stretch node that are still on their way. An offline render waits for them before it resumes (`settled`). */
  private readonly pending = new Set<Promise<unknown>>();
  /** The window of the last `pump`, so `settled` can send what a load that just finished made ready. */
  private lastPump = { now: 0, horizon: 0 };

  private track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    const done = () => void this.pending.delete(promise);
    promise.then(done, done);
    return promise;
  }

  /**
   * Resolves when every load and every message to a stretch node so far has arrived, and the changes a finished load made ready have been sent. An offline render awaits this
   * while it is suspended: a node that has not got a change when the render resumes would play the clip late.
   */
  async settled(): Promise<void> {
    for (let round = 0; round < 100 && this.pending.size; round++) {
      await Promise.all([...this.pending]);
      this.pump(this.lastPump.now, this.lastPump.horizon);
    }
  }

  /**
   * Makes the stretch nodes of a track's pool before an offline render starts, each with a change scheduled far ahead: in an `OfflineAudioContext` a node whose first change is sent
   * from a `suspend()` callback may stay silent, and a node that already holds one plays what it is sent later. The pool holds as many nodes as the track's clips can sound at once, at most two.
   */
  async warm(poolKey: string, destination: AudioNode, clips: readonly AudioClip[]): Promise<void> {
    const stretching = clips.filter((clip) => clip.warp?.mode === "stretch").length;
    if (this.disposed || !stretching) return;
    await this.track(this.resolveFactory());
    if (this.disposed || !this.factory) return;
    const pool = this.poolFor(poolKey, destination);
    while (pool.slots.length + pool.creating < Math.min(2, stretching)) await this.makeSlot(pool);
    await this.track(
      Promise.all(pool.slots.map((slot) => slot.node.schedule({ output: farFuture, active: true, input: 0, rate: 1 }).catch(() => undefined))),
    );
  }

  private warnOnce(clipId: string, code: "warp.stretch-unavailable" | "warp.too-long" | "warp.voices", message: string): void {
    const key = `${code}:${clipId}`;
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.host.warn(message, code);
  }

  /** Loads the optional `signalsmith-stretch` peer once. */
  private resolveFactory(): Promise<void> {
    if (this.state === "ready" || this.state === "missing") return Promise.resolve();
    this.loading ??= (async () => {
      this.state = "loading";
      try {
        if (this.option) this.factory = this.option;
        else if (this.option !== false) this.factory = (await import("signalsmith-stretch")).default as StretchFactory;
      } catch {
        this.factory = undefined;
      }
      this.state = this.factory ? "ready" : "missing";
    })();
    return this.loading;
  }

  /** Whether `mode` can use a stretch node: the engine is loaded and present. */
  private stretches(clip: AudioClip): boolean {
    return clip.warp!.mode === "stretch" && this.state === "ready";
  }

  /** Whether the engine knows yet if it can stretch. */
  get resolved(): boolean {
    return this.state === "ready" || this.state === "missing";
  }

  /**
   * Gets a clip's audio into an engine ahead of its start: loads the stretch factory if the clip needs it, then the audio into a free node of the track's
   * pool (or an AudioBuffer for repitch). Resolves when it is in; never rejects.
   */
  prepare(poolKey: string, destination: AudioNode, clip: AudioClip): Promise<void> {
    return this.track(this.prepared(poolKey, destination, clip));
  }

  private async prepared(poolKey: string, destination: AudioNode, clip: AudioClip): Promise<void> {
    if (this.disposed || !clip.warp) return;
    try {
      if (clip.warp.mode === "stretch") await this.resolveFactory();
      if (this.disposed) return;
      const key = loadKeyOf(clip);
      if (key.hi - key.lo > warpedClipWarnSeconds)
        this.warnOnce(
          clip.id,
          "warp.too-long",
          `Warped audio clip "${clip.id}" holds ${Math.round(key.hi - key.lo)} seconds of audio in memory while it plays (about ${Math.round(((key.hi - key.lo) * clip.sampleRate * 8) / 1e6)} MB for stereo); ` +
            "split it or turn its warp off to save memory.",
        );
      if (this.stretches(clip)) {
        const slot = await this.claim(poolKey, destination, clip, key);
        if (slot) await slot.loading;
      } else {
        if (clip.warp.mode === "stretch")
          this.warnOnce(
            clip.id,
            "warp.stretch-unavailable",
            'Warped audio plays with a changed pitch (repitch) because the optional package "signalsmith-stretch" is not installed: install it (pnpm add signalsmith-stretch) to keep the pitch.',
          );
        await this.bufferFor(clip, key).audio;
      }
    } catch (error) {
      this.host.warn(
        `Warped audio clip "${clip.id}" could not be loaded: ${error instanceof Error ? error.message : String(error)}.`,
        "warp.load-failed",
      );
    }
  }

  private bufferFor(clip: AudioClip, key: LoadKey): { key: LoadKey; audio: Promise<{ buffer: AudioBuffer; origin: number }> } {
    const known = this.repitchAudio.get(key.recording as object);
    if (known && sameKey(known.key, key)) return known;
    const audio = readAudio(clip, key).then(({ channels, origin }) => {
      const context = this.host.context;
      const buffer = context.createBuffer(channels.length, channels[0].length, clip.sampleRate);
      channels.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
      return { buffer, origin };
    });
    const entry = { key, audio };
    this.repitchAudio.set(key.recording as object, entry);
    return entry;
  }

  /** A slot of the track's pool that holds, or is free to be given, the audio of `clip`; undefined when both nodes are taken by other clips. */
  private async claim(poolKey: string, destination: AudioNode, clip: AudioClip, key: LoadKey): Promise<Slot | undefined> {
    const pool = this.poolFor(poolKey, destination);
    let slot = pool.slots.find((candidate) => sameKey(candidate.key, key) && this.takeable(candidate));
    slot ??= pool.slots.filter((candidate) => this.takeable(candidate)).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!slot && pool.slots.length + pool.creating < 2) slot = await this.makeSlot(pool);
    if (!slot) return undefined;
    if (!sameKey(slot.key, key)) this.load(slot, clip, key);
    return slot;
  }

  /** The pool of nodes for a track, made when there is none; a pool that feeds another destination is let go. */
  private poolFor(poolKey: string, destination: AudioNode): Pool {
    let pool = this.pools.get(poolKey);
    if (pool && pool.destination !== destination) {
      this.disposePool(poolKey);
      pool = undefined;
    }
    if (!pool) this.pools.set(poolKey, (pool = { destination, slots: [], creating: 0 }));
    return pool;
  }

  /** A new empty stretch node in `pool`. */
  private async makeSlot(pool: Pool): Promise<Slot> {
    pool.creating++;
    try {
      const node = await this.factory!(this.host.context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const slot: Slot = {
        node,
        key: undefined,
        origin: 0,
        ready: false,
        loading: Promise.resolve(),
        owner: null,
        lastUsed: this.host.context.currentTime,
      };
      pool.slots.push(slot);
      return slot;
    } finally {
      pool.creating--;
    }
  }

  private load(slot: Slot, clip: AudioClip, key: LoadKey): void {
    slot.key = key;
    slot.ready = false;
    const previous = slot.loading;
    slot.loading = previous
      .catch(() => undefined)
      .then(async () => {
        const baked = await readAudio(clip, key);
        const channels = await resampled(baked.channels, clip.sampleRate, this.host.context.sampleRate);
        if (slot.key !== key) return;
        await slot.node.dropBuffers();
        await slot.node.addBuffers(channels);
        slot.origin = baked.origin;
        slot.ready = true;
      });
    void this.track(slot.loading.catch(() => undefined));
  }

  /** A voice that plays `clip`: on a node of the track's pool, or by repitch. Undefined while the engine is not ready for it (its audio is on the way). */
  voice(poolKey: string, destination: AudioNode, clip: AudioClip): WarpVoice | undefined {
    if (this.disposed || !clip.warp) return undefined;
    if (clip.warp.mode === "stretch" && !this.resolved) {
      void this.prepare(poolKey, destination, clip);
      return undefined;
    }
    const key = loadKeyOf(clip);
    if (!this.stretches(clip)) return this.repitchVoice(clip, key, destination);
    const pool = this.pools.get(poolKey);
    const usable = pool && pool.destination === destination ? pool : undefined;
    const slot =
      usable?.slots.find((candidate) => sameKey(candidate.key, key) && this.takeable(candidate)) ??
      usable?.slots.filter((candidate) => this.takeable(candidate)).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!slot) {
      // The node is still being made, or both hold other clips.
      if (!usable || usable.slots.length < 2) void this.prepare(poolKey, destination, clip);
      else {
        this.warnOnce(
          clip.id,
          "warp.voices",
          `More than two warped clips of one track sound at once, so "${clip.id}" plays with a changed pitch (repitch) while it overlaps.`,
        );
        return this.repitchVoice(clip, key, destination);
      }
      return undefined;
    }
    if (!sameKey(slot.key, key)) this.load(slot, clip, key);
    const gain = this.host.context.createGain();
    if (audioChannelCount(clip) === 1) {
      // The node answers in stereo. A mono clip leaves it as mono, so the track's pan treats it as it would the clip without a warp.
      gain.channelCount = 1;
      gain.channelCountMode = "explicit";
    }
    gain.connect(destination);
    const voice = new WarpVoice(clip, this, "stretch", slot, gain, undefined);
    slot.owner = voice;
    slot.lastUsed = this.host.context.currentTime;
    slot.node.connect(gain);
    this.voices.add(voice);
    return voice;
  }

  private repitchVoice(clip: AudioClip, key: LoadKey, destination: AudioNode): WarpVoice | undefined {
    if (clip.warp!.mode === "stretch")
      this.warnOnce(
        clip.id,
        "warp.stretch-unavailable",
        'Warped audio plays with a changed pitch (repitch) because the optional package "signalsmith-stretch" is not installed: install it (pnpm add signalsmith-stretch) to keep the pitch.',
      );
    const gain = this.host.context.createGain();
    gain.connect(destination);
    const voice = new WarpVoice(clip, this, "repitch", undefined, gain, this.bufferFor(clip, key).audio);
    this.voices.add(voice);
    return voice;
  }

  /** Whether a slot may be given to a new voice: nothing plays on it, or what does is already cancelled. */
  private takeable(slot: Slot): boolean {
    return !slot.owner || !slot.owner.alive || slot.owner.isCancelled;
  }

  /** Hand one change to the engine of the voice. */
  send(voice: WarpVoice, entry: Entry): void {
    const now = this.host.context.currentTime;
    if (voice.node) {
      const change = entry.active
        ? { output: entry.t, active: true, input: Math.max(0, entry.input), rate: entry.rate }
        : { output: entry.t, active: false };
      void this.track(voice.node.schedule(change).catch(() => undefined));
      return;
    }
    const audio = voice.buffer;
    if (!audio) return;
    const previous = voice.currentSource;
    if (previous) {
      previous.stop(Math.max(entry.t, now));
      voice.currentSource = undefined;
    }
    if (!entry.active) return;
    let when = entry.t;
    let offset = entry.input;
    if (offset < 0) {
      when += -offset / entry.rate;
      offset = 0;
    }
    if (when < now) {
      offset += (now - when) * entry.rate;
      when = now;
    }
    if (offset >= audio.duration) return;
    const source = this.host.context.createBufferSource();
    source.buffer = audio;
    source.playbackRate.value = entry.rate;
    source.connect(voice.output);
    source.onended = () => {
      source.disconnect();
      voice.forgetSource(source);
    };
    source.start(when, offset);
    entry.source = source;
    voice.currentSource = source;
  }

  /** A sent change the plan no longer has: a repitch source that has not started is withdrawn. */
  drop(_voice: WarpVoice, entry: Entry): void {
    if (entry.source) {
      try {
        entry.source.stop(0);
      } catch {
        // already stopped
      }
    }
  }

  /** The voice is cancelled: its engine goes silent at `time`. */
  silence(voice: WarpVoice, time: number): void {
    if (voice.node) void voice.node.schedule({ output: time, active: false }).catch(() => undefined);
    else
      for (const source of [voice.currentSource]) {
        try {
          source?.stop(time);
        } catch {
          // already stopped
        }
      }
  }

  /** A voice ended: its node is free, and the gain stage is let go. */
  free(voice: WarpVoice): void {
    this.voices.delete(voice);
    const node = voice.node;
    if (node)
      try {
        node.disconnect(voice.output);
      } catch {
        // already disconnected
      }
    for (const pool of this.pools.values())
      for (const slot of pool.slots)
        if (slot.owner === voice) {
          slot.owner = null;
          slot.lastUsed = this.host.context.currentTime;
        }
    this.armSweep();
  }

  /** The transport may stay stopped, so nothing ticks to release idle nodes: a timer does, until no pool is left. */
  private armSweep(): void {
    if (this.sweeping || this.disposed) return;
    this.sweeping = setTimeout(
      () => {
        this.sweeping = undefined;
        this.sweep(this.host.context.currentTime);
        if (this.pools.size) this.armSweep();
      },
      (idleSeconds + 1) * 1000,
    );
  }

  /** Release the pools whose nodes have had no voice for a long time. */
  private sweep(now: number): void {
    for (const [key, pool] of this.pools)
      if (!pool.creating && pool.slots.every((slot) => (!slot.owner || !slot.owner.alive) && now - slot.lastUsed > idleSeconds))
        this.disposePool(key);
  }

  /** Send due changes of every voice, end finished ones and release nodes that have been idle for a long time. */
  pump(now: number, horizon: number): void {
    this.lastPump = { now, horizon };
    for (const voice of [...this.voices]) voice.pump(now, horizon);
    this.sweep(now);
  }

  private disposePool(key: string): void {
    const pool = this.pools.get(key);
    if (!pool) return;
    this.pools.delete(key);
    for (const slot of pool.slots) {
      slot.owner?.finish();
      void slot.node.dropBuffers().catch(() => undefined);
      slot.node.disconnect();
    }
  }

  /** Cancel and release everything (the tracks are being disposed, or the workspace is). */
  dispose(): void {
    this.disposed = true;
    if (this.sweeping) clearTimeout(this.sweeping);
    for (const voice of [...this.voices]) voice.finish();
    for (const key of [...this.pools.keys()]) this.disposePool(key);
  }
}
