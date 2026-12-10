import { AudioProcessor, type SchedulableParam } from "@audiorective/core";
import { dbToLin, linToDb } from "./dsp";

/** Input gain (dB) then the noise gate (threshold dBFS, -90 = off). Both sources enter at `input`. */
export class InputStage extends AudioProcessor<{ gain: SchedulableParam; threshold: SchedulableParam }, Record<never, never>> {
  private readonly inGain: GainNode;
  private readonly gate: AudioWorkletNode;

  constructor(context: BaseAudioContext) {
    const inGain = new GainNode(context);
    let gate!: AudioWorkletNode;
    super(context, ({ param, worklet }) => {
      gate = worklet("rig-gate", { numberOfInputs: 1, numberOfOutputs: 1 });
      return {
        params: {
          gain: param({ default: 0, min: -24, max: 36, unit: "dB", smoothing: 0.02, bind: { param: inGain.gain, map: dbToLin, unmap: linToDb } }),
          threshold: param({ default: -90, bind: gate.parameters.get("threshold")! }),
        },
        latency: 0, // no lookahead; a worklet's latency is never derived, so it is declared
      };
    });
    this.inGain = inGain;
    this.gate = gate;
    inGain.connect(gate);
  }

  override get input(): GainNode {
    return this.inGain;
  }

  get output(): AudioWorkletNode {
    return this.gate;
  }
}
