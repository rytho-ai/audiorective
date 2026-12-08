import { Compressor, Distortion, Effect, Filter, PingPongDelay, Reverb, type EffectOptions } from "@audiorective/effects";

/** One knob of an effect: `v` 0..1 from the shell maps to a value `x`, shown as text. */
export interface Ctl {
  label: string;
  def: number;
  map: (v: number) => number;
  fmt: (x: number) => string;
}

/** What every effect of the device offers on top of the library's `Effect` (wet, bypass): three knobs and optional tempo and engage hooks. */
export interface FxCtl {
  readonly fxName: string;
  readonly ctls: [Ctl, Ctl, Ctl];
  set(i: 0 | 1 | 2, x: number): void;
  setTempo?(bpm: number): void;
  /** called when the effect is switched on or off (a stutter freezes its loop here) */
  engage?(on: boolean): void;
}
export type FxUnit = Effect<any> & FxCtl;

const lin = (a: number, b: number) => (v: number) => a + (b - a) * v;
const exp = (a: number, b: number) => (v: number) => a * (b / a) ** v;
const pick =
  <T>(xs: readonly T[]) =>
  (v: number) =>
    Math.min(xs.length - 1, Math.floor(v * xs.length)) as number;
const hz = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)}K` : `${Math.round(x)}`);
const pc = (x: number) => `${Math.round(x * 100)}`;
const smooth = (p: AudioParam, v: number, ctx: BaseAudioContext, tc = 0.01) => p.setTargetAtTime(v, ctx.currentTime, tc);

/** 1. FILTER+DRIVE: a 24 dB low-pass into a waveshaper. */
export class FilterDrive extends Effect<{}> implements FxCtl {
  static override readonly type: string = "FilterDrive";
  readonly fxName = "FILTER";
  readonly ctls: FxCtl["ctls"] = [
    { label: "CUTOFF", def: 0.8, map: exp(60, 18000), fmt: hz },
    { label: "RESO", def: 0.3, map: lin(-3, 16), fmt: (x) => `${Math.round(x)}` },
    { label: "DRIVE", def: 0, map: (v) => v, fmt: pc },
  ];
  private readonly filter: Filter;
  private readonly drive: Distortion;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const filter = new Filter(ctx, { type: "lowpass", frequency: 4000, rolloff: -24, Q: 4 });
    const drive = new Distortion(ctx, { distortion: 0 });
    filter.connect(drive);
    super(ctx, { input: filter, output: drive }, () => ({ params: {}, cells: {}, latency: 0 }), opts);
    this.filter = filter;
    this.drive = drive;
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) this.filter.params.frequency.value = x;
    else if (i === 1) this.filter.params.Q.value = x;
    else this.drive.params.distortion.value = x;
  }
  override dispose() {
    this.filter.dispose();
    this.drive.dispose();
    super.dispose();
  }
}

/** 2. RESONATOR: three high-Q band-passes tuned to a note, an interval and the octave (a delay-line comb cannot tune above ~340 Hz in a Web Audio loop). */
export class Resonator extends Effect<{}> implements FxCtl {
  static override readonly type: string = "Resonator";
  readonly fxName = "RESON";
  readonly ctls: FxCtl["ctls"] = [
    {
      label: "NOTE",
      def: 0.35,
      map: (v) => 33 + Math.round(v * 36),
      fmt: (x) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][x % 12]! + Math.floor(x / 12 - 1),
    },
    { label: "DECAY", def: 0.6, map: exp(8, 200), fmt: (x) => `${Math.round(x)}` },
    { label: "CHORD", def: 0.5, map: (v) => Math.round(v * 12), fmt: (x) => `+${x}` },
  ];
  private readonly bands: Filter[];
  private note = 33 + Math.round(0.35 * 36);
  private interval = 6;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const input = new GainNode(ctx);
    const output = new GainNode(ctx, { gain: 3 });
    const bands = [0, 1, 2].map(() => new Filter(ctx, { type: "bandpass", frequency: 220, Q: 40 }));
    for (const b of bands) {
      input.connect(b.input);
      b.output.connect(output);
    }
    super(ctx, { input, output }, () => ({ params: {}, cells: {}, latency: 0 }), opts);
    this.bands = bands;
    this.tune();
  }
  private tune() {
    const f = 440 * 2 ** ((this.note - 69) / 12);
    const ratios = [1, 2 ** (this.interval / 12), 2];
    this.bands.forEach((b, k) => (b.params.frequency.value = Math.min(f * ratios[k]!, 18000)));
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) this.note = x;
    else if (i === 2) this.interval = x;
    else for (const b of this.bands) b.params.Q.value = x;
    if (i !== 1) this.tune();
  }
  override dispose() {
    for (const b of this.bands) b.dispose();
    super.dispose();
  }
}

const DIVS = [
  { name: "1/16", beats: 0.25 },
  { name: "1/8", beats: 0.5 },
  { name: "D1/8", beats: 0.75 },
  { name: "1/4", beats: 1 },
  { name: "D1/4", beats: 1.5 },
  { name: "1/2", beats: 2 },
] as const;

/** 3. TEMPO DELAY: a ping-pong delay whose time is a note value at the project tempo. */
export class TempoDelay extends PingPongDelay implements FxCtl {
  static override readonly type: string = "TempoDelay";
  readonly fxName = "DELAY";
  readonly ctls: FxCtl["ctls"] = [
    { label: "TIME", def: 0.5, map: pick(DIVS), fmt: (x) => DIVS[x]!.name },
    { label: "FDBK", def: 0.5, map: lin(0, 0.9), fmt: (x) => pc(x) },
    { label: "LEVEL", def: 0.7, map: (v) => v, fmt: pc },
  ];
  private beats: number = DIVS[3].beats;
  private bpm = 120;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    super(ctx, { delayTime: 0.5, feedback: 0.45, maxDelay: 3, ...opts });
  }
  private time() {
    this.params.delayTime.value = Math.min(3, (this.beats * 60) / this.bpm);
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) {
      this.beats = DIVS[x]!.beats;
      this.time();
    } else if (i === 1) this.params.feedback.value = x;
    else this.params.wet.value = x;
  }
  setTempo(bpm: number) {
    this.bpm = bpm;
    this.time();
  }
}

/** 4. ISOLATOR: the docs' three-band kill (Linkwitz-Riley crossovers with a gain per band). */
export class Isolator extends Effect<{}> implements FxCtl {
  static override readonly type: string = "Isolator";
  readonly fxName = "ISOLAT";
  readonly ctls: FxCtl["ctls"] = ["LOW", "MID", "HIGH"].map((label) => ({
    label,
    def: 0.8,
    map: (v: number) => (v < 0.04 ? 0 : v * 1.25),
    fmt: (x: number) => (x === 0 ? "KILL" : `${Math.round(x * 80)}`),
  })) as FxCtl["ctls"];
  private readonly gains: GainNode[];
  private readonly filters: Filter[];
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const BUTTER = 20 * Math.log10(Math.SQRT1_2);
    const lr4 = (type: "lowpass" | "highpass", frequency: number) => new Filter(ctx, { type, frequency, rolloff: -24, Q: BUTTER });
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    const gains = [new GainNode(ctx), new GainNode(ctx), new GainNode(ctx)];
    const belowHigh = lr4("lowpass", 2500);
    const high = lr4("highpass", 2500);
    const low = lr4("lowpass", 250);
    const mid = lr4("highpass", 250);
    const align = new Filter(ctx, { type: "allpass", frequency: 250, Q: Math.SQRT1_2 });
    input.connect(belowHigh.input);
    input.connect(high.input);
    belowHigh.output.connect(low.input);
    belowHigh.output.connect(mid.input);
    high.output.connect(align.input);
    low.output.connect(gains[0]!).connect(output);
    mid.output.connect(gains[1]!).connect(output);
    align.output.connect(gains[2]!).connect(output);
    super(ctx, { input, output }, () => ({ params: {}, cells: {}, latency: 0 }), opts);
    this.gains = gains;
    this.filters = [belowHigh, high, low, mid, align];
  }
  set(i: 0 | 1 | 2, x: number) {
    smooth(this.gains[i]!.gain, x, this.context, 0.008);
  }
  override dispose() {
    for (const f of this.filters) f.dispose();
    super.dispose();
  }
}

const STUT = [
  { name: "1/4", beats: 1 },
  { name: "1/8", beats: 0.5 },
  { name: "1/16", beats: 0.25 },
  { name: "1/32", beats: 0.125 },
] as const;

/** 5. STUTTER/LOOP: while engaged, the last note-length of sound loops in a delay line (input closed, feedback open); tempo synced. */
export class Stutter extends Effect<{}> implements FxCtl {
  static override readonly type: string = "Stutter";
  readonly fxName = "STUTTR";
  readonly ctls: FxCtl["ctls"] = [
    { label: "SIZE", def: 0.4, map: pick(STUT), fmt: (x) => STUT[x]!.name },
    { label: "DECAY", def: 1, map: lin(0.55, 1), fmt: (x) => (x >= 0.999 ? "HOLD" : pc(x)) },
    { label: "TONE", def: 1, map: exp(800, 16000), fmt: hz },
  ];
  private readonly gate: GainNode;
  private readonly fb: GainNode;
  private readonly delay: DelayNode;
  private readonly tone: BiquadFilterNode;
  private beats: number = STUT[1].beats;
  private bpm = 120;
  private decay = 1;
  private held = false;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const gate = new GainNode(ctx);
    const delay = new DelayNode(ctx, { delayTime: 0.25, maxDelayTime: 3 });
    const fb = new GainNode(ctx, { gain: 0 });
    const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 16000 });
    gate.connect(delay);
    delay.connect(tone).connect(fb).connect(delay);
    super(ctx, { input: gate, output: delay }, () => ({ params: {}, cells: {}, latency: 0 }), opts);
    this.gate = gate;
    this.delay = delay;
    this.fb = fb;
    this.tone = tone;
    this.time();
  }
  private time() {
    // a feedback cycle in Web Audio adds one render quantum (128 frames), so take it off to keep the loop exactly one note long
    smooth(this.delay.delayTime, Math.min(3, (this.beats * 60) / this.bpm) - 128 / this.context.sampleRate, this.context, 0.02);
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) {
      this.beats = STUT[x]!.beats;
      this.time();
    } else if (i === 1) {
      this.decay = x;
      if (this.held) smooth(this.fb.gain, x, this.context, 0.005);
    } else smooth(this.tone.frequency, x, this.context, 0.01);
  }
  setTempo(bpm: number) {
    this.bpm = bpm;
    this.time();
  }
  engage(on: boolean) {
    this.held = on;
    smooth(this.gate.gain, on ? 0 : 1, this.context, 0.003);
    smooth(this.fb.gain, on ? this.decay : 0, this.context, 0.003);
  }
}

/** 6. REVERB (my choice): the library reverb with decay, pre-delay and level. */
export class ReverbFx extends Reverb implements FxCtl {
  static override readonly type: string = "ReverbFx";
  readonly fxName = "REVERB";
  readonly ctls: FxCtl["ctls"] = [
    { label: "DECAY", def: 0.35, map: lin(0.4, 6), fmt: (x) => x.toFixed(1) },
    { label: "PRE", def: 0.1, map: lin(0, 0.12), fmt: (x) => `${Math.round(x * 1000)}` },
    { label: "LEVEL", def: 0.6, map: (v) => v, fmt: pc },
  ];
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    super(ctx, { decay: 1.5, preDelay: 0.01, ...opts });
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) this.params.decay.value = x;
    else if (i === 1) this.params.preDelay.value = x;
    else this.params.wet.value = x;
  }
}

/** BUS 3: glue compressor. */
export class GlueComp extends Compressor implements FxCtl {
  static override readonly type: string = "GlueComp";
  readonly fxName = "GLUE";
  readonly ctls: FxCtl["ctls"] = [
    { label: "THRESH", def: 0.6, map: lin(-40, 0), fmt: (x) => `${Math.round(x)}` },
    { label: "RATIO", def: 0.15, map: lin(1.5, 10), fmt: (x) => x.toFixed(1) },
    { label: "MAKEUP", def: 0.3, map: lin(0, 12), fmt: (x) => `${Math.round(x)}` },
  ];
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    super(ctx, { threshold: -16, ratio: 2, attack: 0.03, release: 0.2, knee: 8, ...opts });
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) this.params.threshold.value = x;
    else if (i === 1) this.params.ratio.value = x;
    else this.params.makeup.value = x;
  }
}

/** BUS 4: lo-fi / vinyl: band-limit, soft crunch, and a looped bed of hiss and crackle. */
export class LoFi extends Effect<{}> implements FxCtl {
  static override readonly type: string = "LoFi";
  readonly fxName = "LO-FI";
  readonly ctls: FxCtl["ctls"] = [
    { label: "TONE", def: 0.55, map: exp(1200, 16000), fmt: hz },
    { label: "CRUNCH", def: 0.15, map: (v) => v, fmt: pc },
    { label: "VINYL", def: 0.3, map: (v) => v * 0.05, fmt: (x) => pc(x / 0.05) },
  ];
  private readonly lp: Filter;
  private readonly hp: Filter;
  private readonly crunch: Distortion;
  private readonly noise: GainNode;
  private readonly src: AudioBufferSourceNode;
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const hp = new Filter(ctx, { type: "highpass", frequency: 90, Q: -3 });
    const lp = new Filter(ctx, { type: "lowpass", frequency: 6000, rolloff: -24, Q: -3 });
    const crunch = new Distortion(ctx, { distortion: 0.3 });
    const output = new GainNode(ctx);
    hp.connect(lp);
    lp.connect(crunch);
    crunch.output.connect(output);
    const len = Math.round(ctx.sampleRate * 3);
    const bed = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: ctx.sampleRate });
    for (let c = 0; c < 2; c++) {
      const d = bed.getChannelData(c);
      let s = 12345 + c * 777;
      const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
      for (let i = 0; i < len; i++) d[i] = r() * 0.15 + (Math.abs(r()) > 0.9997 ? r() * 6 : 0);
    }
    const src = new AudioBufferSourceNode(ctx, { buffer: bed, loop: true });
    const noise = new GainNode(ctx, { gain: 0.015 });
    src.connect(noise).connect(output);
    src.start();
    super(ctx, { input: hp, output }, () => ({ params: {}, cells: {}, latency: 0 }), opts);
    this.hp = hp;
    this.lp = lp;
    this.crunch = crunch;
    this.noise = noise;
    this.src = src;
  }
  set(i: 0 | 1 | 2, x: number) {
    if (i === 0) this.lp.params.frequency.value = x;
    else if (i === 1) this.crunch.params.distortion.value = x;
    else smooth(this.noise.gain, x, this.context);
  }
  override dispose() {
    this.src.stop();
    this.hp.dispose();
    this.lp.dispose();
    this.crunch.dispose();
    super.dispose();
  }
}

/** The six effects of BUS 1 and BUS 2, in `fx1`..`fx6` order. */
export const makeBusEffects = (ctx: BaseAudioContext): FxUnit[] => [
  new FilterDrive(ctx, { bypass: true }),
  new Resonator(ctx, { bypass: true }),
  new TempoDelay(ctx, { bypass: true, wet: 0.5 }),
  new Isolator(ctx, { bypass: true }),
  new Stutter(ctx, { bypass: true }),
  new ReverbFx(ctx, { bypass: true, wet: 0.6 }),
];
