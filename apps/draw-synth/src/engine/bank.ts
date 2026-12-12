import { AudioProcessor, defineGraph, registerWorklet } from "@audiorective/core";
import { Channel, Distortion, FeedbackDelay } from "@audiorective/effects";
import { BANK_NAME, BANK_SOURCE, METER_NAME, METER_SOURCE } from "./worklets";

export async function loadVoiceWorklets(ctx: BaseAudioContext): Promise<void> {
  await Promise.all([registerWorklet(ctx, BANK_NAME, BANK_SOURCE), registerWorklet(ctx, METER_NAME, METER_SOURCE)]);
}

export interface BankStats {
  frame: number;
  sounding: number;
  created: number;
  freed: number;
  late: number;
  recv: number;
  dropped: number;
  applied: number;
  stolen: number;
  pending: number;
  stored: number;
}
export interface MeterResult {
  frame: number;
  around: number;
  before: number;
  after: number;
  base: number;
  ratio: number; // -1: no usable untouched baseline (silence)
}
/** One waveform replacement as the bank measured it (see worklets.ts): `excess` is the jump the switch itself added (beyond what the old or the new wave does alone), `ratio` that excess over what a 96-frame crossfade can add. */
export interface ClickResult {
  id: number;
  frame: number;
  n: number; // frames measured
  partial: boolean; // cut short by the next replacement
  excess: number; // absolute, full scale = 1
  change: number; // max |new - old| over the window (how different the two sounds were)
  ratio: number;
  xf: number; // crossfade length used
}
/** a click: a surplus above -60 dBFS that a 96-frame crossfade could not have made (more than twice its allowance) */
export const CLICK_MIN_EXCESS = 1e-3;
export const CLICK_MIN_RATIO = 2;
export const isClick = (r: ClickResult) => r.excess > CLICK_MIN_EXCESS && r.ratio > CLICK_MIN_RATIO;

export interface Dump {
  firstFrame: number;
  a: Float32Array;
  m: Uint8Array;
}

/**
 * The wavetable voice bank (a custom AudioWorklet, see worklets.ts) plus the jump meter that watches its output.
 * `output` = the voices (mono), `drumsOut` = kick and hat (mono). The marker channel never leaves this class.
 */
export class VoiceBank extends AudioProcessor<{}, {}> {
  readonly voicesOut: GainNode;
  readonly drumsOut: GainNode;
  private readonly bank: AudioWorkletNode;
  private readonly meter: AudioWorkletNode;
  onStats: (s: BankStats) => void = () => {};
  onApplied: (id: number, frame: number) => void = () => {};
  onEnded: (id: number, cancelled: boolean) => void = () => {};
  onResult: (r: MeterResult) => void = () => {}; // the old jump meter (legacy, see exam.ts); the status line uses onClick
  onClick: (r: ClickResult) => void = () => {};
  private dumps = new Map<number, (d: Dump) => void>();
  private pings = new Map<number, () => void>();
  private dumpSeq = 0;

  constructor(ctx: BaseAudioContext) {
    let bank!: AudioWorkletNode;
    let meter!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      bank = worklet(BANK_NAME, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1] });
      meter = worklet(METER_NAME, { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
      return { latency: 0 };
    });
    this.bank = bank;
    this.meter = meter;
    this.voicesOut = new GainNode(ctx);
    this.drumsOut = new GainNode(ctx);
    bank.connect(this.voicesOut, 0);
    bank.connect(this.drumsOut, 1);
    bank.connect(meter, 0, 0);
    bank.connect(meter, 2, 1);
    meter.connect(this.voicesOut); // silent; keeps the meter pulled
    bank.port.onmessage = (e) => {
      const d = e.data;
      if (d.t === "st") this.onStats(d);
      else if (d.t === "cl") this.onClick(d);
      else if (d.t === "a") this.onApplied(d.id, d.frame);
      else if (d.t === "e") this.onEnded(d.id, !!d.cancelled);
      else if (d.t === "pong") (this.pings.get(d.id)?.(), this.pings.delete(d.id));
    };
    meter.port.onmessage = (e) => {
      const d = e.data;
      if (d.t === "r") this.onResult(d);
      else if (d.t === "dump") (this.dumps.get(d.id)?.(d), this.dumps.delete(d.id));
    };
  }

  get output() {
    return this.voicesOut;
  }

  post(msg: Record<string, unknown>, transfer: Transferable[] = []) {
    this.bank.port.postMessage(msg, transfer);
  }
  /** Replace the wave: 6 tables (see tablesFromSpectrum), taking effect on frame `at` (0 = the next block). */
  replace(id: number, tab: Float32Array, at = 0, gain = 1) {
    this.post({ t: "w", id, at, tab, gain }, [tab.buffer]);
  }
  /** Crossfade length in frames (default 96). 1 = a hard switch: only for the click metric's positive control. */
  setCrossfade(frames: number) {
    this.post({ t: "x", v: frames });
  }
  note(id: number, at: number, pc: number, f: number, vel: number, dec: number, step: number) {
    this.post({ t: "n", id, at, pc, f, vel, dec, step });
  }
  drum(kind: "k" | "h", id: number, at: number) {
    this.post({ t: kind, id, at });
  }
  cancel(id: number) {
    this.post({ t: "c", id });
  }
  /** FM: modulation index in radians and the modulator's ratio to the note; both glide (~10 / ~14 ms) unless `snap`. */
  fm(idx: number, ratio: number, at = 0, snap = false) {
    this.post({ t: "f", id: 0, at, idx, ratio, snap });
  }
  setMorph(v: number) {
    this.post({ t: "m", v });
  }
  stopVoices(at = 0) {
    this.post({ t: "s", at });
  }
  dump(): Promise<Dump> {
    const id = ++this.dumpSeq;
    return new Promise((res) => {
      this.dumps.set(id, res);
      this.meter.port.postMessage({ t: "dump", id });
    });
  }
  /** Resolves when the processor has handled every message posted before this call (messages are not tied to the render clock). */
  ping(): Promise<void> {
    const id = ++this.dumpSeq;
    return new Promise((res) => {
      this.pings.set(id, res);
      this.post({ t: "p", id });
    });
  }
  resetCapture() {
    this.meter.port.postMessage({ t: "reset" });
  }

  override dispose() {
    this.voicesOut.disconnect();
    this.drumsOut.disconnect();
    super.dispose();
  }
}

export interface ChainOptions {
  drive?: number;
  volume?: number; // linear gain of the master
  delayTime?: number;
  feedback?: number;
  wet?: number;
  /** the engine's defineGraph when there is one (live); offline uses the standalone one */
  defineGraph?: (fn: () => never) => unknown;
}

/** voices -> drive -> short delay -> master gain, with the drums joining at the master. */
export class Chain {
  readonly voices: VoiceBank;
  readonly drive: Distortion;
  readonly echo: FeedbackDelay;
  readonly master: Channel;
  constructor(ctx: BaseAudioContext, o: ChainOptions = {}) {
    this.voices = new VoiceBank(ctx);
    this.drive = new Distortion(ctx, { distortion: o.drive ?? 0.27 });
    this.echo = new FeedbackDelay(ctx, { delayTime: o.delayTime ?? 0.19, feedback: o.feedback ?? 0.28, tone: 5200, wet: o.wet ?? 0.22 });
    this.master = new Channel(ctx, { gain: o.volume ?? 0.44 });
    const edges = () =>
      [
        [this.voices, this.drive],
        [this.drive, this.echo],
        [this.echo, this.master],
        [this.voices.drumsOut, this.master],
        [this.master, ctx.destination],
      ] as never;
    if (o.defineGraph) o.defineGraph(edges);
    else defineGraph(edges, { context: ctx });
  }
  get ready() {
    return Promise.all([this.drive.ready, this.echo.ready]);
  }
  get processors() {
    return { voices: this.voices, drive: this.drive, echo: this.echo, master: this.master };
  }
}
