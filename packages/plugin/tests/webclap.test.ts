import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildPlugin } from "../src/build/index";

// Requires Zig and the pinned CLAP headers.
it.runIf(process.env.TEST_NATIVE_WEBCLAP === "1")(
  "ships the editor only while the instrument has a window",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "audiorective-webclap-"));
    try {
      const entry = join(dir, "instrument.ts");
      const fixture = JSON.stringify(join(import.meta.dirname, "fixtures/beep.ts"));
      await writeFile(join(dir, "index.html"), "<!doctype html><html><body>Instrument</body></html>");
      for (const window of [{ page: "index.html", width: 600, height: 400 }, undefined]) {
        await writeFile(entry, `import beep from ${fixture}; export default { ...beep, window: ${JSON.stringify(window)} };`);
        const [bundle] = await buildPlugin({ entry, formats: ["webclap"], workDir: join(dir, "work"), outDir: join(dir, "out") });
        const wasm = await readFile(join(bundle!, "module.wasm"));
        expect(WebAssembly.validate(new Uint8Array(wasm))).toBe(true);
        expect(wasm.includes("clap.webview/3")).toBe(!!window);
        if (window) {
          const page = await readFile(join(bundle!, "ui/index.html"), "utf8");
          expect(page).toContain('name="audiorective-webclap"');
          expect(page).toContain("Instrument");
        } else expect(await readdir(bundle!)).not.toContain("ui");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  120000,
);
