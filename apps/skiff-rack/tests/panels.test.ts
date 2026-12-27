import { expect, it } from "vitest";
import { SPECS, type ModuleType } from "../src/modules/specs";
import { panelHtml } from "../src/ui/panels";

it("every jack a patch can name is on its module's panel, and no other", () => {
  for (const type of Object.keys(SPECS) as ModuleType[]) {
    const drawn = [...panelHtml(type, "m1").matchAll(/data-j="([^"]+)"/g)].map((m) => m[1]!);
    expect(drawn.sort(), type).toEqual(SPECS[type].jacks.map((j) => j.id).sort());
  }
});
