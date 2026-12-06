import { SPECS } from "../modules/specs";
import type { CableData, PatchData } from "../patch/patch";
import { MAX_VOICES } from "./signal";

/**
 * How many voices each module computes (its `activeVoices`), from the patch alone. Every module is built with `MAX_VOICES` channels on its voices jacks; this says
 * how many of them are live, so a purely mono chain stays one voice (its voices jacks would otherwise copy a mono cable to all eight).
 *  - MIDI·CV has as many as its Voices knob says.
 *  - A module whose voices jacks are cabled to a voices output has as many as the widest of those cables: the voices of the module the cable leaves.
 *  - Every other module is mono.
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

/** the number of voices a cable carries (1 for a cable that leaves a mono jack) */
export function cableVoices(c: CableData, patch: Readonly<Pick<PatchData, "modules">>, voices: ReadonlyMap<string, number>): number {
  const t = patch.modules.find((m) => m.id === c.from.module)?.type;
  if (!t || !SPECS[t].jacks.find((j) => j.id === c.from.jack && j.dir === "out")?.voices) return 1;
  return voices.get(c.from.module) ?? 1;
}
