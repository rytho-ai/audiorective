import { createCatalog, defineModule, jack, param } from "@audiorective/core";

/** A constant source: out = level. */
export const Src = defineModule({
  type: "src",
  title: "Source",
  params: { level: param.number({ default: 0.5, min: 0, max: 1 }) },
  jacks: { out: jack.audioOut() },
  build: ({ context, signals, jacks }) => {
    const tone = new ConstantSourceNode(context, { offset: 1 });
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    tone.connect(gain).connect(jacks.out);
    tone.start();
    return { dispose: () => tone.stop() };
  },
});

/** out = in x gain, with a control input that adds to the gain and a voices pair. */
export const Amp = defineModule({
  type: "amp",
  title: "Amp",
  params: {
    gain: param.number({ default: 1, min: 0, max: 4 }),
    mode: param.choice({ default: "linear", choices: ["linear", "soft"] }),
    on: param.toggle({ default: true }),
  },
  jacks: {
    in: jack.audioIn(),
    cv: jack.controlIn({ moves: "gain" }),
    out: jack.audioOut(),
    vin: jack.audioIn({ voices: true }),
    vout: jack.audioOut({ voices: true }),
  },
  build: ({ context, signals, jacks }) => {
    const g = new GainNode(context, { gain: 0 });
    signals.gain.connect(g.gain);
    jacks.in.connect(g).connect(jacks.out);
    jacks.vin.connect(jacks.vout);
  },
});

/** Every path in -> out holds a delay, so a feedback loop through it is legal. */
export const Dly = defineModule({
  type: "dly",
  title: "Delay",
  params: { feedback: param.number({ default: 0.3, min: 0, max: 0.9 }) },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  paths: [{ from: "in", to: "out", delays: true }],
  build: ({ context, jacks }) => {
    const delay = new DelayNode(context, { delayTime: 0.01 });
    jacks.in.connect(delay).connect(jacks.out);
  },
});

export const catalog = createCatalog([Src, Amp, Dly]);
