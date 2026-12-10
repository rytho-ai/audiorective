import { AudioProcessor, type SchedulableParam } from "@audiorective/core";
import { Convolver } from "@audiorective/effects";
import { cabIr } from "./dsp";

function toBuffer(context: BaseAudioContext, data: Float32Array): AudioBuffer {
  const b = context.createBuffer(1, data.length, context.sampleRate);
  b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return b;
}

/**
 * A 2x12 cabinet as two convolutions: the cone-centre IR and the difference between the grille-edge IR and it, both computed by the
 * app. The mic `position` (0 = cone centre, 1 = grille edge) is the gain of the difference path, so one bound param is the whole
 * control: output = x * centre + position * x * (edge - centre), which is (1 - position) * x * centre + position * x * edge. A change
 * glides over ~20 ms, so it does not click.
 */
export class Cab extends AudioProcessor<{ position: SchedulableParam }, Record<never, never>> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  readonly irs: { center: Float32Array; edge: Float32Array };

  constructor(context: BaseAudioContext) {
    const irs = { center: cabIr("center", context.sampleRate), edge: cabIr("edge", context.sampleRate) };
    const delta = Float32Array.from(irs.edge, (v, i) => v - irs.center[i]!);
    const input = new GainNode(context);
    const centre = new Convolver(context, { buffer: toBuffer(context, irs.center), normalize: false });
    const toEdge = new Convolver(context, { buffer: toBuffer(context, delta), normalize: false });
    const edgeGain = new GainNode(context);
    const output = new GainNode(context);
    super(context, ({ param }) => ({
      params: { position: param({ default: 0.3, min: 0, max: 1, smoothing: 0.02, bind: edgeGain.gain }) },
      latency: 0,
    }));
    this._input = input;
    this._output = output;
    this.irs = irs;
    this.defineGraph(() => [
      [input, centre],
      [input, toEdge],
      [centre, output],
      [toEdge, edgeGain],
      [edgeGain, output],
    ]);
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }
}
