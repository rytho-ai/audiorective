import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
        const made = await buildPlugin({ entry, installer: pass === "incremental", formats: ["au"], workDir: join(dir, "work"), outDir });
        if (pass === "incremental") {
          const pkg = join(outDir, "Beep-0.0.1-macOS.pkg");
          expect(made).toContain(pkg);
          const expanded = join(dir, "expanded");
          execFileSync("pkgutil", ["--expand-full", pkg, expanded]);
          expect(await readFile(join(expanded, "Distribution"), "utf8")).toContain("com.example.beep.installer");
          const payload = join(expanded, "instruments.pkg", "Payload");
          expect(await readdir(payload)).toEqual(["Components"]);
          const notices = "Beep.component/Contents/Resources/LICENSES.txt";
          expect(await readFile(join(payload, "Components", notices))).toEqual(await readFile(join(outDir, notices)));
        } else expect(made.some((file) => file.endsWith(".pkg"))).toBe(false);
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
