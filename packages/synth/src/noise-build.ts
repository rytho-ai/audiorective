import type { ModuleBuildEnv, ModuleBuilt, JackSpec, NumberParamSpec } from "@audiorective/core";

/* Filters that turn white noise into pink and brown. Gains are measured so all three have the RMS of the white noise. */
const PINK = { b: [0.049922035, -0.095993537, 0.050612699, -0.004408786], a: [1, -2.494956002, 2.017265875, -0.5221894], gain: 11.3 };
const BROWN = { b: [0.02], a: [1, -0.98], gain: 9.78 };

/** mulberry32 over a hash of the seed text */
function seeded(seed: string) {
  let h = 2166136261;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Two seconds of white noise, looped, seeded by the module's id: the same patch makes the same noise every time (a saved patch renders identically) and two
 * Noise modules differ. `level` scales both outputs; `colour` crossfades the `pink` jack from pink (0) to brown (1).
 */
export function buildNoise({
  context: ctx,
  id,
  jacks,
  signals,
}: ModuleBuildEnv<Record<"level" | "colour", NumberParamSpec>, Record<"white" | "pink", JackSpec>>): ModuleBuilt {
  const buf = new AudioBuffer({ length: Math.round(ctx.sampleRate * 2), sampleRate: ctx.sampleRate });
  const d = buf.getChannelData(0);
  const rand = seeded(id ?? "");
  for (let k = 0; k < d.length; k++) d[k] = rand() * 2 - 1;
  const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true });
  const level = new GainNode(ctx, { gain: 0 });
  signals.level.connect(level.gain);
  const pink = new IIRFilterNode(ctx, { feedforward: PINK.b, feedback: PINK.a });
  const brown = new IIRFilterNode(ctx, { feedforward: BROWN.b, feedback: BROWN.a });
  const pinkCal = new GainNode(ctx, { gain: PINK.gain }),
    brownCal = new GainNode(ctx, { gain: BROWN.gain });
  const one = new ConstantSourceNode(ctx, { offset: 1 });
  const colourInv = new GainNode(ctx, { gain: -1 });
  const pinkG = new GainNode(ctx, { gain: 0 }),
    brownG = new GainNode(ctx, { gain: 0 });
  src.connect(level);
  level.connect(jacks.white);
  level.connect(pink).connect(pinkCal).connect(pinkG).connect(jacks.pink);
  level.connect(brown).connect(brownCal).connect(brownG).connect(jacks.pink);
  signals.colour.connect(brownG.gain);
  signals.colour.connect(colourInv).connect(pinkG.gain);
  one.connect(pinkG.gain);
  const nodes: AudioScheduledSourceNode[] = [src, one];
  for (const n of nodes) n.start();
  return {
    dispose: () => {
      for (const n of nodes) {
        n.stop();
        n.disconnect();
      }
    },
  };
}
