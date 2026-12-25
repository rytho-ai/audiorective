import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildPlugin } from "../src/build/index";

const page = (import_: string) => ({
  "page.html": `<head><link rel="icon" href="./tab.png" /></head><body><script type="module" src="./page.js"></script></body>`,
  "page.js": import_,
});
const plugin = (name: string, window = false) => `
import { definePlugin } from ${JSON.stringify(join(import.meta.dirname, "../src/index.ts"))};
import filtered from ${JSON.stringify(join(import.meta.dirname, "fixtures/filtered.ts"))};
export default { ...filtered, name: ${JSON.stringify(name)}${window ? ', window: { page: "page.html", width: 10, height: 10 }' : ""} };
void definePlugin;
`;

// Compilers are stood in for by programs that only make the files a build ends with: what is tested is what the build puts beside them.
describe("the licenses a build hands on", () => {
  let dir = "";
  const write = async (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(dir, name, ".."), { recursive: true });
      await writeFile(join(dir, name), text);
    }
  };
  const build = (entry: string, formats: ("clap" | "vst3" | "webclap")[], out: string) =>
    buildPlugin({ entry: join(dir, entry), formats, outDir: join(dir, out), workDir: join(dir, "work") });
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "audiorective-licenses-"));
    const index = await readFile(join(import.meta.dirname, "../src/build/index.ts"), "utf8");
    for (const [, name, commit] of index.matchAll(/^ {2}"?([\w-]+)"?: \["[\w/-]+", "([0-9a-f]{40})"/gm))
      await write({ [`sdks/${name}/LICENSE`]: `the license of ${name}`, [`sdks/${name}/.${commit}`]: "" });
    await write({
      // cmake -S … -B <folder> -DNAME=<name> …, then cmake --build <folder>
      "bin/cmake": `#!/bin/sh
if [ "$1" = --build ]; then
  mkdir -p "$2/out/$(cat "$2/name").vst3/Contents" && echo "$(cat "$2/name")" > "$2/out/$(cat "$2/name").clap"
else
  mkdir -p "$4"
  for a in "$@"; do case "$a" in -DNAME=*) printf %s "\${a#-DNAME=}" > "$4/name";; esac; done
fi
`,
      "node_modules/drawn/package.json": `{ "name": "drawn", "version": "1.2.3", "main": "index.js" }`,
      "node_modules/drawn/index.js": "export const drawn = 1;",
      "node_modules/drawn/LICENSE": "the license of drawn",
      "node_modules/bare/package.json": `{ "name": "bare", "version": "2.0.0", "license": "ISC", "main": "index.js" }`,
      "node_modules/bare/index.js": "export const bare = 1;",
      "one.ts": plugin("One"),
      "two.ts": plugin("Another"),
      "windowed.ts": plugin("Windowed", true),
      ...page(`import { drawn } from "drawn"; import { bare } from "bare"; import "./page.css"; console.log(drawn, bare);`),
      "page.css": `@font-face { font-family: Round; src: url("./round-500.woff2") }`,
      "round-500.woff2": "a font",
      "round-LICENSE.txt": "the license of round",
      "square-LICENSE.txt": "the license of a font the page does not use",
    });
    await chmod(join(dir, "bin/cmake"), 0o755);
    vi.stubEnv("PATH", `${join(dir, "bin")}:${process.env.PATH}`);
    vi.stubEnv("AUDIORECTIVE_ZIG", "true");
    vi.stubEnv("AUDIORECTIVE_PLUGIN_SDKS", join(dir, "sdks"));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("are in a WebCLAP, with those of the C library in it", async () => {
    await build("one.ts", ["webclap"], "web");
    const text = await readFile(join(dir, "web/One.wclap/LICENSES.txt"), "utf8");
    for (const part of [
      "MIT License",
      "the license of clap",
      "2011 Google Inc.",
      "1993 by Sun Microsystems",
      "Rich Felker",
      "Zig contributors",
      "Nuxi",
    ])
      expect(text).toContain(part);
    expect(text).not.toContain("the license of vst3sdk");
  });
  it.skipIf(process.platform !== "linux")("are inside a VST3 and beside a .clap, with those of the packages and fonts in the window", async () => {
    await build("windowed.ts", ["vst3", "clap"], "desktop");
    const inside = await readFile(join(dir, "desktop/Windowed.vst3/Contents/Resources/LICENSES.txt"), "utf8");
    for (const part of ["the license of clap", "the license of clap-wrapper", "the license of vst3sdk", "drawn 1.2.3\n\nthe license of drawn"])
      expect(inside).toContain(part);
    expect(inside).toMatch(/bare 2\.0\.0\n\nNo license file; its package\.json says: "ISC"/);
    expect(inside).toContain("round\n\nthe license of round");
    expect(inside).not.toContain("does not use");
    expect(inside).not.toContain("Rich Felker");
    expect(await readFile(join(dir, "desktop/Windowed.clap.LICENSES.txt"), "utf8")).toBe(inside);
  });
  it.skipIf(process.platform !== "linux")("go with the plugin that was asked for, also after it got another name", async () => {
    // the same id, so the same folder of compiled files
    await build("one.ts", ["clap"], "first");
    await build("two.ts", ["clap"], "second");
    expect((await readdir(join(dir, "second"))).sort()).toEqual(["Another.clap", "Another.clap.LICENSES.txt"]);
    expect(await readFile(join(dir, "second/Another.clap"), "utf8")).toBe("Another\n");
    await build("one.ts", ["clap"], "third");
    expect((await readdir(join(dir, "third"))).sort()).toEqual(["One.clap", "One.clap.LICENSES.txt"]);
  });
});
