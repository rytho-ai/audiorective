// BiquadFilterNode as a dsp() module, after the formulas of the Web Audio specification.
import { defineModule, dsp, jack, param } from "@audiorective/core";
export default defineModule({
  type: "biquad",
  title: "Filter",
  params: {
    type: param.choice({ default: "lowpass", choices: ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"] }),
    frequency: param.number({ default: 350, min: 0, max: 192000, unit: "Hz" }),
    Q: param.number({ default: 1, min: -1000, max: 1000 }),
    gain: param.number({ default: 0, min: -1000, max: 1000, unit: "dB" }),
  },
  jacks: { in: jack.audioIn(), octaves: jack.controlIn({ moves: "frequency", depth: { octaves: 1 } }), out: jack.audioOut() },
  dsp: dsp({
    state: () => ({ f: -1, q: 0, g: 0, t: -1, b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, x1: 0, x2: 0, y1: 0, y2: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const t = params.type;
      if (params.frequency !== s.f || params.Q !== s.q || params.gain !== s.g || t !== s.t) {
        s.f = params.frequency;
        s.q = params.Q;
        s.g = params.gain;
        s.t = t;
        const n = Math.max(0, Math.min(1, (2 * s.f) / sampleRate)),
          w = Math.PI * n,
          cos = Math.cos(w),
          sin = Math.sin(w),
          A = Math.pow(10, s.g / 40);
        let b0 = 1,
          b1 = 0,
          b2 = 0,
          a0 = 1,
          a1 = 0,
          a2 = 0;
        if (t < 1.5) {
          const al = sin / (2 * Math.pow(10, s.q / 20));
          if (t < 0.5) {
            if (n >= 1) b0 = 1;
            else if (n <= 0) b0 = 0;
            else {
              b1 = 1 - cos;
              b0 = b1 / 2;
              b2 = b0;
              a0 = 1 + al;
              a1 = -2 * cos;
              a2 = 1 - al;
            }
          } else if (n >= 1) b0 = 0;
          else if (n > 0) {
            b0 = (1 + cos) / 2;
            b1 = -1 - cos;
            b2 = b0;
            a0 = 1 + al;
            a1 = -2 * cos;
            a2 = 1 - al;
          }
        } else if (t > 2.5 && t < 4.5) {
          const r = (sin / 2) * Math.SQRT2 * 2 * Math.sqrt(A),
            low = t < 3.5;
          if (n >= 1) b0 = low ? A * A : 1;
          else if (n <= 0) b0 = low ? 1 : A * A;
          else if (low) {
            b0 = A * (A + 1 - (A - 1) * cos + r);
            b1 = 2 * A * (A - 1 - (A + 1) * cos);
            b2 = A * (A + 1 - (A - 1) * cos - r);
            a0 = A + 1 + (A - 1) * cos + r;
            a1 = -2 * (A - 1 + (A + 1) * cos);
            a2 = A + 1 + (A - 1) * cos - r;
          } else {
            b0 = A * (A + 1 + (A - 1) * cos + r);
            b1 = -2 * A * (A - 1 + (A + 1) * cos);
            b2 = A * (A + 1 + (A - 1) * cos - r);
            a0 = A + 1 - (A - 1) * cos + r;
            a1 = 2 * (A - 1 - (A + 1) * cos);
            a2 = A + 1 - (A - 1) * cos - r;
          }
        } else {
          const q = Math.max(0, s.q),
            edge = n <= 0 || n >= 1,
            al = q > 0 ? sin / (2 * q) : 0;
          if (t < 2.5) {
            if (edge) b0 = 0;
            else if (q > 0) {
              b0 = al;
              b2 = -al;
              a0 = 1 + al;
              a1 = -2 * cos;
              a2 = 1 - al;
            }
          } else if (t < 5.5) {
            if (!edge) {
              if (q > 0) {
                b0 = 1 + al * A;
                b1 = -2 * cos;
                b2 = 1 - al * A;
                a0 = 1 + al / A;
                a1 = b1;
                a2 = 1 - al / A;
              } else b0 = A * A;
            }
          } else if (t < 6.5) {
            if (!edge) {
              if (q > 0) {
                b1 = -2 * cos;
                b2 = 1;
                a0 = 1 + al;
                a1 = b1;
                a2 = 1 - al;
              } else b0 = 0;
            }
          } else if (!edge) {
            if (q > 0) {
              b0 = 1 - al;
              b1 = -2 * cos;
              b2 = 1 + al;
              a0 = 1 + al;
              a1 = b1;
              a2 = 1 - al;
            } else b0 = -1;
          }
        }
        s.b0 = b0 / a0;
        s.b1 = b1 / a0;
        s.b2 = b2 / a0;
        s.a1 = a1 / a0;
        s.a2 = a2 / a0;
      }
      const x = inputs.in;
      const y = s.b0 * x + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2;
      s.x2 = s.x1;
      s.x1 = x;
      s.y2 = s.y1;
      s.y1 = Math.fround(y); // Chromium keeps its output in single precision
      outputs.out = y;
    },
  }),
});
