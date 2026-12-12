// The audio graph of live-tune (P1): three switchable inputs -> one input bus -> detection (LivePitch) and a monitor path.
// Everything that touches Web Audio nodes lives in a processor here; the app glue (app.ts) only talks to this object.
//
// Hooks for P2 (correction and measurement):
//   - `audio.corrector`: set it to an effect (the pitch shifter, with `input` and `output`) and the monitor path becomes
//     bus -> corrector -> out instead of bus -> out. Clear it for bypass.
//   - `audio.out`: the monitor stage; a second LivePitch connected to it (add an edge in `buildGraph`) is the output detector.
//   - `audio.bus`: the dry input point; `audio.tuner` already listens to it.
import { AudioBufferCache, AudioProcessor, BufferPlayer, cell, createEngine, type AudioEngine, type Cell } from "@audiorective/core";
import { LiveAnalyzer, LivePitch } from "@audiorective/analysis/live";
import { PitchShift } from "@audiorective/effects";
import { MicrophoneInput } from "@audiorective/recorder";
import { renderTestVoice, type TestVoice } from "./test-voice";

/** A unity gain node used as a junction: sources fan in, detection and the monitor path fan out. */
export class Junction extends AudioProcessor<{}, {}> {
  private readonly _node: GainNode;
  constructor(ctx: BaseAudioContext) {
    const node = new GainNode(ctx);
    super(ctx, () => ({ latency: 0 }));
    this._node = node;
  }
  override get input() {
    return this._node;
  }
  get output() {
    return this._node;
  }
}

/** LivePitch keeps the last reading this long after the voice drops out. 0 = honest unvoiced (the default 0.06 s carries a stale note into the next one). */
const HOLD_SEC = 0;
const TUNER_OPTS = { minHz: 70, maxHz: 1000, hold: HOLD_SEC } as const;
/**
 * The detector the correction loop reads: a 5 ms hop (the default is 10). The reading is the median of the last 5 frames, so its delay is
 * 2 hops: halving the hop takes 10 ms of lag out of the loop (vox.mp3, instant, 40 ms block: median 7.7 to 5.5 cents) for about 5 % of a core.
 */
const LOOP_TUNER_OPTS = { ...TUNER_OPTS, hop: 0.005 } as const;

export type ShifterKind = "granular" | "stretch";
export interface ShifterOptions {
  engine: ShifterKind;
  /** Granular only: grain window in seconds (latency is half of it). */
  windowSize?: number;
  /** Stretch only: block length in ms. */
  blockMs?: number;
}
/** What the app uses unless told otherwise (see the engine comparison in the friction log). */
export const DEFAULT_SHIFTER: ShifterOptions = { engine: "stretch", blockMs: 40 };

export type SourceKind = "mic" | "test" | "vox";

/** The settings the browser reports for the microphone track. */
export interface MicReport {
  echoCancellation: boolean | undefined;
  noiseSuppression: boolean | undefined;
  autoGainControl: boolean | undefined;
  sampleRate: number | undefined;
  channelCount: number | undefined;
  /** Seconds, if the platform reports the track's input latency. */
  latency: number | undefined;
  label: string;
}

export interface AudioOptions {
  voxUrl: string;
}

export class LiveTuneAudio {
  readonly engine: AudioEngine;
  readonly ctx: AudioContext;
  readonly bus: Junction;
  readonly out: Junction;
  readonly tuner: LivePitch;
  /** Detects the pitch of what comes out of the corrector (the monitor stage), not the target. */
  readonly outTuner: LivePitch;
  /** Waveform taps on the dry input and on the monitor stage, polled for the click ratio. */
  readonly scopeIn: LiveAnalyzer;
  readonly scopeOut: LiveAnalyzer;
  /** Check hooks: a processor set here is fed a dead-end copy of the dry input / the monitor stage (an AudioRecorder). */
  readonly tapDry: Cell<(AudioProcessor & { input: AudioNode }) | null>;
  readonly tapOut: Cell<(AudioProcessor & { input: AudioNode }) | null>;
  /** The live pitch shifter (null before the first `setShifter`). */
  shifter: PitchShift | null = null;
  shifterOptions: ShifterOptions | null = null;
  private bypassed = false;
  readonly testVoice: TestVoice;
  /** P2 hook: the effect that corrects the voice; null = dry. */
  readonly corrector: Cell<(AudioProcessor & { input: AudioNode }) | null>;
  /** The processor feeding the bus now, or null. */
  readonly active: Cell<AudioProcessor | null>;
  mic: MicrophoneInput | null = null;
  /** ctx time at which the vox / test player was last started (so a position can be derived). */
  voxStartedAt = 0;
  testStartedAt = 0;
  private readonly testPlayer: BufferPlayer;
  private readonly voxPlayer: BufferPlayer;
  private readonly cache: AudioBufferCache;
  private voxLoaded = false;
  private readonly opts: AudioOptions;

  private constructor(opts: AudioOptions) {
    this.opts = opts;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.testVoice = renderTestVoice(ctx.sampleRate);
    const active = cell<AudioProcessor | null>(null);
    const corrector = cell<(AudioProcessor & { input: AudioNode }) | null>(null);
    const tapDry = cell<(AudioProcessor & { input: AudioNode }) | null>(null);
    const tapOut = cell<(AudioProcessor & { input: AudioNode }) | null>(null);
    const parts = createEngine(
      (c, { defineGraph }) => {
        const bus = new Junction(c);
        const out = new Junction(c);
        const tuner = new LivePitch(c, LOOP_TUNER_OPTS);
        const outTuner = new LivePitch(c, TUNER_OPTS);
        const scopeIn = new LiveAnalyzer(c, { fftSize: 2048, smoothingTimeConstant: 0 });
        const scopeOut = new LiveAnalyzer(c, { fftSize: 2048, smoothingTimeConstant: 0 });
        const testPlayer = new BufferPlayer(c, { buffer: this.testVoice.buffer, loop: true });
        const voxPlayer = new BufferPlayer(c, { loop: true });
        defineGraph(
          () => {
            const src = active.value;
            const fx = corrector.value;
            const dryTap = tapDry.value;
            const outTap = tapOut.value;
            return [
              src && [src, bus, { label: "input" }],
              [bus, tuner, { label: "detect" }],
              fx ? [bus, fx, { label: "to corrector" }] : [bus, out, { label: "dry monitor" }],
              fx && [fx, out, { label: "from corrector" }],
              [out, c.destination, { label: "monitor" }],
              [out, outTuner, { label: "detect output" }],
              [bus, scopeIn, { label: "scope dry" }],
              [out, scopeOut, { label: "scope out" }],
              dryTap && [bus, dryTap, { label: "tap dry" }],
              outTap && [out, outTap, { label: "tap out" }],
            ];
          },
          { fade: 0.02 },
        );
        return { bus, out, tuner, outTuner, scopeIn, scopeOut, testPlayer, voxPlayer };
      },
      { context: ctx },
    );
    this.engine = parts.core;
    this.ctx = ctx;
    this.bus = parts.bus;
    this.out = parts.out;
    this.tuner = parts.tuner;
    this.outTuner = parts.outTuner;
    this.scopeIn = parts.scopeIn;
    this.scopeOut = parts.scopeOut;
    this.tapDry = tapDry;
    this.tapOut = tapOut;
    this.testPlayer = parts.testPlayer;
    this.voxPlayer = parts.voxPlayer;
    this.corrector = corrector;
    this.active = active;
    this.cache = new AudioBufferCache(ctx);
  }

  static async create(opts: AudioOptions): Promise<LiveTuneAudio> {
    const a = new LiveTuneAudio(opts);
    await Promise.all([a.tuner.ready, a.outTuner.ready]);
    return a;
  }

  /** Build a pitch shifter, wait until it can sound, and swap it in (the old one is disposed after the cable fades). */
  async setShifter(opts: ShifterOptions, mix = 1): Promise<PitchShift> {
    const next = this.engine.register(
      new PitchShift(this.ctx, {
        engine: opts.engine,
        pitch: 0,
        wet: mix,
        ...(opts.engine === "granular" ? { windowSize: opts.windowSize ?? 0.04 } : { stretch: { blockMs: opts.blockMs ?? 40 } }),
      }),
    );
    await next.ready;
    const prev = this.shifter;
    this.shifter = next;
    this.shifterOptions = opts;
    this.route();
    if (prev) setTimeout(() => prev.dispose(), 100);
    return next;
  }

  /** Bypass takes the shifter out of the monitor path: bus -> out, exactly the input. */
  setBypass(b: boolean): void {
    this.bypassed = b;
    this.route();
  }

  private route(): void {
    this.corrector.value = this.bypassed ? null : this.shifter;
  }

  /** Resume the context; call inside a user gesture the first time. */
  resume(): Promise<void> {
    return this.engine.resume();
  }

  /** Switch the bus to the test voice, restarting the phrase. */
  useTest(when = this.ctx.currentTime): void {
    this.testPlayer.stop();
    this.testStartedAt = when;
    this.testPlayer.start(this.testStartedAt);
    this.active.value = this.testPlayer;
  }

  /** The sung part of vox.mp3 in seconds [start, end]: the file opens with over a minute of silence. */
  voxSpan: { start: number; end: number } = { start: 0, end: 0 };

  /** Switch the bus to vox.mp3, restarting it at the first sung sound; the first call loads and decodes the file. */
  async useVox(): Promise<boolean> {
    if (!this.voxLoaded) {
      const buffer = await this.cache.load(this.opts.voxUrl);
      const data = buffer.getChannelData(0);
      const sr = buffer.sampleRate;
      let first = 0;
      let last = data.length - 1;
      while (first < data.length && Math.abs(data[first]!) < 0.01) first++;
      while (last > first && Math.abs(data[last]!) < 0.01) last--;
      this.voxSpan = { start: Math.max(0, first / sr - 0.5), end: Math.min(buffer.duration, last / sr + 0.5) };
      this.voxPlayer.buffer = buffer;
      this.voxPlayer.loopStart = this.voxSpan.start;
      this.voxPlayer.loopEnd = this.voxSpan.end;
      this.voxLoaded = true;
    }
    this.voxPlayer.stop();
    const when = this.ctx.currentTime + 0.05;
    // voxStartedAt is the context time at which buffer position 0 would sound, so position = currentTime - voxStartedAt
    this.voxStartedAt = when - this.voxSpan.start;
    this.voxPlayer.start(when, this.voxSpan.start);
    this.active.value = this.voxPlayer;
    return true;
  }

  get voxBuffer(): AudioBuffer | null {
    return this.voxPlayer.buffer;
  }

  /** Open the microphone with the three voice-processing options off. Rejects with getUserMedia's DOMException. */
  async openMic(): Promise<MicrophoneInput> {
    const mic = await MicrophoneInput.open(this.ctx, {
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    this.engine.register(mic);
    return mic;
  }

  /** Make an opened microphone the input. */
  useMic(mic: MicrophoneInput): void {
    this.mic = mic;
    this.active.value = mic;
  }

  /** Read back what the browser actually applied to the microphone track. */
  micReport(mic: MicrophoneInput = this.mic!): MicReport {
    const track = mic.stream.getAudioTracks()[0]!;
    const s = track.getSettings() as MediaTrackSettings & { latency?: number };
    return {
      echoCancellation: s.echoCancellation,
      noiseSuppression: s.noiseSuppression,
      autoGainControl: s.autoGainControl,
      sampleRate: s.sampleRate,
      channelCount: s.channelCount,
      latency: s.latency,
      label: track.label,
    };
  }

  /** Stop and release the input that is no longer used. */
  stopInput(): void {
    this.testPlayer.stop();
    this.voxPlayer.stop();
    this.active.value = null;
  }

  /** Dispose the microphone after its cable has faded out. */
  releaseMic(mic: MicrophoneInput): void {
    if (this.mic === mic) this.mic = null;
    setTimeout(() => mic.dispose(), 80);
  }

  dispose(): void {
    this.engine.dispose();
  }
}
