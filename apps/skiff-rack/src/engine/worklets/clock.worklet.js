// CLOCK: the master clock. One beat phase (in quarter notes) runs at `tempo`; the outputs are 50 % square pulses
// at x1 (every beat), x2 (every eighth), /2 and /4. Rising edges land on exact samples, so SEQ and LFO that follow
// these cables stay in step for as long as it runs. Run and Reset are signals too (Schmitt trigger on any cable).
class RackClock extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "tempo", defaultValue: 120, minValue: 20, maxValue: 400, automationRate: k },
      { name: "run", defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.beat = 0; // beats since the clock started, double precision
    this.running = false;
    this.patchedRun = false;
    this.runHigh = false;
    this.rstHigh = false;
    this.shown = -1;
    this.alive = true;
    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.dispose) this.alive = false;
      if (m.connected) this.patchedRun = !!m.connected.run; // which jacks have a cable: the library's `connected` message
      if (m.linkSeq) this.port.postMessage({ linkAck: m.linkSeq }); // `module.settled()` waits for this before an offline render starts
    };
  }
  process(inputs, outputs, parameters) {
    const runIn = inputs[0][0],
      rstIn = inputs[1][0];
    const o1 = outputs[0][0],
      o2 = outputs[1][0],
      o3 = outputs[2][0],
      o4 = outputs[3][0];
    const n = o1.length;
    const inc = parameters.tempo[0] / 60 / sampleRate;
    const knobRun = parameters.run[0] >= 0.5;
    let beat = this.beat,
      running = this.running,
      rh = this.runHigh,
      sh = this.rstHigh;
    for (let i = 0; i < n; i++) {
      if (runIn) {
        const g = runIn[i];
        if (!rh && g > GATE_ON) rh = true;
        else if (rh && g < GATE_OFF) rh = false;
      }
      if (rstIn) {
        const g = rstIn[i];
        if (!sh && g > GATE_ON) {
          sh = true;
          beat = 0;
        } else if (sh && g < GATE_OFF) sh = false;
      }
      const want = knobRun && (!this.patchedRun || rh);
      if (want && !running) {
        running = true;
        beat = 0; // a fresh start begins on a beat
      } else if (!want && running) running = false;
      if (running) {
        const f1 = beat - Math.floor(beat),
          f2 = beat * 2 - Math.floor(beat * 2),
          f3 = beat / 2 - Math.floor(beat / 2),
          f4 = beat / 4 - Math.floor(beat / 4);
        // a tiny epsilon keeps a phase that is 0.4999999999 (rounding of the accumulator) on the right side of the edge
        o1[i] = f1 < 0.5 - 1e-9 ? GATE_HIGH : 0;
        o2[i] = f2 < 0.5 - 1e-9 ? GATE_HIGH : 0;
        o3[i] = f3 < 0.5 - 1e-9 ? GATE_HIGH : 0;
        o4[i] = f4 < 0.5 - 1e-9 ? GATE_HIGH : 0;
        beat += inc;
      } else {
        o1[i] = o2[i] = o3[i] = o4[i] = 0;
      }
    }
    this.beat = beat;
    this.running = running;
    this.runHigh = rh;
    this.rstHigh = sh;
    const b = running ? Math.floor(beat - inc * 0.5) : -1; // the beat that is sounding at the end of this block
    if (b !== this.shown) {
      this.shown = b;
      this.port.postMessage({ state: { beat: b } }); // the library's `module.state`
    }
    return this.alive;
  }
}
registerProcessor("rack-clock", RackClock);
