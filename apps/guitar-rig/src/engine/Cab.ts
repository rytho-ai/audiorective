import { AudioProcessor, type Param } from "@audiorective/core";
import { Convolver } from "@audiorective/effects";
import { cabIr } from "./dsp";
import { glide } from "./util";

function toBuffer(context: BaseAudioContext, data: Float32Array): AudioBuffer {
  const b = context.createBuffer(1, data.length, context.sampleRate);
  b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return b;
}

/**
 * A 2x12 cabinet as two convolutions: the cone-centre IR and the grille-edge IR, both computed by the app. The mic
 * `position` (0 = cone centre, 1 = grille edge) sets their weights; a change glides over ~12 ms, so it does not click.
 * Output = (1 - p) * x * centre + p * x * edge.
 */
export class Cab extends AudioProcessor<{ position: Param<number> }, Record<never, never>> {
  private readonly _input: GainNode;
  private readonly _output: GainNode;
  readonly irs: { center: Float32Array; edge: Float32Array };

  constructor(context: BaseAudioContext) {
    const irs = { center: cabIr("center", context.sampleRate), edge: cabIr("edge", context.sampleRate) };
    const input = new GainNode(context);
    const centre = new Convolver(context, { buffer: toBuffer(context, irs.center), normalize: false });
    const edge = new Convolver(context, { buffer: toBuffer(context, irs.edge), normalize: false });
    const gCentre = new GainNode(context);
    const gEdge = new GainNode(context);
    const output = new GainNode(context);
    super(context, ({ param }) => ({ params: { position: param({ default: 0.3 }) }, latency: 0 }));
    this._input = input;
    this._output = output;
    this.irs = irs;
    this.defineGraph(() => [
      [input, centre],
      [input, edge],
      [centre, gCentre],
      [edge, gEdge],
      [gCentre, output],
      [gEdge, output],
    ]);
    let first = true;
    this.effect(() => {
      const p = Math.max(0, Math.min(1, this.params.position.value));
      glide(gCentre.gain, context, 1 - p, first);
      glide(gEdge.gain, context, p, first);
      first = false;
    });
  }

  override get input(): GainNode {
    return this._input;
  }

  get output(): GainNode {
    return this._output;
  }
}
