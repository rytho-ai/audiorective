import { SPECS } from "../modules/specs";
import type { CableData, PatchData } from "../patch/patch";
import { MAX_VOICES } from "./signal";

/**
 * How many voices each module computes, from the patch alone.
 *  - MIDI·CV has as many as its Voices knob says.
 *  - A module with polyphonic inputs (VCO, VCF, ENV, VCA) has as many as the widest cable on any of them: the voices of the module the cable leaves.
 *  - Every other module is mono (it sums the voices that reach it).
 * A cable carries the voices of the output it leaves, so a cable is polyphonic exactly when this number is above 1 for its source module and
 * its source jack carries voices at all (`JackDef.voices`).
 * The rule is a fixed point (a loop through an ECHO can feed voices back); voices only ever grow, so it settles within a few passes.
 */
export function computeVoices(patch: Readonly<Pick<PatchData, "modules" | "cables">>): Map<string, number> {
  const voices = new Map<string, number>(patch.modules.map((m) => [m.id, 1]));
  const type = new Map(patch.modules.map((m) => [m.id, m.type]));
  for (const m of patch.modules) if (m.type === "midicv") voices.set(m.id, Math.max(1, Math.min(MAX_VOICES, Math.round(m.values.voices ?? 1))));
  const carries = (id: string, jack: string, dir: "in" | "out") => {
    const t = type.get(id);
    return !!t && !!SPECS[t].jacks.find((j) => j.id === jack && j.dir === dir)?.voices;
  };
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    for (const c of patch.cables) {
      if (type.get(c.to.module) === "midicv") continue;
      if (!carries(c.to.module, c.to.jack, "in") || !carries(c.from.module, c.from.jack, "out")) continue;
      const n = voices.get(c.from.module) ?? 1;
      if (n > (voices.get(c.to.module) ?? 1)) {
        voices.set(c.to.module, n);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return voices;
}

/** the number of voices a cable carries (1 for a cable between mono jacks) */
export function cableVoices(c: CableData, patch: Readonly<Pick<PatchData, "modules">>, voices: ReadonlyMap<string, number>): number {
  const t = patch.modules.find((m) => m.id === c.from.module)?.type;
  if (!t || !SPECS[t].jacks.find((j) => j.id === c.from.jack && j.dir === "out")?.voices) return 1;
  return voices.get(c.from.module) ?? 1;
}
