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

/**
 * The three-stage preamp as one worklet that runs 4x oversampled internally: a Kaiser-windowed polyphase 4x up-sampler, then
 * three stages of (gain, tanh, coupling high-pass, low-pass) with the filters designed at 4x the rate, then one 4x down-sampler.
 * One conversion pair for the whole preamp is what keeps its delay at about 24 samples, where three oversampled WaveShaperNodes
 * add 560. `gain` is the per-stage linear gain (k-rate, smoothed here).
 */
export const PREAMP_SOURCE = `
function bessel0(x) { let s = 1, t = 1; for (let k = 1; k < 60; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function kaiserLowpass(N, fc, beta) {
  const h = new Float64Array(N); const M = (N - 1) / 2; let sum = 0;
  for (let n = 0; n < N; n++) {
    const m = n - M;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const r = m / M;
    h[n] = sinc * bessel0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / bessel0(beta);
    sum += h[n];
  }
  for (let n = 0; n < N; n++) h[n] /= sum;
  return h;
}
function biquad(type, fs, f0, q) {
  const w0 = 2 * Math.PI * f0 / fs, cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === "lp") { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; }
  else { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; }
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
const OS = 4;
const TAPS = 97;
const BIAS = [0.25, 0.1, 0.05];
class RigPreamp extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "gain", defaultValue: 1, minValue: 0, maxValue: 1000, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    this.alive = true;
    this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; };
    const fs4 = sampleRate * OS;
    this.h = kaiserLowpass(TAPS, 0.4 * sampleRate / fs4, 6.8);
    this.K = Math.ceil(TAPS / OS);
    const spec = [["hp", 110, 0.707], ["hp", 40, 0.5], ["lp", 6500, 0.6], ["hp", 30, 0.5], ["lp", 5200, 0.6], ["hp", 30, 0.5], ["lp", 4400, 0.6]];
    this.coef = spec.map((s) => biquad(s[0], fs4, s[1], s[2]));
    this.biOffset = BIAS.map(Math.tanh);
    this.g = -1;
    this.gs = 1 - Math.exp(-1 / (0.008 * sampleRate));
    this.ch = [];
  }
  channel(c) {
    if (!this.ch[c]) this.ch[c] = { xh: new Float64Array(this.K), xp: 0, vh: new Float64Array(TAPS), vp: 0, z1: new Float64Array(7), z2: new Float64Array(7) };
    return this.ch[c];
  }
  filt(st, k, x) {
    const c = this.coef[k];
    const y = c.b0 * x + st.z1[k];
    st.z1[k] = c.b1 * x - c.a1 * y + st.z2[k];
    st.z2[k] = c.b2 * x - c.a2 * y;
    return y;
  }
  process(inputs, outputs, params) {
    if (!this.alive) return false;
    const inp = inputs[0], out = outputs[0];
    if (!inp || inp.length === 0) { for (const ch of out) ch.fill(0); return true; }
    const target = params.gain[0];
    if (this.g < 0) this.g = target;
    const h = this.h, K = this.K;
    const n = inp[0].length;
    for (let i = 0; i < n; i++) {
      this.g += (target - this.g) * this.gs;
      const g = this.g;
      for (let c = 0; c < out.length; c++) {
        const st = this.channel(c);
        st.xh[st.xp] = (inp[Math.min(c, inp.length - 1)])[i];
        for (let p = 0; p < OS; p++) {
          // polyphase interpolation: sample p of this input period
          let v = 0;
          for (let k = 0, t = p; t < TAPS && k < K; k++, t += OS) v += h[t] * st.xh[(st.xp - k + K) % K];
          v *= OS;
          v = this.filt(st, 0, v);
          for (let s = 0; s < 3; s++) {
            v = Math.tanh(g * v + BIAS[s]) - this.biOffset[s];
            v = this.filt(st, 1 + 2 * s, v);
            v = this.filt(st, 2 + 2 * s, v);
          }
          st.vh[st.vp] = v;
          st.vp = (st.vp + 1) % TAPS;
        }
        st.xp = (st.xp + 1) % K;
        let y = 0;
        for (let t = 0; t < TAPS; t++) y += h[t] * st.vh[(st.vp - 1 - t + 2 * TAPS) % TAPS];
        out[c][i] = y;
      }
    }
    return true;
  }
}
registerProcessor("rig-preamp", RigPreamp);
`;

export async function loadRigWorklets(context: BaseAudioContext): Promise<void> {
  await registerWorklet(context, "rig-gate", GATE_SOURCE);
  await registerWorklet(context, "rig-preamp", PREAMP_SOURCE);
}
