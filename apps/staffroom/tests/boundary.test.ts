import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");

function sources(dir: string): string[] {
  return readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) => (e.isFile() && e.name.endsWith(".ts") ? [join(SRC, dir, e.name)] : []));
}

/** Every module specifier a file imports or re-exports, however it is written. */
const FORMS = [
  /^\s*(?:import|export)\b[^"';]*?\bfrom\s*["']([^"']+)["']/gm, // import x from "m", export * from "m", multi-line lists
  /^\s*import\s*["']([^"']+)["']/gm, // import "m"
  /\b(?:import|require)\s*\(\s*["']([^"']+)["']/g, // import("m"), require("m")
];
const specifiersOf = (text: string): string[] => [...new Set(FORMS.flatMap((re) => [...text.matchAll(re)].map((m) => m[1])))];
const specifiers = (file: string): string[] => specifiersOf(readFileSync(file, "utf8"));

describe("the score/ boundary", () => {
  it("has source files to check", () => {
    expect(sources("score").length).toBeGreaterThanOrEqual(4);
  });

  it("score/ imports nothing but its own relative files", () => {
    const offenders = sources("score").flatMap((f) =>
      specifiers(f)
        .filter((s) => !s.startsWith("."))
        .map((s) => `${f.slice(SRC.length + 1)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it("score/ never reaches outside its folder", () => {
    const offenders = sources("score").flatMap((f) =>
      specifiers(f)
        .filter((s) => s.startsWith(".."))
        .map((s) => `${f.slice(SRC.length + 1)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it("binding/ reaches daw only through the project and selection entries", () => {
    const allowed = new Set(["@audiorective/daw/project", "@audiorective/daw/selection"]);
    const offenders = sources("binding").flatMap((f) =>
      specifiers(f)
        .filter((s) => !s.startsWith(".") && !allowed.has(s))
        .map((s) => `${f.slice(SRC.length + 1)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it("the detector sees the import forms it is meant to catch", () => {
    expect(specifiersOf('import { a } from "vexflow";')).toEqual(["vexflow"]);
    expect(specifiersOf('import "side-effect";')).toEqual(["side-effect"]);
    expect(specifiersOf('const m = await import("@audiorective/core");')).toEqual(["@audiorective/core"]);
    expect(specifiersOf('export * from "@audiorective/daw/project";')).toEqual(["@audiorective/daw/project"]);
    expect(specifiersOf('import {\n  a,\n  b,\n} from "vexflow";')).toEqual(["vexflow"]);
    expect(specifiersOf('required: ["clipId", "from", "to"]')).toEqual([]);
  });
});
