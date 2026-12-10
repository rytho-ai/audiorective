import { AudioProcessor, registerWorklet } from "@audiorective/core";
import { oversampleLatency, oversampleStages, type OversampleFactor } from "../internal/oversampling";
import { OVERSAMPLED_SHAPER_WORKLET, OVERSAMPLED_SHAPER_WORKLET_NAME } from "../worklets/oversampled-shaper.worklet";

/** Worklet-backed oversampled waveshaper. Constructs synchronously; the node arrives when `ready` resolves, and `setDrive` then reaches it. */
export class OversampledShaperCore extends AudioProcessor<{}, {}> {
  readonly ready: Promise<void>;
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  private node: AudioWorkletNode | null = null;
  private drive: number;
  private disposed = false;

  /** `table` is the curve over -1..1, or `null` for the built-in soft clip; `drive` is the initial 0..1 drive. */
  constructor(ctx: BaseAudioContext, factor: OversampleFactor, table: Float32Array | null, drive: number) {
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    super(ctx, () => ({ params: {}, cells: {}, latency: oversampleLatency(factor) }));
    this._input = input;
    this._output = output;
    this.drive = drive;
    this.ready = registerWorklet(ctx, OVERSAMPLED_SHAPER_WORKLET_NAME, OVERSAMPLED_SHAPER_WORKLET).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(ctx, OVERSAMPLED_SHAPER_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        parameterData: { drive: this.drive },
        processorOptions: { stages: oversampleStages(factor), table },
      });
      input.connect(node);
      node.connect(output);
      this.node = node;
    });
    this.ready.catch(() => {});
  }

  /** Moves the drive; the worklet glides to it. Before the worklet has loaded the value waits for it. */
  setDrive(value: number): void {
    this.drive = value;
    const param = (this.node?.parameters as unknown as ReadonlyMap<string, AudioParam> | undefined)?.get("drive");
    if (param) param.value = value;
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }

  override dispose(): void {
    this.disposed = true;
    if (this.node) {
      this.node.port.postMessage({ dispose: true });
      // Clearing the listener and closing the port releases the node; an open port with a listener keeps it alive.
      this.node.port.onmessage = null;
      this.node.port.close();
      this.node.disconnect();
      this.node = null;
    }
    this._input.disconnect();
    super.dispose();
  }
}
