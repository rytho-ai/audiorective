import { AudioProcessor, cell, readonlyCell, registerWorklet, type Cell, type ReadonlyCell } from "@audiorective/core";
import { createLiveTracker, SILENT_READING, type LiveTracker, type PitchReading } from "./dsp-pitch";
import { LIVE_PITCH_WORKLET, LIVE_PITCH_WORKLET_NAME } from "./live-pitch.worklet";

export type { PitchReading } from "./dsp-pitch";

/** Options of {@link LivePitch}; every field is optional. */
export interface LivePitchOptions {
  /**
   * Lowest pitch to track, in Hz. Default 30 (the low B of a 5-string bass). The analysis window is 2.25 periods of it, so it is also the latency: 75 ms at 30 Hz,
   * 32 ms at 70 Hz (a guitar's low E is 82 Hz, a voice rarely goes below 80 Hz). Pitches below it read an octave or more too high.
   */
  minHz?: number;
  /** Highest pitch to track, in Hz. Default 2000. */
  maxHz?: number;
  /** Seconds between readings. Default 0.01 (100 readings a second). */
  hop?: number;
  /** A frame counts as voiced from this clarity up, 0 to 1. Default 0.8. */
  minClarity?: number;
  /** Frames quieter than this level in dBFS are not voiced. Default -55. */
  minLevelDb?: number;
  /**
   * Seconds the last reading is kept after the sound stops or loses its pitch, before the reading goes `voiced: false`. Default 0.06: a dip in clarity (a
   * decaying string, a pluck) shorter than that changes nothing. A tuner display wants about 1, so the note stays readable while a string dies away. 0 drops
   * the reading at the first frame that is not voiced. While held, the reading is the last one, with the clarity of the latest frame.
   */
  hold?: number;
  /** Frequency of A4 in Hz, for the note names and cents. Default 440. */
  a4?: number;
}

/**
 * A realtime tuner reading: the pitch of the monophonic sound flowing through it (a guitar, a bass, a voice), as a note and the cents off it. A pass-through
 * tap like `LiveLoudness`: wire `source → tuner.input`, and either `tuner.output → destination` or nothing (a dead-end branch keeps measuring).
 * `cells.reading` is a tracked read-only cell, a {@link PitchReading}: `voiced`, `hz`, `note`, `midi`, `cents` and `clarity`. The worklet loads when
 * `ready` resolves; audio passes through unmetered until then.
 *
 * **Rate and latency.** A reading comes every `hop` seconds (default 10 ms), and a change shows `2.25 / minHz` seconds after the sound starts (75 ms at the
 * default 30 Hz, 32 ms with `minHz: 70`) plus a few readings to settle. The analysis is the code of `dspPitchAnalyzer` (McLeod pitch method), run on the page
 * thread: about 0.25 ms per reading, 2.5 % of a core at the default settings. The reading is steady: it is the median of the last 5 frames, a jump of 80 cents or more is followed only
 * after 3 frames agree (a one-frame octave error never shows), a dip in clarity shorter than `hold` (60 ms by default) keeps the last reading, and the note name stays until the pitch is
 * 60 cents from it (so `cents` can read up to ±60 and a note on the edge between two names does not flicker). Silence and noise give `voiced: false`.
 *
 * ```ts
 * const tuner = new LivePitch(ctx, { minHz: 70 });
 * await tuner.ready;
 * guitar.connect(tuner.input); // no output needed
 * effect(() => {
 *   const { voiced, note, cents } = tuner.cells.reading.value;
 *   console.log(voiced ? `${note} ${cents!.toFixed(0)} cents` : "-");
 * });
 * ```
 */
export class LivePitch extends AudioProcessor<{}, { reading: ReadonlyCell<PitchReading> }> {
  /** Resolves when the worklet is loaded and listening; rejects (`WorkletUnavailableError`) when the context has no AudioWorklet. */
  readonly ready: Promise<void>;
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  private readonly _sink: GainNode;
  private readonly _reading: Cell<PitchReading>;
  private readonly tracker: LiveTracker;
  private node: AudioWorkletNode | null = null;
  private disposed = false;

  constructor(context: BaseAudioContext, options: LivePitchOptions = {}) {
    const reading = cell<PitchReading>(SILENT_READING);
    super(context, () => ({ cells: { reading: readonlyCell(reading) } }));
    this._reading = reading;
    const { minHz = 30, maxHz = 2000, hop = 0.01, minClarity = 0.8, minLevelDb = -55, hold = 0.06, a4 = 440 } = options;
    if (!(Number.isFinite(minHz) && minHz > 0)) throw new RangeError(`minHz must be a positive number, got ${minHz}.`);
    if (!(Number.isFinite(maxHz) && maxHz > minHz && maxHz <= context.sampleRate / 4))
      throw new RangeError(`maxHz must be above minHz and at most a quarter of the sample rate (${context.sampleRate / 4}), got ${maxHz}.`);
    if (!(Number.isFinite(hop) && hop > 0)) throw new RangeError(`hop must be a positive number of seconds, got ${hop}.`);
    if (!(minClarity >= 0 && minClarity <= 1)) throw new RangeError(`minClarity must be from 0 to 1, got ${minClarity}.`);
    if (!(Number.isFinite(hold) && hold >= 0)) throw new RangeError(`hold must be a non-negative number of seconds, got ${hold}.`);
    if (!(Number.isFinite(a4) && a4 > 0)) throw new RangeError(`a4 must be a positive frequency in Hz, got ${a4}.`);
    this.tracker = createLiveTracker({
      sampleRate: context.sampleRate,
      minHz,
      maxHz,
      hop,
      minClarity,
      a4,
      hold,
      floor: 10 ** (minLevelDb / 20),
    });
    this._input = new GainNode(context);
    this._output = new GainNode(context);
    this._sink = new GainNode(context, { gain: 0 });
    this._sink.connect(context.destination);
    this._input.connect(this._output);
    this.ready = registerWorklet(context, LIVE_PITCH_WORKLET_NAME, LIVE_PITCH_WORKLET).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(context, LIVE_PITCH_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        channelCountMode: "explicit",
        outputChannelCount: [1],
        processorOptions: { hop: this.tracker.hopSamples },
      });
      node.port.onmessage = (event: MessageEvent<{ type: string; samples: Float32Array }>) => {
        if (event.data.type !== "samples") return;
        for (const next of this.tracker.push(event.data.samples)) this.publish(next);
      };
      this._input.connect(node);
      node.connect(this._sink);
      this.node = node;
    });
    // The rejection stays visible to callers that await `ready`; this keeps it from surfacing as unhandled when nobody does.
    this.ready.catch(() => {});
  }

  /** The node to connect audio into. */
  get input(): GainNode {
    return this._input;
  }

  /** The audio, unchanged. */
  get output(): GainNode {
    return this._output;
  }

  private publish(next: PitchReading): void {
    const previous = this._reading.value;
    if (
      previous.voiced !== next.voiced ||
      previous.hz !== next.hz ||
      previous.note !== next.note ||
      previous.cents !== next.cents ||
      previous.clarity !== next.clarity
    )
      this._reading.value = Object.freeze(next);
  }

  override dispose(): void {
    this.disposed = true;
    if (this.node) {
      this.node.port.postMessage({ type: "dispose" });
      this.node.port.onmessage = null;
      this.node.port.close();
      this.node.disconnect();
      this.node = null;
    }
    this._input.disconnect();
    this._output.disconnect();
    this._sink.disconnect();
    super.dispose();
  }
}
