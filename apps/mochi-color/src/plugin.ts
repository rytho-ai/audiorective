// The track supplies the stereo source. Keep the same parameter ranges as the browser.
import { defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
const knob = (label: string, value: number) => param.number({ label, default: value, min: 0, max: 1 });
const Tape = defineModule({
  type: "mochi_tape",
  title: "Color",
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  params: {
    warm: knob("Warmth", 0.38),
    wow: knob("Wobble", 0.18),
    air: knob("Tone", 0.54),
    hiss: knob("Hiss", 0.06),
    wear: knob("Wear", 0.14),
    mix: knob("Mix", 0.74),
    tone: param.number({ label: "Tape / Vinyl / Dust", default: 0, min: 0, max: 2, step: 1 }),
    volume: knob("Volume", 0.72),
    enabled: param.number({ label: "Enabled", default: 1, min: 0, max: 1, step: 1 }),
  },
  dsp: dsp({
    state: () => ({ tape: new Float32Array(65536), lp: new Float32Array(2), env: new Float32Array(2), w: 0, t: 0, seed: 31247 }),
    sample({ inputs, outputs, params: p, state: s, sampleRate: sr }) {
      const t = s.t;
      s.t += 1 / sr;
      const jitter = Math.sin(t * 4.83) + 0.35 * Math.sin(t * 10.7) + 0.07 * Math.sin(t * 53.5);
      const delay = Math.min(32766, (1.44 + jitter) * sr * p.wow * (p.tone === 0 ? 0.008 : p.tone === 1 ? 0.013 : 0.004));
      const m = Math.floor(delay);
      const d = delay - m;
      const cutoff = Math.min(
        0.99,
        (p.tone === 0 ? 0.72 - 0.64 * p.warm : p.tone === 1 ? 0.46 - 0.4 * p.warm : 0.28 - 0.25 * p.warm) * (0.15 + p.air * 1.8),
      );
      const drive = 1 + p.warm * (p.tone === 0 ? 5 : 3.6);
      const quant = Math.pow(2, 13 - 4 * p.warm - 5 * p.wear);
      const wear = 1 - p.wear * 0.65 * Math.pow(0.5 + 0.5 * Math.sin(13 * t + Math.sin(t * 22)), 8);
      s.seed = (s.seed * 16807) % 2147483647;
      const dust = p.tone === 1 && s.seed < 1932735 ? (s.seed / 1932735 - 0.5) * 0.18 : 0;
      for (let c = 0; c < 2; c++) {
        const x = c === 0 ? inputs.left : inputs.right;
        s.lp[c] += cutoff * (Math.tanh(x * drive) / (1 + 0.68 * (drive - 1)) - s.lp[c]);
        s.env[c] = Math.max(Math.abs(x), s.env[c] * 0.9995);
        const z = (p.tone === 2 ? Math.round(s.lp[c] * quant) / quant : s.lp[c]) * wear;
        s.seed = (s.seed * 16807) % 2147483647;
        const noise = (s.seed / 2147483647 - 0.5) * p.hiss * 0.067;
        const base = c * 32768;
        s.tape[base + s.w] = z + (dust + noise) * Math.min(1, 20 * s.env[c]);
        const wet = s.tape[base + ((s.w - m) & 32767)] * (1 - d) + s.tape[base + ((s.w - m - 1) & 32767)] * d;
        const y = p.enabled === 0 ? x : ((x + p.mix * (wet - x)) * p.volume) / 0.72;
        if (c === 0) outputs.outLeft = y;
        else outputs.outRight = y;
      }
      s.w = (s.w + 1) & 32767;
    },
  }),
});
export default definePlugin({
  kind: "effect",
  au: { manufacturer: "Ryto", subtype: "MoCo" },
  window: { page: "../editor.html", width: 860, height: 600 },
  saved: 0,
  id: "ai.rytho.audiorective.mochi-color",
  name: "Mochi Color",
  vendor: "Rytho",
  voices: 1,
  modules: { tape: Tape },
  cables: ({ input, tape, out }) => [
    [input, tape],
    [tape, out],
  ],
  params: {
    warm: "tape.warm",
    wow: "tape.wow",
    air: "tape.air",
    hiss: "tape.hiss",
    wear: "tape.wear",
    mix: "tape.mix",
    choice: "tape.tone",
    volume: "tape.volume",
    enabled: "tape.enabled",
  },
});
