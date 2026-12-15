import { AudioProcessor } from "./AudioProcessor";
import { batch, cell, ReadonlyCell, type Cell } from "./Cell";
import { Jack } from "./jack";
import type { Module } from "./module";
import { registerWorklet } from "./registerWorklet";

/** What a meter reads at one moment on one channel (one voice of a `voices` jack). All values are sample magnitudes, 0 for silence. */
export interface ChannelLevel {
  /** The highest sample magnitude in the last interval. A full-scale signal reads 1; take `20 * Math.log10(x)` for dB. */
  peak: number;
  /** The root-mean-square of the last interval, as a sample magnitude. */
  rms: number;
  /** A decaying peak: jumps to `peak` and then falls by 20 dB per `decay` seconds; what a level bar or an LED glow draws. */
  hold: number;
}

/** Options of `createMeter` and `AudioEngine.meter`. */
export interface MeterOptions {
  /** How many channels to report, counted from the first: for a `voices` jack, how many voices. Default: all the channels of the signal, and for a `voices` jack the module's `activeVoices`, followed live; a number pins the count. Web Audio copies every channel of a tap into the worklet, so a tap that reports one voice sits on a narrower node and costs about a mono tap. */
  voices?: number;
  /** Reports per second, 1 to 120 (default 30). The worklet posts only the taps whose numbers changed: a steady signal posts nothing, and a silent one posts once more when its `hold` has run out and then nothing at all, so a rack of quiet jacks costs no main-thread work. */
  rate?: number;
  /** Seconds a decaying peak (`hold`) takes to fall by 20 dB (default 0.3). */
  decay?: number;
}

/** What a meter can listen to: an output or input `Jack`, a module or processor (its `output`), or any `AudioNode`. */
export type MeterTarget = Jack | AudioProcessor | AudioNode;

/** The name the meter bank processor registers itself under. */
export const METER_WORKLET = "ar-meter-bank";
/** Inputs of one meter bank: how many taps share one worklet node. */
const SLOTS = 32;
const DEFAULT_RATE = 30;
const DEFAULT_DECAY = 0.3;

/** Source of {@link METER_WORKLET}: input `s` is the tap in slot `s`; each slot keeps peak, sum of squares and a decaying peak per channel and posts only the slots that changed. */
export const METER_SOURCE = `class ArMeterBank extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    this.slots = new Array(options.processorOptions.slots).fill(null);
    this.alive = true;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (!m) return;
      if (m.dispose) this.alive = false;
      else if (m.add !== undefined) {
        const every = Math.max(1, Math.round(sampleRate / 128 / m.rate));
        this.slots[m.add] = {
          every: every, k: 0, frames: 0, n: 0, limit: m.limit0,
          decay: Math.pow(0.1, (every * 128 / sampleRate) / m.decay),
          peak: new Float64Array(16), ss: new Float64Array(16), hold: new Float64Array(16), last: new Float32Array(48), lastN: -1,
        };
      } else if (m.remove !== undefined) this.slots[m.remove] = null;
      else if (m.limit !== undefined && this.slots[m.limit]) { this.slots[m.limit].limit = m.n; this.slots[m.limit].lastN = -1; }
    };
  }
  process(inputs) {
    const slots = this.slots;
    let out = null;
    for (let s = 0; s < slots.length; s++) {
      const st = slots[s];
      if (!st) continue;
      const inp = inputs[s];
      const nch = inp ? inp.length : 0;
      let frames = 128;
      if (nch > 0) {
        st.n = nch > st.limit ? st.limit : nch;
        for (let c = 0; c < st.n; c++) {
          const x = inp[c];
          frames = x.length;
          let pk = st.peak[c], ss = st.ss[c];
          for (let i = 0; i < frames; i++) {
            const v = x[i];
            const a = v < 0 ? -v : v;
            if (a > pk) pk = a;
            ss += v * v;
          }
          st.peak[c] = pk;
          st.ss[c] = ss;
        }
      }
      st.frames += frames;
      if (++st.k < st.every) continue;
      if (st.n === 0) { st.k = 0; st.frames = 0; continue; }
      let changed = st.n !== st.lastN;
      const row = [s, st.n];
      for (let c = 0; c < st.n; c++) {
        const p = st.peak[c];
        const r = Math.sqrt(st.ss[c] / st.frames);
        let h = st.hold[c] * st.decay;
        if (p > h) h = p;
        if (h < 1e-6) h = 0;
        st.hold[c] = h;
        st.peak[c] = 0;
        st.ss[c] = 0;
        if (Math.fround(p) !== st.last[c * 3] || Math.fround(r) !== st.last[c * 3 + 1] || Math.fround(h) !== st.last[c * 3 + 2]) changed = true;
        st.last[c * 3] = p;
        st.last[c * 3 + 1] = r;
        st.last[c * 3 + 2] = h;
        row.push(p, r, h);
      }
      st.lastN = st.n;
      st.k = 0;
      st.frames = 0;
      if (changed) (out || (out = [])).push(row);
    }
    if (out) this.port.postMessage(out);
    return this.alive;
  }
}
registerProcessor(${JSON.stringify(METER_WORKLET)}, ArMeterBank);
`;

const ZERO: ChannelLevel = Object.freeze({ peak: 0, rms: 0, hold: 0 });

interface Bank {
  /** The channel width of every input of the node (inputs are truncated to it), or 0 for a node that takes the channels its signal has. */
  width: number;
  node: AudioWorkletNode;
  free: number[];
  taps: Map<number, (levels: ChannelLevel[]) => void>;
}

const loaded = new WeakSet<BaseAudioContext>();
const banks = new WeakMap<BaseAudioContext, Map<number, Bank[]>>();

/** Loads the meter worklet into `context`. After it resolves `createMeter` starts at once; before it, a meter starts when the load ends. `Catalog.load` calls it. */
export async function loadMeters(context: BaseAudioContext): Promise<void> {
  if (loaded.has(context)) return;
  await registerWorklet(context, METER_WORKLET, METER_SOURCE);
  loaded.add(context);
}

/**
 * A free slot of a bank with inputs `width` channels wide: Web Audio copies every channel of an input into the worklet, so a tap that reports one voice should not
 * pay for sixteen. Widths are 1, 2, 4, 8 and 16; 0 is a bank that takes the channels its signal has.
 */
function bankFor(context: BaseAudioContext, width: number): { bank: Bank; slot: number } {
  let byWidth = banks.get(context);
  if (!byWidth) banks.set(context, (byWidth = new Map()));
  let list = byWidth.get(width);
  if (!list) byWidth.set(width, (list = []));
  let bank = list.find((b) => b.free.length > 0);
  if (!bank) {
    const node = new AudioWorkletNode(context, METER_WORKLET, {
      numberOfInputs: SLOTS,
      numberOfOutputs: 0,
      ...(width === 0 ? { channelCountMode: "max" as const } : { channelCount: width, channelCountMode: "explicit" as const }),
      channelInterpretation: "discrete",
      processorOptions: { slots: SLOTS },
    });
    bank = { width, node, free: Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i), taps: new Map() };
    const own = bank;
    node.port.onmessage = (e: MessageEvent<number[][]>) => {
      batch(() => {
        for (const row of e.data) {
          const write = own.taps.get(row[0]!);
          if (!write) continue;
          const n = row[1]!;
          const levels: ChannelLevel[] = [];
          for (let c = 0; c < n; c++) levels.push({ peak: row[2 + c * 3]!, rms: row[3 + c * 3]!, hold: row[4 + c * 3]! });
          write(levels);
        }
      });
    };
    list.push(bank);
  }
  return { bank, slot: bank.free.pop()! };
}

function release(context: BaseAudioContext, bank: Bank, slot: number): void {
  bank.taps.delete(slot);
  bank.node.port.postMessage({ remove: slot });
  bank.free.push(slot);
  if (bank.free.length === SLOTS) {
    bank.node.port.postMessage({ dispose: true });
    bank.node.port.onmessage = null;
    bank.node.port.close();
    bank.node.disconnect();
    const list = banks.get(context)!.get(bank.width)!;
    list.splice(list.indexOf(bank), 1);
  }
}

/**
 * The levels of a signal, as a reactive cell of `readonly ChannelLevel[]`: one entry per channel, or per voice for a `voices` jack. Made by `createMeter` or `AudioEngine.meter`.
 * Dispose it with the thing it draws: it does not follow its module's disposal, and the engine only disposes the meters that are left when it is disposed itself.
 */
export class Meter extends ReadonlyCell<readonly ChannelLevel[]> {
  private _ready: Promise<void> | undefined;
  private readonly _tap: () => Promise<void>;
  private readonly _stop: () => void;

  /** Built by `createMeter`; not for application code. */
  constructor(levels: Cell<readonly ChannelLevel[]>, tap: () => Promise<void>, stop: () => void) {
    super(levels);
    this._tap = tap;
    this._stop = stop;
    // a meter listens only once somebody reads it: through `subscribe` or `$` too, not just `value`
    const subscribe = this.subscribe;
    const read = this.$;
    Object.defineProperty(this, "subscribe", {
      value: (...args: Parameters<typeof subscribe>) => {
        void this.ready;
        return subscribe(...args);
      },
    });
    Object.defineProperty(this, "$", {
      value: () => {
        void this.ready;
        return read();
      },
    });
  }

  /**
   * Resolves when the meter listens (at once when the context already has the meter worklet, which `Catalog.load(context)` loads with the module types; otherwise when the load ends); rejects when the context has no worklet. A meter taps its signal when it is first read
   * (`value`, `peak`, `rms`, `subscribe` or this), so one that nobody reads, such as every meter of an offline render, costs the audio thread nothing.
   */
  get ready(): Promise<void> {
    return (this._ready ??= this._tap());
  }

  /** The levels, one entry per channel (per voice for a `voices` jack); the first read starts the meter. Tracked. */
  override get value(): readonly ChannelLevel[] {
    void this.ready;
    return super.value;
  }

  /** The loudest channel's `hold`, tracked. */
  get peak(): number {
    let max = 0;
    for (const l of this.value) if (l.hold > max) max = l.hold;
    return max;
  }

  /** The loudest channel's `rms`, tracked. */
  get rms(): number {
    let max = 0;
    for (const l of this.value) if (l.rms > max) max = l.rms;
    return max;
  }

  /** Stops listening and frees the tap. Safe to call twice. `[Symbol.dispose]` does the same. */
  dispose(): void {
    this._stop();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

/**
 * Listens to a signal and reports its levels at a low rate, without an `AnalyserNode` and a polling loop per signal; use it for panel LEDs, cable glow and level bars. Every meter of a context shares worklet nodes (32 taps per node), so a hundred meters are a few nodes and a few messages a second.
 * The worklet keeps peak, RMS and a decaying peak for each channel, posts only the taps whose numbers changed, and a silent tap posts nothing once its decay has run
 * out. A `voices` jack reports one `ChannelLevel` per voice, which an `AnalyserNode` (it reads channel 0 only) cannot. The meter only reads: it adds no latency and
 * changes no sound. It taps the signal only once the meter is first read (`value`, `peak`, `rms`, `subscribe` or `ready`), so a meter nobody reads, such as every meter of an offline render, costs the audio thread nothing.
 * The worklet loads once per context (`loadMeters`, or `Catalog.load`); a meter made before that starts when the load ends. Throws when `options` are out of range or the target has no output.
 */
export function createMeter(context: BaseAudioContext, target: MeterTarget, options: MeterOptions = {}): Meter {
  const rate = options.rate ?? DEFAULT_RATE;
  const decay = options.decay ?? DEFAULT_DECAY;
  if (!Number.isFinite(rate) || rate < 1 || rate > 120) throw new RangeError(`meter: rate must be from 1 to 120 per second; got ${rate}`);
  if (!Number.isFinite(decay) || decay <= 0) throw new RangeError(`meter: decay must be a positive number of seconds; got ${decay}`);
  if (options.voices !== undefined && (!Number.isInteger(options.voices) || options.voices < 1 || options.voices > 16))
    throw new RangeError(`meter: voices must be a whole number from 1 to 16; got ${options.voices}`);
  let source: AudioNode;
  let channels = 1;
  let owner: Module | undefined;
  if (target instanceof Jack) {
    source = target.node;
    if (target.voices) {
      channels = target.owner.voices;
      if (options.voices === undefined) owner = target.owner;
    }
  } else if (target instanceof AudioProcessor) {
    const out = target.output;
    if (!out) throw new Error(`meter: ${target.constructor.name} has no output to listen to`);
    source = out;
  } else source = target;
  // the channels reported: the `voices` option, else the live voices of a `voices` jack's module, else all of them
  let limit = options.voices ?? (owner ? owner.activeVoices : 16);
  channels = Math.min(channels, limit);
  const levels = cell<readonly ChannelLevel[]>(Array.from({ length: channels }, () => ZERO));
  // the inputs of a bank are as wide as the voices reported: a plain node takes its own channels, a mono jack is one channel
  const widthFor = (n: number) =>
    typeof target === "object" && target instanceof Jack ? (target.voices ? Math.min(16, 2 ** Math.ceil(Math.log2(n))) : 1) : 0;
  let stopped = false;
  let tap: { bank: Bank; slot: number } | undefined;
  let stopFollowing: (() => void) | undefined;
  const join = () => {
    tap = bankFor(context, widthFor(limit));
    const { bank, slot } = tap;
    bank.taps.set(slot, (v) => {
      levels.value = v.length > limit ? v.slice(0, limit) : v;
    });
    bank.node.port.postMessage({ add: slot, rate, decay, limit0: limit });
    source.connect(bank.node, 0, slot);
  };
  const leave = () => {
    if (!tap) return;
    try {
      source.disconnect(tap.bank.node, 0, tap.slot);
    } catch {
      /* the source was already disconnected */
    }
    release(context, tap.bank, tap.slot);
    tap = undefined;
  };
  const attach = () => {
    if (stopped) return;
    join();
    if (owner)
      stopFollowing = owner.onActiveVoices((n) => {
        limit = n;
        if (levels.value.length > n) levels.value = levels.value.slice(0, n);
        if (tap && tap.bank.width !== widthFor(n)) {
          leave(); // the signal moves to a bank of the right width; its levels start again from zero
          join();
        } else if (tap) tap.bank.node.port.postMessage({ limit: tap.slot, n });
      });
  };
  const tapNow = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (loaded.has(context)) {
      attach();
      return Promise.resolve();
    }
    const pending = loadMeters(context).then(attach);
    pending.catch(() => {}); // a caller that reads `ready` sees the rejection; one that does not is not told twice
    return pending;
  };
  return new Meter(levels, tapNow, () => {
    if (stopped) return;
    stopped = true;
    stopFollowing?.();
    leave();
  });
}
