import { AudioProcessor, cell, readonlyCell, registerWorklet, type Cell, type ReadonlyCell, type SchedulableParam } from "@audiorective/core";
import { SMOOTHING } from "../internal/smoothing";
import { DYNAMICS_WORKLET, DYNAMICS_WORKLET_NAME } from "../worklets/dynamics.worklet";

export interface DynamicsCoreOptions {
  threshold: number;
  ratio: number;
  knee: number;
  attack: number;
  release: number;
  makeup: number;
  lookahead: number;
  /** Detect from the key input instead of the audio. Default false. */
  external?: boolean;
}

type P = {
  threshold: SchedulableParam;
  ratio: SchedulableParam;
  knee: SchedulableParam;
  attack: SchedulableParam;
  release: SchedulableParam;
  makeup: SchedulableParam;
};

/**
 * Worklet-backed compressor core. Constructs synchronously; the node arrives when `ready` resolves.
 * Params are bound to placeholders until `ready` resolves; automation scheduled before that is not
 * carried over, so await `ready` before calling `setValueAtTime`/ramps on these params (plain `.value`
 * writes are carried over).
 */
export class DynamicsCore extends AudioProcessor<P, { reduction: ReadonlyCell<number>; isReady: ReadonlyCell<boolean> }> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  /** The key input: connect the signal the detector should follow here; it never reaches the output. Read only while the core is `external`. */
  readonly key: GainNode;
  private external: boolean;
  readonly ready: Promise<void>;
  private node: AudioWorkletNode | null = null;
  private disposed = false;
  private readonly _reduction: Cell<number>;
  private readonly _isReady: Cell<boolean>;

  constructor(ctx: BaseAudioContext, opts: DynamicsCoreOptions) {
    const input = new GainNode(ctx),
      output = new GainNode(ctx),
      key = new GainNode(ctx);
    const lookaheadSamples = Math.round(opts.lookahead * ctx.sampleRate);
    const reduction = cell(0);
    const isReady = cell(false);
    super(ctx, ({ schedulableParam }) => ({
      params: {
        threshold: schedulableParam({ default: opts.threshold, min: -100, max: 0 }),
        ratio: schedulableParam({ default: Number.isFinite(opts.ratio) ? opts.ratio : 1000, min: 1, max: 1000 }),
        knee: schedulableParam({ default: opts.knee, min: 0, max: 40 }),
        attack: schedulableParam({ default: opts.attack, min: 0, max: 1 }),
        release: schedulableParam({ default: opts.release, min: 0.001, max: 5 }),
        makeup: schedulableParam({ default: opts.makeup, min: 0, max: 40, smoothing: SMOOTHING }),
      },
      cells: { reduction: readonlyCell(reduction), isReady: readonlyCell(isReady) },
      latency: lookaheadSamples,
    }));
    this._reduction = reduction;
    this._isReady = isReady;
    this._input = input;
    this._output = output;
    this.key = key;
    this.external = opts.external ?? false;

    this.ready = registerWorklet(ctx, DYNAMICS_WORKLET_NAME, DYNAMICS_WORKLET).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(ctx, DYNAMICS_WORKLET_NAME, {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { lookaheadSamples },
        parameterData: { external: this.external ? 1 : 0 },
      });
      // TypeScript's AudioParamMap only declares forEach; it is a ReadonlyMap at runtime.
      const nodeParams = node.parameters as unknown as ReadonlyMap<string, AudioParam>;
      for (const key of Object.keys(this.params) as (keyof P)[]) {
        this.params[key].rebind(nodeParams.get(key)!, { reassert: true });
      }
      node.port.onmessage = (e: MessageEvent<{ reduction: number }>) => {
        this._reduction.value = e.data.reduction;
      };
      input.connect(node, 0, 0);
      key.connect(node, 0, 1);
      node.connect(output);
      this.node = node;
      this._isReady.value = true;
    });
    // `ready` keeps rejecting for callers that await it (isReady stays false); this no-op
    // handler only stops an un-awaited rejection from surfacing as an unhandled one.
    this.ready.catch(() => {});
  }

  get input(): GainNode {
    return this._input;
  }

  /** Makes the detector follow the key input (`true`) or the audio (`false`). Takes effect within a render quantum. */
  setExternal(on: boolean): void {
    this.external = on;
    // A parameter value is applied before the next block is rendered, also in an offline render that starts right after.
    const param = (this.node?.parameters as unknown as ReadonlyMap<string, AudioParam> | undefined)?.get("external");
    if (param) param.value = on ? 1 : 0;
  }

  get output(): GainNode {
    return this._output;
  }

  override dispose(): void {
    this.disposed = true;
    if (this.node) {
      // The worklet closes its own port once it sees this message and returns `false` from
      // `process()`, which is what actually lets the node be garbage collected.
      this.node.port.postMessage({ dispose: true });
      // Clearing the listener and closing the port releases the node; an open port with a listener keeps it alive.
      this.node.port.onmessage = null;
      this.node.port.close();
      this.node.disconnect();
      this.node = null;
    }
    this.key.disconnect();
    super.dispose();
  }
}
