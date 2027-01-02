/**
 * Real-time pitch-preserving playback of a buffer clip: the clip's audio sits in a Signalsmith Stretch node and a voice tells the node, one change at a time,
 * which second of the buffer plays at which speed. A change is made at every change point (the start, a tempo step, a sample of a tempo ramp, the wrap of a
 * loop, the end), never per tick, and the input time of each is re-derived from the clip's beat position, so nothing accumulates between changes.
 *
 * The node keeps one pending change, so a voice sends the next only once the one before it has taken effect. The types below are the shapes of the optional
 * `signalsmith-stretch` peer; the launcher keeps its own copy because a capability module imports only `core` (the `player` package declares the same shapes).
 */

/** One change to a stretch node's time map: from `output` it plays second `input` of its buffer at `rate`, or goes silent. */
export type StretchChange = {
  /** Audio-context time at which the change is heard; the node compensates its own latency. */
  output: number;
  /** `false` goes silent; `true` plays. */
  active: boolean;
  /** Seconds of the buffer heard at `output`; omitted continues from where the previous change had reached. */
  input?: number;
  /** Playback speed; 1 is the buffer's own speed. */
  rate?: number;
  /** Pitch shift in semitones. */
  semitones?: number;
  /** Start, in seconds of the buffer, of the region the node repeats by itself. */
  loopStart?: number;
  /** End of that region; 0 for both means no loop. */
  loopEnd?: number;
};

/** The part of the `signalsmith-stretch` node the launcher uses. */
export interface StretchNode extends AudioNode {
  /** Applies `change` to the time map; a later call drops a change still pending in the future. */
  schedule(change: StretchChange): Promise<void>;
  /** Drops every held buffer. */
  dropBuffers(): Promise<unknown>;
  /** Appends channel data, copied by the node. */
  addBuffers(buffers: Float32Array[]): Promise<number>;
}

/** The default export of `signalsmith-stretch`. */
export type StretchFactory = (ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>;

/** The warning code the launcher reports through `LauncherOptions.warn`. */
export type LauncherWarningCode = "warp.stretch-unavailable";

/** Send a change when its time is this many seconds ahead: a little more than the node's 120 ms latency, so its audio is in time. */
export const stretchAhead = 0.15;
/** A change this long in the past has taken effect in the worklet. */
const EFFECTIVE = 0.01;
/** How far apart a tempo ramp is sampled, in seconds; between two samples the clip plays at the average speed of the ramp. */
const RAMP_SEGMENT = 0.25;
/** Spacing of the probes that look for a tempo step. */
const PROBE = 0.05;
const NEAR = 1e-6;
/** Seconds a node may sit unused before it is released. */
const idleSeconds = 20;

const differs = (a: number, b: number): boolean => Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(b));

/** What a voice needs from the transport. */
export type StretchEnv = {
  context: BaseAudioContext;
  now(): number;
  beatAt(time: number): number;
  beatTime(beat: number): number;
  /** The transport tempo at an audio time. */
  bpmAt(time: number): number;
};

/** The playback an instance of a clip has, read afresh at every change point (the launcher edits these fields for a pause, a loop swap and the like). */
export type StretchInst = {
  startTime: number;
  anchorBeat: number;
  mat0: number;
  loop: { start: number; end: number } | null;
  cfg: { bpm: number };
};

type Slot = {
  node: StretchNode | null;
  /** The buffer the node holds or is being given. */
  buffer: AudioBuffer | null;
  ready: boolean;
  failed: boolean;
  loading: Promise<void>;
  /** Voices on this node in start order. */
  voices: StretchVoice[];
  /** The time of the last change sent to the node, whichever voice sent it. */
  lastSent: number;
  lastUsed: number;
};

/** `channels` at the sample rate `to`, by the browser's own resampler. */
async function resampled(buffer: AudioBuffer, to: number): Promise<Float32Array[]> {
  const copy = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice());
  if (buffer.sampleRate === to) return copy;
  const length = Math.max(1, Math.round((buffer.length * to) / buffer.sampleRate));
  const offline = new OfflineAudioContext(buffer.numberOfChannels, length, to);
  const player = new AudioBufferSourceNode(offline, { buffer });
  player.connect(offline.destination);
  player.start();
  const rendered = await offline.startRendering();
  return copy.map((_, i) => rendered.getChannelData(i));
}

/** The stretch nodes of one launcher: loads the optional `signalsmith-stretch` peer once and keeps one node per clip, loaded with the clip's buffer when the clip is first launched. */
export class StretchEngine {
  private factory: StretchFactory | undefined;
  private state: "unknown" | "loading" | "ready" | "missing" = "unknown";
  private loading: Promise<void> | undefined;
  private readonly slots = new Map<object, Slot>();
  private warned = false;
  private disposed = false;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly option: StretchFactory | false | undefined,
    private readonly warn: (message: string, code: LauncherWarningCode) => void,
    /** Whether `owner` still has a start (a paused one too) that needs its node, so the node is kept however long it has been idle. */
    private readonly inUse: (owner: object) => boolean = () => false,
  ) {}

  private resolve(): Promise<void> {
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

  /** Whether the engine knows yet if it can stretch. */
  get resolved(): boolean {
    return this.state === "ready" || this.state === "missing";
  }

  /** Whether stretch is out of reach (no peer, or `stretch: false`): a stretch clip then plays by repitch. */
  get missing(): boolean {
    return this.state === "missing";
  }

  /** Says once that stretch clips play by repitch. */
  warnMissing(): void {
    if (this.warned) return;
    this.warned = true;
    this.warn(
      'Clip Launcher plays warp "stretch" clips by repitch (their pitch moves with the tempo) because the optional package "signalsmith-stretch" is not installed: install it (pnpm add signalsmith-stretch) to keep the pitch.',
      "warp.stretch-unavailable",
    );
  }

  /** Whether `owner`'s audio is in its node, or no node can be had (the clip then plays by repitch). Starts loading the first time it is asked. */
  settled(owner: object, buffer: AudioBuffer): boolean {
    if (this.disposed) return true;
    if (!this.resolved) {
      void this.prepare(owner, buffer);
      return false;
    }
    if (this.missing) return true;
    const slot = this.slots.get(owner);
    if (!slot || slot.buffer !== buffer) {
      void this.prepare(owner, buffer);
      return false;
    }
    return slot.ready || slot.failed;
  }

  /** Whether a stretch node holds the audio of `owner` and is ready for a voice. */
  usable(owner: object, buffer: AudioBuffer): boolean {
    const slot = this.slots.get(owner);
    return !this.disposed && this.state === "ready" && !!slot && slot.buffer === buffer && slot.ready;
  }

  /** Loads the factory and puts `buffer` into the node of `owner`. Never rejects. */
  prepare(owner: object, buffer: AudioBuffer): Promise<void> {
    return this.prepared(owner, buffer).catch(() => undefined);
  }

  private async prepared(owner: object, buffer: AudioBuffer): Promise<void> {
    await this.resolve();
    if (this.disposed) return;
    if (this.state === "missing") return void this.warnMissing();
    let slot = this.slots.get(owner);
    if (slot && slot.buffer === buffer) return slot.loading;
    if (!slot) {
      slot = {
        node: null,
        buffer: null,
        ready: false,
        failed: false,
        loading: Promise.resolve(),
        voices: [],
        lastSent: -Infinity,
        lastUsed: this.context.currentTime,
      };
      this.slots.set(owner, slot);
    }
    const target = slot;
    target.buffer = buffer;
    target.ready = false;
    target.failed = false;
    target.loading = target.loading
      .catch(() => undefined)
      .then(async () => {
        try {
          target.node ??= await this.factory!(this.context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
          const channels = await resampled(buffer, this.context.sampleRate);
          if (target.buffer !== buffer || this.disposed) return;
          await target.node.dropBuffers();
          await target.node.addBuffers(channels);
          target.ready = true;
          for (const voice of target.voices) voice.fit();
        } catch (error) {
          target.failed = true;
          this.warn(
            `Clip Launcher could not load a clip into its stretch node and plays it by repitch: ${error instanceof Error ? error.message : String(error)}.`,
            "warp.stretch-unavailable",
          );
        }
      });
    return target.loading;
  }

  /** A voice for one playback of `owner`; the node must be `usable`. */
  voice(owner: object, inst: StretchInst, env: StretchEnv, destination: AudioNode, semitones: number): StretchVoice {
    const slot = this.slots.get(owner)!;
    const voice = new StretchVoice(this, slot, inst, env, destination, semitones);
    slot.voices.push(voice);
    slot.lastUsed = env.now();
    return voice;
  }

  /** Sends every voice its due change and releases nodes that have been idle for a long time. */
  pump(now: number): void {
    for (const [owner, slot] of this.slots) {
      slot.voices = slot.voices.filter((voice) => !voice.finished);
      // Oldest first: a voice that is replaced still sends its changes before the start of the one that replaces it.
      for (let i = 0; i < slot.voices.length; i++) {
        const voice = slot.voices[i]!;
        const outcome = voice.pump(now, slot.voices[i + 1]?.startTime ?? Infinity);
        if (outcome !== "none") break;
      }
      slot.voices = slot.voices.filter((voice) => !voice.finished);
      if (slot.voices.length) slot.lastUsed = now;
      else if (now - slot.lastUsed > idleSeconds && !this.inUse(owner)) this.release(owner);
    }
  }

  /** Lets go of the node of `owner` (the clip is gone). */
  release(owner: object): void {
    const slot = this.slots.get(owner);
    if (!slot) return;
    this.slots.delete(owner);
    for (const voice of [...slot.voices]) voice.disconnect();
    slot.buffer = null;
    void slot.loading.then(() => {
      void slot.node?.dropBuffers().catch(() => undefined);
      slot.node?.disconnect();
    });
  }

  /** The node of `owner` holds a new buffer: voices carry on from where they are once it is in. */
  reload(owner: object, buffer: AudioBuffer): Promise<void> {
    return this.slots.has(owner) ? this.prepare(owner, buffer) : Promise.resolve();
  }

  dispose(): void {
    this.disposed = true;
    for (const owner of [...this.slots.keys()]) this.release(owner);
  }

  /** @internal Sends one change to the node of a voice. */
  send(slot: Slot, change: StretchChange): void {
    slot.lastSent = change.output;
    void slot.node?.schedule(change).catch(() => undefined);
  }
}

/** The playing of one clip start: connects its node's output to the clip through a gate that opens at its start and closes at its end. */
export class StretchVoice {
  readonly startTime: number;
  private readonly lane: GainNode;
  private endAt = Infinity;
  private sentStart = false;
  private sentEnd = false;
  private lastT = -Infinity;
  /** Where the speed of the change last sent stops being right: a tempo step or the end of a sampled ramp stretch; Infinity while the tempo is steady. */
  private segEnd = Infinity;
  /** The tempo the last change assumed, while it holds a steady one. */
  private segBpm: number | null = null;
  private pokes: number[] = [];
  private done = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly engine: StretchEngine,
    private readonly slot: Slot,
    private readonly inst: StretchInst,
    private readonly env: StretchEnv,
    destination: AudioNode,
    private semitones: number,
  ) {
    this.startTime = inst.startTime;
    this.lane = new GainNode(env.context);
    this.fit();
    this.lane.connect(destination);
    slot.node!.connect(this.lane);
    this.gate();
  }

  get finished(): boolean {
    return this.done;
  }

  /** The node answers in stereo. A mono clip leaves it as mono, so a panner after it treats it as it would the plain clip. */
  fit(): void {
    const mono = this.slot.buffer?.numberOfChannels === 1;
    this.lane.channelCount = mono ? 1 : 2;
    this.lane.channelCountMode = mono ? "explicit" : "max";
  }

  /** Opens the gate at the start and closes it at the end; a gate is exact to the sample where the node's own tail is not. */
  private gate(): void {
    const g = this.lane.gain;
    g.cancelScheduledValues(0);
    g.setValueAtTime(0, 0);
    g.setValueAtTime(1, this.startTime);
    if (Number.isFinite(this.endAt)) g.setValueAtTime(0, Math.max(this.endAt, this.startTime));
  }

  /** The same contract as `AudioScheduledSourceNode.stop`: silent from `when` (a far time withdraws the stop; no time means now). */
  stop(when?: number): void {
    if (this.done) return;
    const now = this.env.now();
    const at = when === undefined ? now : when;
    this.endAt = at > 1e8 ? Infinity : at;
    this.sentEnd = false;
    this.gate();
    if (when === undefined) this.release(now);
  }

  /** Lets go at once: silent now, the node told to stop, the gate removed. */
  disconnect(): void {
    if (this.done) return;
    this.release(this.env.now());
  }

  private release(now: number): void {
    this.done = true;
    if (this.sentStart && !this.sentEnd) this.engine.send(this.slot, { output: now, active: false });
    try {
      this.slot.node?.disconnect(this.lane);
    } catch {
      /* already disconnected */
    }
    this.lane.disconnect();
    this.slot.voices = this.slot.voices.filter((voice) => voice !== this);
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }

  addEventListener(_type: "ended", listener: () => void, options?: { once?: boolean }): void {
    if (this.done) return void listener();
    this.listeners.add(options?.once ? () => listener() : listener);
  }

  /** The pitch shift in semitones changed: the next change carries it, soon. */
  setSemitones(semitones: number): void {
    if (semitones === this.semitones) return;
    this.semitones = semitones;
    this.poke(this.env.now() + stretchAhead);
  }

  /** Asks for a change at `time` whatever the tempo and loop say there (the launcher moved the loop or the anchor of the clip). */
  poke(time: number): void {
    this.pokes.push(time);
  }

  /** The material position, in beats, that plays at `time`, counted from the clip's anchor and not yet wrapped by its loop. */
  private raw(time: number): number {
    return this.inst.mat0 + (this.env.beatAt(time) - this.inst.anchorBeat);
  }

  private wrapped(mat: number): number {
    const loop = this.inst.loop;
    return loop && mat >= loop.end ? loop.start + ((mat - loop.start) % (loop.end - loop.start)) : mat;
  }

  /** The next time after `after` at which the loop wraps, or Infinity. */
  private wrapAfter(after: number): number {
    const loop = this.inst.loop;
    if (!loop) return Infinity;
    const length = loop.end - loop.start;
    const first = this.inst.anchorBeat + (loop.end - this.inst.mat0);
    const k = (this.env.beatAt(after) - first) / length;
    const n = k < -1e-9 ? 0 : Math.floor(k + 1e-9) + 1;
    return this.env.beatTime(first + n * length);
  }

  /** The first time in `(from, to]` at which the tempo is not `ref`, found by probing and then bisecting, or Infinity. */
  private deviation(ref: number, from: number, to: number): { time: number; step: boolean } | null {
    const bpm = (t: number) => this.env.bpmAt(t);
    let low = from;
    if (differs(bpm(from), ref)) return { time: from, step: true };
    for (let t = from + PROBE; ; t = Math.min(t + PROBE, to)) {
      const probe = Math.min(t, to);
      if (differs(bpm(probe), ref)) {
        let high = probe;
        for (let i = 0; i < 40 && high - low > 1e-7; i++) {
          const mid = (low + high) / 2;
          if (differs(bpm(mid), ref)) high = mid;
          else low = mid;
        }
        return { time: high, step: Math.abs(bpm(high + 1e-4) - ref) > 1e-3 * ref };
      }
      low = probe;
      if (probe >= to) return null;
    }
  }

  /**
   * The change at `time`: the material position and speed from there to the next point where the tempo needs a new speed. A steady tempo gives the speed of the tempo itself;
   * a step ends the segment where it is; a ramp is played at its average speed over the next `RAMP_SEGMENT`, so the position at the end of the segment is the ramp's own.
   */
  private change(time: number, wrap: boolean): { change: StretchChange; end: number; bpm: number | null } {
    const src = this.inst.cfg.bpm;
    const loop = this.inst.loop;
    const mat = wrap && loop ? loop.start : this.wrapped(this.raw(time));
    const ref = this.env.bpmAt(time + NEAR);
    const dev = this.deviation(ref, time + NEAR, time + RAMP_SEGMENT);
    let end = Infinity;
    let rate = ref / src;
    let steady: number | null = ref;
    if (dev) {
      end = dev.step ? dev.time : time + RAMP_SEGMENT;
      if (!dev.step) {
        steady = null;
        rate = ((this.raw(end) - this.raw(time)) * 60) / (src * (end - time));
      }
    }
    // The node wraps by itself too: without the loop, a wrap change that reaches it late would let it play on past the loop's end.
    const [loopStart, loopEnd] = [loop?.start ?? 0, loop?.end ?? 0].map((beats) => (beats * 60) / src);
    return { change: { output: time, active: true, input: (mat * 60) / src, rate, semitones: this.semitones, loopStart, loopEnd }, end, bpm: steady };
  }

  /**
   * Sends the next change that is due, if any. `cap` is the start of the voice that replaces this one: this voice sends nothing at or after it (the replacement starts the node there).
   * "sent" a change went out; "waiting" one is coming but not yet due or the node is busy; "none" nothing is left for this voice before `cap`.
   */
  pump(now: number, cap: number): "sent" | "waiting" | "none" {
    if (this.done) return "none";
    if (this.slot.failed) return "none";
    // The end has been sent and its time has passed: the node is silent, let go of it.
    if (this.sentEnd && now > this.endAt + 0.05) {
      this.release(now);
      return "none";
    }
    const horizon = now + stretchAhead;
    if (!this.sentStart) {
      if (this.startTime >= cap || this.endAt <= this.startTime) return "none";
      if (!this.slot.ready) return "waiting";
      if (this.startTime > horizon || this.slot.lastSent > now - EFFECTIVE) return "waiting";
      this.sendChange(this.startTime, false);
      this.sentStart = true;
      return "sent";
    }
    const last = this.lastT;
    let candidate = Infinity;
    let kind: "end" | "wrap" | "tempo" | "poke" = "end";
    const consider = (time: number, as: typeof kind) => {
      if (time > last + NEAR && time < candidate) {
        candidate = time;
        kind = as;
      }
    };
    if (!this.sentEnd) consider(this.endAt, "end");
    consider(this.wrapAfter(last), "wrap");
    this.pokes = this.pokes.filter((time) => time > last + NEAR);
    for (const time of this.pokes) consider(time, "poke");
    if (this.segEnd < Infinity) consider(this.segEnd, "tempo");
    else if (this.segBpm !== null) {
      const found = this.deviation(this.segBpm, Math.max(last + NEAR, now - 0.05), Math.min(horizon + PROBE, Math.max(last + NEAR, now - 0.05) + 1));
      if (found) consider(found.time, "tempo");
    }
    if (candidate >= cap) return "none";
    if (candidate === Infinity) return "waiting";
    if (candidate > horizon || this.slot.lastSent > now - EFFECTIVE) return "waiting";
    if (kind === "end") {
      this.engine.send(this.slot, { output: candidate, active: false });
      this.sentEnd = true;
      this.lastT = candidate;
      return "sent";
    }
    this.pokes = this.pokes.filter((time) => time > candidate + NEAR);
    this.sendChange(candidate, kind === "wrap");
    return "sent";
  }

  private sendChange(time: number, wrap: boolean): void {
    const { change, end, bpm } = this.change(time, wrap);
    this.engine.send(this.slot, change);
    this.lastT = time;
    this.segEnd = end;
    this.segBpm = bpm;
  }
}
