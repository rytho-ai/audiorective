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
  private _owl = false;
  private readonly _calls: [GainNode, GainNode];

  answer() {
    this._nextPhrase = this.context.currentTime + 0.22;
  }
  setCall(owl: boolean, muted: boolean) {
    const now = this.context.currentTime;
    if (owl !== this._owl) this._nextPhrase = now + 0.05;
    this._owl = owl;
    this._calls[0].gain.setTargetAtTime(owl ? 0 : 1, now, 0.04);
    this._calls[1].gain.setTargetAtTime(owl ? 1 : 0, now, 0.04);
    this._out.gain.setTargetAtTime(muted ? 0 : 0.7, now, 0.025);
  }

  constructor(ctx: AudioContext) {
    const out = new GainNode(ctx, { gain: 0.7 });
    super(ctx, () => ({ latency: 0 }));
    this._out = out;
    this._calls = [new GainNode(ctx), new GainNode(ctx, { gain: 0 })];
    for (const call of this._calls) call.connect(out);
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
      if (this._owl) {
        this._chirp(this._nextPhrase, 530, 0.32);
        this._chirp(this._nextPhrase + 0.47, 440, 0.56);
        this._nextPhrase += 2.45;
        continue;
      }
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
    osc.frequency.exponentialRampToValueAtTime(f0 * (this._owl ? 0.73 : 1.6), at + dur);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(0.9, at + (this._owl ? 0.08 : 0.012));
    env.gain.exponentialRampToValueAtTime(0.001, at + dur + 0.02);
    osc.connect(env);
    env.connect(this._calls[this._owl ? 1 : 0]);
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
  private readonly _water: { hp: BiquadFilterNode; lp: BiquadFilterNode; shimmer: GainNode; lfoDepth: GainNode };

  splash() {
    const ctx = this.context,
      now = ctx.currentTime;
    const noise = new AudioBufferSourceNode(ctx, { buffer: this._src.buffer });
    const filter = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 4400 });
    const envelope = new GainNode(ctx, { gain: 0 });
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.52);
    envelope.gain.linearRampToValueAtTime(0.68, now + 0.024);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    noise.connect(filter).connect(envelope).connect(this._out);
    noise.start(now, 0, 0.6);
  }
  setWater(surf: boolean, muted: boolean) {
    const now = this.context.currentTime;
    const { hp, lp, shimmer, lfoDepth } = this._water;
    hp.frequency.setTargetAtTime(surf ? 85 : 500, now, 0.16);
    lp.frequency.setTargetAtTime(surf ? 1800 : 6000, now, 0.16);
    this._lfo.frequency.setTargetAtTime(surf ? 0.15 : 0.37, now, 0.16);
    shimmer.gain.setTargetAtTime(surf ? 0.75 : 0.45, now, 0.16);
    lfoDepth.gain.setTargetAtTime(surf ? 0.68 : 0.12, now, 0.16);
    this._out.gain.setTargetAtTime(muted ? 0 : 1, now, 0.025);
  }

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
    this._water = { hp, lp, shimmer, lfoDepth };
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

/** Crossfade the music without restarting any of the synchronized sources.
 * Keep the splash and spatial exhibits outside the filtered path. */
export class PoolAcoustics extends AudioProcessor<{ submerged: Param<boolean> }> {
  private readonly inlet: GainNode;
  private readonly outlet: GainNode;

  constructor(ctx: AudioContext) {
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    const dry = new GainNode(ctx);
    const wet = new GainNode(ctx, { gain: 0 });
    const lowpass = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 720, Q: -2 });
    const reflection = new DelayNode(ctx, { delayTime: 0.084 });
    const echo = new GainNode(ctx, { gain: 0.21 });
    super(ctx, ({ param }) => ({
      params: {
        submerged: param<boolean>({
          default: false,
          bind: {
            set: (under) => {
              const now = ctx.currentTime;
              const fade = under ? 0.06 : 0.045;
              dry.gain.setTargetAtTime(under ? 0 : 1, now, fade);
              wet.gain.setTargetAtTime(under ? 0.92 : 0, now, fade);
            },
          },
        }),
      },
    }));
    this.inlet = input;
    this.outlet = output;
    // Keep the reflection delayed relative to the direct sound.
    this.defineGraph(
      () => [
        [input, dry],
        [dry, output],
        [input, lowpass],
        [lowpass, wet],
        [lowpass, reflection],
        [reflection, echo],
        [echo, wet],
        [wet, output],
      ],
      { compensate: false },
    );
  }

  override get input() {
    return this.inlet;
  }
  get output() {
    return this.outlet;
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
