// The room around it and the volume: four delay lines feeding each other, one knob for both length and amount, and a soft ceiling.
import { defineModule, dsp, jack, param } from "@audiorective/core";
declare function tap(b: Float32Array, w: number, d: number): number;
declare function put(b: Float32Array, w: number, x: number): void;

export const Space = defineModule({
  type: "space",
  title: "Space",
  params: {
    space: param.number({ label: "Space", default: 0.45, min: 0, max: 1 }),
    volume: param.number({ label: "Volume", default: 0.6, min: 0, max: 1 }),
  },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    prelude: `
function tap(b, w, d) { const i = Math.floor(d), f = d - i, k = (w - i) | 0; const x = b[k & 16383], y = b[(k - 1) & 16383]; return x + (y - x) * f; }
function put(b, w, x) { b[w & 16383] = x; }
`,
    state: () => ({
      w: 0,
      ph: 0,
      p1: new Float32Array(16384),
      p2: new Float32Array(16384),
      a: new Float32Array(16384),
      b: new Float32Array(16384),
      c: new Float32Array(16384),
      d: new Float32Array(16384),
      la: 0,
      lb: 0,
      lc: 0,
      ld: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      const q = Math.min(fs, 96000) / 48000;
      const w = s.w;
      const g = params.space;
      // diffusers: a hit becomes a short smear before it enters the loop
      const d1 = tap(s.p1, w, 227 * q);
      const x1 = inputs.left - 0.6 * d1;
      put(s.p1, w, x1);
      const inL = d1 + 0.6 * x1;
      const d2 = tap(s.p2, w, 341 * q);
      const x2 = inputs.right - 0.6 * d2;
      put(s.p2, w, x2);
      const inR = d2 + 0.6 * x2;
      s.ph += 0.37 / fs;
      if (s.ph >= 1) s.ph -= 1;
      const m = 14 * q * Math.sin(6.283185307179586 * s.ph);
      const a = tap(s.a, w, 2111 * q + m);
      const b = tap(s.b, w, 2689 * q - m);
      const c = tap(s.c, w, 3251 * q);
      const d = tap(s.d, w, 3677 * q);
      s.la += 0.45 * (a - s.la);
      s.lb += 0.45 * (b - s.lb);
      s.lc += 0.45 * (c - s.lc);
      s.ld += 0.45 * (d - s.ld);
      const k = 0.5 * (0.7 + 0.28 * g);
      put(s.a, w, inL + k * (s.la + s.lb + s.lc + s.ld));
      put(s.b, w, inR + k * (s.la - s.lb + s.lc - s.ld));
      put(s.c, w, k * (s.la + s.lb - s.lc - s.ld));
      put(s.d, w, k * (s.la - s.lb - s.lc + s.ld));
      s.w = (w + 1) & 16383;
      const wet = 0.7 * g;
      const v = 1.4 * params.volume * params.volume;
      outputs.outLeft = Math.tanh(v * (inputs.left * (1 - 0.4 * g) + wet * (a + c)));
      outputs.outRight = Math.tanh(v * (inputs.right * (1 - 0.4 * g) + wet * (b + d)));
    },
  }),
});
