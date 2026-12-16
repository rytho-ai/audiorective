import { AudioProcessor, cell, readonlyCell, registerWorklet, type Cell, type ReadonlyCell } from "@audiorective/core";
import { kWeighting, PHASES } from "./bs1770";
import { LIVE_LOUDNESS_WORKLET, LIVE_LOUDNESS_WORKLET_NAME } from "./live-loudness.worklet";

/** What a {@link LiveLoudness} meter reads right now. Each value is `null` while it is undefined: before enough audio has passed, and for silence. */
export interface LiveLoudnessLevels {
  /** Momentary loudness in LUFS: the last 400 ms, ungated. `null` until 400 ms have passed since the start or `reset()`. */
  readonly momentaryLUFS: number | null;
  /** Short-term loudness in LUFS: the last 3 s, ungated. `null` until 3 s have passed since the start or `reset()`. */
  readonly shortTermLUFS: number | null;
  /** Gated integrated loudness in LUFS since the start or the last `reset()`, as `measureLoudness` gates it. `null` until a block above -70 LUFS exists. */
  readonly integratedLUFS: number | null;
  /** True peak in dBTP since the start or the last `reset()` (4 times oversampling, the filter of `measureLoudness`). `null` for digital silence. */
  readonly truePeakDbTP: number | null;
}

const SILENT: LiveLoudnessLevels = Object.freeze({ momentaryLUFS: null, shortTermLUFS: null, integratedLUFS: null, truePeakDbTP: null });

interface LevelsMessage {
  type: "levels";
  epoch: number;
  momentary: number | null;
  shortTerm: number | null;
  integrated: number | null;
  truePeak: number | null;
}

/**
 * A realtime loudness meter: ITU-R BS.1770-4 on the audio thread, a pass-through tap like {@link LiveAnalyzer}. Wire `source → meter.input` and
 * `meter.output → destination` (the output may also stay unconnected: the meter keeps running). `cells.levels` is a tracked read-only cell that
 * holds momentary (400 ms), short-term (3 s) and integrated (gated, since `reset()`) loudness and the true peak, and changes about 10 times a second.
 * The worklet loads when `ready` resolves; audio passes through unmetered until then.
 *
 * Both channels of the stereo input count with weight 1 (a mono source is upmixed to both, so it reads 3 LU above its mono measurement, as it would
 * on a stereo speaker pair). It differs from `measureLoudness` in time, not in numbers: `measureLoudness` reads a finished buffer in one call,
 * while this runs for as long as audio flows, reports the loudness of the recent past, and holds its integrated value since a `reset()` of your choosing.
 * The K-weighting, gating and true-peak filter are the same code, so on the same audio the integrated value and the true peak agree.
 *
 * ```ts
 * const meter = new LiveLoudness(ctx);
 * await meter.ready;
 * master.connect(meter.input);
 * meter.output.connect(ctx.destination);
 * effect(() => console.log(meter.cells.levels.value.momentaryLUFS));
 * ```
 */
export class LiveLoudness extends AudioProcessor<{}, { levels: ReadonlyCell<LiveLoudnessLevels> }> {
  /** Resolves when the worklet is loaded and metering; rejects (`WorkletUnavailableError`) when the context has no AudioWorklet. */
  readonly ready: Promise<void>;
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  private readonly _sink: GainNode;
  private readonly _levels: Cell<LiveLoudnessLevels>;
  private node: AudioWorkletNode | null = null;
  private resets = 0;
  private disposed = false;

  constructor(context: BaseAudioContext) {
    const levels = cell<LiveLoudnessLevels>(SILENT);
    super(context, () => ({ cells: { levels: readonlyCell(levels) } }));
    this._levels = levels;
    this._input = new GainNode(context);
    this._output = new GainNode(context);
    this._sink = new GainNode(context, { gain: 0 });
    this._sink.connect(context.destination);
    this._input.connect(this._output);
    this.ready = registerWorklet(context, LIVE_LOUDNESS_WORKLET_NAME, LIVE_LOUDNESS_WORKLET).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(context, LIVE_LOUDNESS_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        channelCountMode: "explicit",
        outputChannelCount: [2],
        processorOptions: { ...kWeighting(context.sampleRate), phases: PHASES, channels: 2 },
      });
      node.port.onmessage = (event: MessageEvent<LevelsMessage>) => {
        if (event.data.type === "levels" && event.data.epoch >= this.resets) this.publish(event.data);
      };
      this._input.connect(node);
      node.connect(this._output);
      node.connect(this._sink);
      this._input.disconnect(this._output);
      this.node = node;
    });
    // The rejection stays visible to callers that await `ready`; this keeps it from surfacing as unhandled when nobody does.
    this.ready.catch(() => {});
  }

  /** The node to connect audio into. */
  get input(): GainNode {
    return this._input;
  }

  /** The metered audio, unchanged. */
  get output(): GainNode {
    return this._output;
  }

  /** Forget everything measured so far: the integrated loudness, the true peak and the momentary and short-term windows start again, and `cells.levels` reads all `null`. The filters keep their state, so there is no click or settling. */
  reset(): void {
    if (this.node) {
      this.resets++;
      this.node.port.postMessage({ type: "reset" });
    }
    this._levels.value = SILENT;
  }

  private publish(message: LevelsMessage): void {
    const previous = this._levels.value;
    const next: LiveLoudnessLevels = {
      momentaryLUFS: message.momentary,
      shortTermLUFS: message.shortTerm,
      integratedLUFS: message.integrated,
      truePeakDbTP: message.truePeak,
    };
    if (
      previous.momentaryLUFS !== next.momentaryLUFS ||
      previous.shortTermLUFS !== next.shortTermLUFS ||
      previous.integratedLUFS !== next.integratedLUFS ||
      previous.truePeakDbTP !== next.truePeakDbTP
    )
      this._levels.value = Object.freeze(next);
  }

  /** Ends the worklet and disconnects the tap. */
  override dispose(): void {
    this.disposed = true;
    if (this.node) {
      // The worklet returns `false` from `process()` after this message, which is what lets the node be collected.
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
