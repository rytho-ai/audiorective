import { CABLE_COLORS, emptyPatch, type PatchData } from "./patch";
import { defaultValues } from "../modules/specs";

// colour indices of the design canvas's default cables (gen.py PATCH)
const DESIGN_COLORS = [0, 1, 2, 3, 2, 4, 5, 0, 0];

/** The patch of the mockup: the sequencer plays the oscillator through the filter and VCA into echo and the output. */
export function defaultPatch(): PatchData {
  const p = emptyPatch("Bass line");
  const types = ["seq", "vco", "vcf", "env", "vca", "echo", "out"] as const;
  p.modules = types.map((t, i) => ({ id: `m${i + 1}`, type: t, row: 0, slot: i, values: defaultValues(t) }));
  const [seq, vco, vcf, env, vca, echo, out] = p.modules.map((m) => m.id) as [string, string, string, string, string, string, string];
  const wires: [string, string, string, string][] = [
    [seq, "cv", vco, "voct"],
    [seq, "gate", env, "gate"],
    [env, "env", vca, "cv"],
    [vco, "saw", vcf, "in"],
    [env, "env", vcf, "cutoff"],
    [vcf, "lp", vca, "in"],
    [vca, "out", echo, "in"],
    [echo, "outl", out, "l"],
    [echo, "outr", out, "r"],
  ];
  p.cables = wires.map(([a, ja, b, jb], i) => ({
    id: `c${i + 1}`,
    from: { module: a, jack: ja },
    to: { module: b, jack: jb },
    color: CABLE_COLORS[DESIGN_COLORS[i]!]!,
  }));
  return p;
}
