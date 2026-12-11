/** Name `LivePitch` registers its processor under. */
export const LIVE_PITCH_WORKLET_NAME = "audiorective-live-pitch";

/**
 * The tap that runs on the audio thread: it mixes the input down to mono and posts it to the page in blocks of exactly `hop` samples (`processorOptions.hop`),
 * as `{ type: "samples", samples: Float32Array, endFrame: number }` with the buffer transferred; `endFrame` is the context frame just after the block's last sample (`currentFrame` of the quantum plus the position in it), so the page knows which stretch of the audio clock the block is. The pitch itself is found on the page, by the same code `dspPitchAnalyzer` uses.
 * An unconnected input counts as silence, so time keeps passing. `{ type: "dispose" }` ends the processor.
 */
export const LIVE_PITCH_WORKLET = /* js */ `
class LivePitchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.hop = options.processorOptions.hop;
    this.block = new Float32Array(this.hop);
    this.filled = 0;
    this.disposed = false;
    this.port.onmessage = ({ data }) => {
      if (data.type === "dispose") this.disposed = true;
    };
  }
  process(inputs) {
    if (this.disposed) return false;
    const channels = inputs[0];
    const frames = channels.length > 0 ? channels[0].length : 128;
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (let c = 0; c < channels.length; c++) sum += channels[c][i];
      this.block[this.filled++] = channels.length > 0 ? sum / channels.length : 0;
      if (this.filled === this.hop) {
        this.port.postMessage({ type: "samples", samples: this.block, endFrame: currentFrame + i + 1 }, [this.block.buffer]);
        this.block = new Float32Array(this.hop);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(LIVE_PITCH_WORKLET_NAME)}, LivePitchProcessor);
`;
