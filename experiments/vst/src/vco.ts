// The oscillator of packages/synth/src/vco-worklet.ts, written as a dsp() kernel. Same maths in the same order, so the output can be compared sample by sample.
// Each voice holds its own copy of the filter: it depends on the sample rate, which a kernel only knows once it runs.
import { defineModule, dsp, jack, param } from "@audiorective/core";

declare const OS: number, TAPS: number, SIN_DELAY: number, SIN_LEN: number;
declare function polyBlep(t: number, dt: number): number;
declare function makeFir(h: Float64Array, fs: number): void;
declare function push(b: Float64Array, w: number, x: number): void;
declare function fir(h: Float64Array, b: Float64Array, w: number): number;

const PRELUDE = `
const OS = 4, TAPS = 191, SIN_DELAY = 24, SIN_LEN = 25;
function bessel(x) { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
function makeFir(h, fs) {
  const fc = 22000 / (fs * OS);
  const beta = 8;
  let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const m = n - (TAPS - 1) / 2;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const r = (2 * n) / (TAPS - 1) - 1;
    h[n] = sinc * (bessel(beta * Math.sqrt(1 - r * r)) / bessel(beta));
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
}
function polyBlep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
function push(b, w, x) { b[w | 0] = x; b[(w + TAPS) | 0] = x; }
function fir(h, b, w) { const base = (w - 1 + TAPS) | 0; let y = 0; for (let k = 0; k < TAPS; k++) y += h[k] * b[base - k]; return y; }
`;

export const vcoKernel = dsp({
  prelude: PRELUDE,
  state: () => ({
    ready: false,
    fir: new Float64Array(191),
    phase: 0,
    trap: 0,
    w: 0,
    saw: new Float64Array(382),
    sqr: new Float64Array(382),
    tri: new Float64Array(382),
    sin: new Float64Array(25),
    sinW: 0,
  }),
  sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
    if (!s.ready) {
      makeFir(s.fir, fs);
      s.ready = true;
    }
    const base = params.frequency * Math.pow(2, params.fine / 1200);
    const oct = inputs.voct + inputs.fm * (params.fm * 2);
    let f = base * Math.pow(2, oct);
    if (f > fs * 0.45) f = fs * 0.45;
    const dt = f / fs;
    let pw = params.pw + inputs.pwm * 0.4;
    pw = pw < 0.05 ? 0.05 : pw > 0.95 ? 0.95 : pw;
    let ph = s.phase;
    s.sin[s.sinW | 0] = Math.sin(6.283185307179586 * ph);
    s.sinW = s.sinW + 1 > SIN_DELAY ? 0 : s.sinW + 1;
    outputs.sin = s.sin[s.sinW | 0];
    const dto = dt / OS;
    const leak = Math.pow(0.9995, 1 / OS);
    for (let j = 0; j < OS; j++) {
      if (params.sawOn > 0) push(s.saw, s.w, 2 * ph - 1 - polyBlep(ph, dto));
      if (params.sqrOn > 0) {
        let sq = ph < pw ? 1 : -1;
        sq += polyBlep(ph, dto);
        let t2 = ph - pw;
        if (t2 < 0) t2 += 1;
        sq -= polyBlep(t2, dto);
        push(s.sqr, s.w, sq);
      }
      if (params.triOn > 0) {
        let s5 = ph < 0.5 ? 1 : -1;
        s5 += polyBlep(ph, dto);
        let t3 = ph - 0.5;
        if (t3 < 0) t3 += 1;
        s5 -= polyBlep(t3, dto);
        s.trap = s.trap * leak + 4 * dto * s5;
        push(s.tri, s.w, s.trap);
      }
      s.w = s.w + 1 === TAPS ? 0 : s.w + 1;
      ph += dto;
      if (ph >= 1) ph -= 1;
    }
    outputs.saw = params.sawOn > 0 ? fir(s.fir, s.saw, s.w) : 0;
    outputs.sqr = params.sqrOn > 0 ? fir(s.fir, s.sqr, s.w) : 0;
    outputs.tri = params.triOn > 0 ? fir(s.fir, s.tri, s.w) : 0;
    s.phase = ph;
  },
});

export const DspVco = defineModule({
  type: "dsp-vco",
  title: "VCO",
  params: {
    frequency: param.number({ label: "Frequency", default: 261.6255653005986, min: 16.35, max: 4186, unit: "Hz", scale: "log" }),
    fine: param.number({ label: "Fine", default: 0, min: -100, max: 100, unit: "cent" }),
    fm: param.number({ label: "FM", default: 0.15, min: 0, max: 1 }),
    pw: param.number({ label: "PW", default: 0.5, min: 0.05, max: 0.95 }),
    sawOn: param.toggle({ default: true }),
    sqrOn: param.toggle({ default: true }),
    triOn: param.toggle({ default: true }),
  },
  jacks: {
    voct: jack.controlIn({ kind: "pitch", voices: true }),
    fm: jack.controlIn({ voices: true }),
    pwm: jack.controlIn({ voices: true }),
    sin: jack.audioOut({ voices: true }),
    tri: jack.audioOut({ voices: true }),
    saw: jack.audioOut({ voices: true }),
    sqr: jack.audioOut({ voices: true }),
  },
  dsp: vcoKernel,
});
