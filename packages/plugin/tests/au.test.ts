import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildPlugin } from "../src/build/index";

// Opt in because this compiles the real wrapper and downloads the pinned SDKs.
it.runIf(process.platform === "darwin" && process.env.TEST_NATIVE_AU === "1")(
  "keeps the AU registration when rebuilding without changes",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "audiorective-au-"));
    try {
      const entry = join(dir, "instrument.ts");
      const fixture = JSON.stringify(join(import.meta.dirname, "fixtures/beep.ts"));
      await writeFile(entry, `import beep from ${fixture}; export default { ...beep, au: { manufacturer: "Ryto", subtype: "Beep" } };`);
      for (const pass of ["clean", "incremental"]) {
        const outDir = join(dir, pass);
        await buildPlugin({ entry, formats: ["au"], workDir: join(dir, "work"), outDir });
        const plist = join(outDir, "Beep.component/Contents/Info.plist");
        const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8" }));
        expect(info.AudioComponents, pass).toEqual([
          expect.objectContaining({ type: "aumu", manufacturer: "Ryto", subtype: "Beep", factoryFunction: expect.any(String) }),
        ]);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  300_000,
);
