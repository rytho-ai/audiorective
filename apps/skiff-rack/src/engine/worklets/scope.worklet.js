// voices inputs with copy: false (a mono cable ends on voice 1 only): the voices of a polyphonic cable are summed here (monoSum in the prelude)
const SC = [0, 1, 2].map(() => new Float32Array(128));
// SCOPE: copies two input signals through untouched and captures raw samples for the screen.
// A frame starts at a rising crossing of the trigger level on A (or a rising edge on the Trig input when it is patched);
// with no trigger for 60 ms it starts anyway, so the trace never freezes. A frame is `time` ms long, sent as raw Float32 samples.
class RackScope extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "time", defaultValue: 20, minValue: 1, maxValue: 400, automationRate: k },
      { name: "scalea", defaultValue: 1, minValue: 0.1, maxValue: 10, automationRate: k },
      { name: "scaleb", defaultValue: 1, minValue: 0.1, maxValue: 10, automationRate: k },
      { name: "trig", defaultValue: 0, minValue: -1, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.prev = 0;
    this.trigHigh = false;
    this.patchedTrig = false;
    this.capturing = false;
    this.bufA = null;
    this.bufB = null;
    this.fill = 0;
    this.cool = 0; // samples left before the next frame may start
    this.wait = 0; // samples since the last frame ended (auto trigger)
    this.triggered = false;
    this.alive = true;
    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.dispose) this.alive = false;
      if (m.connected) this.patchedTrig = !!m.connected.trig; // which jacks have a cable: the library's `connected` message
      if (m.linkSeq) this.port.postMessage({ linkAck: m.linkSeq }); // `module.settled()` waits for this before an offline render starts
    };
  }
  process(inputs, outputs, parameters) {
    const a = monoSum(inputs[0], SC[0]),
      b = monoSum(inputs[1], SC[1]),
      t = monoSum(inputs[2], SC[2]);
    const ta = outputs[0][0],
      tb = outputs[1][0];
    const n = ta.length,
      fs = sampleRate;
    for (let i = 0; i < n; i++) {
      ta[i] = a ? a[i] : 0;
      tb[i] = b ? b[i] : 0;
    }
    const win = Math.max(8, Math.round((parameters.time[0] / 1000) * fs));
    const level = parameters.trig[0];
    const autoAfter = Math.round(0.06 * fs),
      cooldown = Math.round(0.03 * fs);
    let prev = this.prev,
      th = this.trigHigh;
    for (let i = 0; i < n; i++) {
      const sa = a ? a[i] : 0;
      let fire = false;
      if (this.patchedTrig) {
        const g = t ? t[i] : 0;
        if (!th && g > GATE_ON) {
          th = true;
          fire = true;
        } else if (th && g < GATE_OFF) th = false;
      } else if (prev < level && sa >= level) fire = true;
      prev = sa;
      if (this.capturing) {
        this.bufA[this.fill] = sa;
        this.bufB[this.fill] = b ? b[i] : 0;
        if (++this.fill >= this.win) {
          this.port.postMessage({ a: this.bufA, b: this.bufB, triggered: this.triggered, fs }, [this.bufA.buffer, this.bufB.buffer]);
          this.capturing = false;
          this.cool = cooldown;
          this.wait = 0;
        }
      } else {
        if (this.cool > 0) this.cool--;
        else {
          this.wait++;
          if (fire || this.wait > autoAfter) {
            this.capturing = true;
            this.win = win;
            this.triggered = fire;
            this.bufA = new Float32Array(win);
            this.bufB = new Float32Array(win);
            this.bufA[0] = sa;
            this.bufB[0] = b ? b[i] : 0;
            this.fill = 1;
          }
        }
      }
    }
    this.prev = prev;
    this.trigHigh = th;
    return this.alive;
  }
}
registerProcessor("rack-scope", RackScope);
