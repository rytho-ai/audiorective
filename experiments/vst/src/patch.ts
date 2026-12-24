// The synth: one list of modules and cables. The browser builds it with audiorective; gen.mjs turns the same list into C.
import { VoiceMix, defineGraph, defineModule, jack, param } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca } from "@audiorective/synth";
import { vcfKernel } from "../../../apps/skiff-rack/src/engine/kernels";
import { DspVco } from "./vco";

const num = (label: string, min: number, max: number, def: number, unit?: string, scale?: "log") =>
  param.number({ label, min, max, default: def, ...(unit ? { unit: unit as never } : {}), ...(scale ? { scale } : {}) });
/** The filter of apps/skiff-rack: its kernel, unchanged. */
export const Vcf = defineModule({
  type: "vcf",
  title: "VCF",
  params: {
    cutoff: num("Cutoff", 60, 12000, 1100, "Hz", "log"),
    reso: num("Reso", 0.5, 22, 6),
    drive: num("Drive", 0, 2, 1),
    cvamt: num("Env amount", 0, 1, 0.5),
  },
  jacks: {
    in: jack.audioIn({ voices: true }),
    cutoff: jack.controlIn({ voices: true }),
    reso: jack.controlIn({ moves: "reso", depth: 5, voices: true }),
    lp: jack.audioOut({ voices: true }),
    bp: jack.audioOut({ voices: true }),
    hp: jack.audioOut({ voices: true }),
  },
  dsp: vcfKernel,
});

export const patch = {
  voices: 8,
  modules: { vco: DspVco, env: Env, vcf: Vcf, vca: Vca, vel: Vca },
  set: {
    vco: { sqrOn: false, triOn: false },
    env: { attack: 0.005, decay: 0.3, sustain: 0.6, release: 0.3 },
    vcf: { cutoff: 900, reso: 2, drive: 0.7, cvamt: 0.6 },
    vca: { level: 0, cv: 1 },
    vel: { level: 0, cv: 1 },
  } as Record<string, Record<string, number | boolean>>,
  mix: { level: 0.25 },
  cables: [
    ["keys.pitch", "vco.voct"],
    ["keys.gate", "env.gate"],
    ["vco.saw", "vcf.in"],
    ["env.env", "vcf.cutoff"],
    ["vcf.lp", "vca.in"],
    ["env.env", "vca.cv"],
    ["vca.out", "vel.in"],
    ["keys.velocity", "vel.cv"],
    ["vel.out", "mix.in"],
  ] as [string, string][],
  /** What the DAW shows as parameters. */
  knobs: ["vcf.cutoff", "vcf.reso", "vcf.drive", "vcf.cvamt", "env.attack", "env.decay", "env.sustain", "env.release", "vco.fine", "mix.level"],
};

export async function buildInBrowser(context: BaseAudioContext) {
  const types = { keys: MidiToCv, ...patch.modules, mix: VoiceMix } as Record<string, any>;
  const m: Record<string, any> = {};
  for (const T of new Set(Object.values(types))) await T.load(context);
  for (const [k, T] of Object.entries(types)) m[k] = new T(context, { voices: patch.voices, params: k === "mix" ? patch.mix : patch.set[k] });
  const at = (s: string) => {
    const [a, b] = s.split(".") as [string, string];
    return m[a].jacks[b];
  };
  const graph = defineGraph(() => [...patch.cables.map(([a, b]) => [at(a), at(b)]), [m.mix, context.destination]] as never, { context });
  if (graph.refused.value.length) throw new Error(graph.refused.value[0]!.message);
  for (const x of Object.values(m)) await x.settled();
  return m;
}
