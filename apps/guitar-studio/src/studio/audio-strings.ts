import { AudioProcessor, registerWorklet } from "@audiorective/core";

// oxlint-disable-next-line import/default -- Vite loads the worklet source as a string.
import model from "./string-model.js?raw";

const SOURCE =
  model.replace(/^export /gm, "") +
  `
class StudioStrings extends AudioWorkletProcessor {
 constructor(){
  super()
  this.model=new Strings(sampleRate)
  this.port.onmessage=({data})=>this.model.send(data,currentFrame)
 }
 process(_,outputs){
  this.model.process(outputs,currentFrame)
  return true
 }
}
registerProcessor('studio-strings',StudioStrings);`;

export class StudioStrings extends AudioProcessor<{}, {}> {
  readonly node: AudioWorkletNode;
  readonly outputs: GainNode[];
  static load(ctx: BaseAudioContext) {
    return registerWorklet(ctx, "studio-strings", SOURCE);
  }
  constructor(ctx: BaseAudioContext) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("studio-strings", { numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [1, 1, 1, 1, 1, 1] });
      return { latency: 0 };
    });
    this.node = node;
    this.outputs = Array.from({ length: 6 }, (_, i) => {
      const g = new GainNode(ctx);
      node.connect(g, i);
      return g;
    });
  }
  get output() {
    return this.outputs[0];
  }
  /** Applies at once. A pluck or pitch with `when` (AudioContext seconds) waits for that sample; a mute drops the ones still waiting. */
  send(message: { kind: string; when?: number; [key: string]: unknown }) {
    // The mixer must also stop queued sound while the processor handles
    // a burst of control messages. Reopen all taps for the next attack
    // because the bridge can excite strings that were not picked.
    if (message.kind === "mute" || message.kind === "pluck") {
      const stop = message.kind === "mute";
      const time = stop ? this.context.currentTime : (message.when ?? this.context.currentTime);
      for (const { gain } of this.outputs) {
        if (stop) gain.cancelScheduledValues(time);
        gain.setTargetAtTime(stop ? 0 : 1, time, stop ? 0.003 : 0.0005);
      }
    }
    this.node.port.postMessage(message);
  }
}
