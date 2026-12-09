import { registerWorklet } from "@audiorective/core";

/**
 * Noise gate: a linked peak follower (30 ms release) with 6 dB of hysteresis and a smoothed gain (3 ms open, 25 ms close), no lookahead,
 * so it adds no latency. `threshold` is dBFS; at or below -89.5 the gate is off and the signal passes untouched.
 */
export const GATE_SOURCE = `
class RigGate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "threshold", defaultValue: -90, minValue: -100, maxValue: 0, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    this.alive = true;
    this.env = 0;
    this.isOpen = true;
    this.g = 1;
    this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; };
  }
  process(inputs, outputs, params) {
    if (!this.alive) return false;
    const inp = inputs[0];
    const out = outputs[0];
    if (!inp || inp.length === 0) { for (const ch of out) ch.fill(0); return true; }
    const thr = params.threshold[0];
    const off = thr <= -89.5;
    const openAt = Math.pow(10, thr / 20);
    const closeAt = Math.pow(10, (thr - 6) / 20);
    const rEnv = Math.exp(-1 / (0.03 * sampleRate));
    const aG = 1 - Math.exp(-1 / (0.003 * sampleRate));
    const rG = 1 - Math.exp(-1 / (0.025 * sampleRate));
    const n = inp[0].length;
    for (let i = 0; i < n; i++) {
      let p = 0;
      for (let c = 0; c < inp.length; c++) { const a = Math.abs(inp[c][i]); if (a > p) p = a; }
      this.env = p > this.env ? p : rEnv * this.env + (1 - rEnv) * p;
      if (this.env > openAt) this.isOpen = true; else if (this.env < closeAt) this.isOpen = false;
      const target = off || this.isOpen ? 1 : 0;
      this.g += (target > this.g ? aG : rG) * (target - this.g);
      for (let c = 0; c < out.length; c++) out[c][i] = (inp[c] || inp[0])[i] * this.g;
    }
    return true;
  }
}
registerProcessor("rig-gate", RigGate);
`;

export async function loadRigWorklets(context: BaseAudioContext): Promise<void> {
  await registerWorklet(context, "rig-gate", GATE_SOURCE);
}
