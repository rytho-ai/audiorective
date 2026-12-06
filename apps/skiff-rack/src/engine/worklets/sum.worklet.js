// SUM: K inputs, K mono outputs; each output is the sum of every channel (voice) that reaches the matching input.
// The Web Audio down-mix to one channel only sums the channels of a few speaker layouts (2, 4 and 6); eight voices need this.
class RackSum extends AudioWorkletProcessor {
  constructor() {
    super();
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data && e.data.dispose) this.alive = false;
    };
  }
  process(inputs, outputs) {
    for (let k = 0; k < outputs.length; k++) {
      const out = outputs[k][0],
        inp = inputs[k];
      for (let c = 0; c < inp.length; c++) {
        const x = inp[c];
        for (let i = 0; i < out.length; i++) out[i] += x[i];
      }
    }
    return this.alive;
  }
}
registerProcessor("rack-sum", RackSum);
