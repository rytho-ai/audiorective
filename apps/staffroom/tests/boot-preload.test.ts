import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Font } from "vexflow/bravura";

// index.html asks for VexFlow's two fonts before the script that needs them has run (src/render.ts: loadFonts("Bravura", "Academico")).
// A preload for a URL VexFlow does not use is a wasted download, so the URLs here must be the ones VexFlow builds.
describe("the font preloads in index.html", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const preloaded = [...html.matchAll(/<link[^>]*rel="preload"[^>]*as="font"[^>]*href="([^"]+)"/g)].map((m) => m[1]);

  it.each(["Bravura", "Academico"])("%s is preloaded from the URL VexFlow loads it from", (name) => {
    expect(Font.getURLForFont(name)).toBeDefined();
    expect(preloaded).toContain(Font.getURLForFont(name));
  });

  it("preloads nothing else", () => {
    expect(preloaded).toHaveLength(2);
  });
});
