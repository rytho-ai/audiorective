import { AudioProcessor, type Param, type SchedulableParam } from "@audiorective/core";

/**
 * Channel strip of one exhibit: volume (0..1), mute, and a "present in the scene" gate.
 * Sources feed `input`; `output` goes to the exhibit's Spatial.
 */
export class Exhibit extends AudioProcessor<{ volume: SchedulableParam; muted: Param<boolean>; present: Param<boolean>; heard: Param<boolean> }> {
  private readonly _in: GainNode;
  private readonly _out: GainNode;

  constructor(ctx: AudioContext, options: { volume: number }) {
    const input = new GainNode(ctx);
    const level = new GainNode(ctx, { gain: options.volume });
    const muteGain = new GainNode(ctx);
    const presentGain = new GainNode(ctx);
    const heardGain = new GainNode(ctx);
    super(ctx, ({ param }) => ({
      params: {
        volume: param({ default: options.volume, bind: level.gain, min: 0, max: 1 }),
        muted: param<boolean>({
          default: false,
          bind: { set: (m) => muteGain.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.02) },
        }),
        present: param<boolean>({
          default: true,
          bind: { set: (p) => presentGain.gain.setTargetAtTime(p ? 1 : 0, ctx.currentTime, 0.03) },
        }),
        /** measurement gate (the agent's "solo"): false silences this exhibit in the master so another can be measured alone */
        heard: param<boolean>({
          default: true,
          bind: { set: (h) => heardGain.gain.setTargetAtTime(h ? 1 : 0, ctx.currentTime, 0.02) },
        }),
      },
    }));
    this._in = input;
    this._out = heardGain;
    this.defineGraph(() => [
      [input, level],
      [level, muteGain],
      [muteGain, presentGain],
      [presentGain, heardGain],
    ]);
  }

  override get input(): GainNode {
    return this._in;
  }
  get output(): GainNode {
    return this._out;
  }
}

/** Synthesised bird: phrases of short rising chirps, scheduled a little ahead of the audio clock. */
export class BirdSong extends AudioProcessor<{}, {}> {
  private readonly _out: GainNode;
  private _timer: ReturnType<typeof setInterval> | null = null;
  private _nextPhrase = 0;

  constructor(ctx: AudioContext) {
    const out = new GainNode(ctx, { gain: 0.7 });
    super(ctx, () => ({ latency: 0 }));
    this._out = out;
  }

  get output(): GainNode {
    return this._out;
  }

  get running(): boolean {
    return this._timer !== null;
  }

  start(): void {
    if (this._timer) return;
    this._nextPhrase = this.context.currentTime + 0.05;
    this._timer = setInterval(() => this._schedule(), 60);
    this._schedule();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  override dispose(): void {
    this.stop();
    super.dispose();
  }

  private _schedule(): void {
    const ctx = this.context;
    while (this._nextPhrase < ctx.currentTime + 0.4) {
      const n = 3 + Math.floor(Math.random() * 3);
      const base = 2600 + Math.random() * 900;
      let t = this._nextPhrase;
      for (let i = 0; i < n; i++) {
        this._chirp(t, base * (1 + 0.08 * i), 0.07 + Math.random() * 0.03);
        t += 0.13;
      }
      this._nextPhrase = t + 0.5 + Math.random() * 0.9;
    }
  }

  private _chirp(at: number, f0: number, dur: number): void {
    const ctx = this.context;
    const osc = new OscillatorNode(ctx, { type: "sine", frequency: f0 });
    const env = new GainNode(ctx, { gain: 0 });
    osc.frequency.setValueAtTime(f0, at);
    osc.frequency.exponentialRampToValueAtTime(f0 * 1.6, at + dur);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(0.9, at + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, at + dur + 0.02);
    osc.connect(env);
    env.connect(this._out);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }
}

/** Synthesised fountain: looped white noise through a band, with a slow shimmer on the level. */
export class FountainNoise extends AudioProcessor<{}, {}> {
  private readonly _out: GainNode;
  private readonly _src: AudioBufferSourceNode;
  private readonly _lfo: OscillatorNode;
  private _started = false;

  constructor(ctx: AudioContext) {
    const len = Math.floor(ctx.sampleRate * 3);
    const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: ctx.sampleRate });
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true });
    const hp = new BiquadFilterNode(ctx, { type: "highpass", frequency: 500 });
    const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 6000 });
    const shimmer = new GainNode(ctx, { gain: 0.45 });
    const lfo = new OscillatorNode(ctx, { type: "sine", frequency: 0.37 });
    const lfoDepth = new GainNode(ctx, { gain: 0.12 });
    const out = new GainNode(ctx, { gain: 1 });
    super(ctx, () => ({ latency: 0 }));
    src.connect(hp);
    hp.connect(lp);
    lp.connect(shimmer);
    shimmer.connect(out);
    lfo.connect(lfoDepth);
    lfoDepth.connect(shimmer.gain);
    this._out = out;
    this._src = src;
    this._lfo = lfo;
  }

  get output(): GainNode {
    return this._out;
  }

  get running(): boolean {
    return this._started;
  }

  start(): void {
    if (this._started) return;
    this._started = true;
    this._src.start();
    this._lfo.start();
  }

  override dispose(): void {
    if (this._started) {
      this._src.stop();
      this._lfo.stop();
    }
    super.dispose();
  }
}

/** The master bus: every exhibit's Spatial sums here, then goes to the destination and to the capture recorder. */
export class MasterBus extends AudioProcessor<{}, {}> {
  private readonly _bus: GainNode;
  constructor(ctx: AudioContext) {
    const bus = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
    super(ctx, () => ({ latency: 0 }));
    this._bus = bus;
  }
  override get input(): GainNode {
    return this._bus;
  }
  get output(): GainNode {
    return this._bus;
  }
}
