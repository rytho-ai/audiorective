// Bundles src/ from the repo's sources and records the spec of every dsp module it defines.
import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
export const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "../..");
const src = {
  core: "core/src/index.ts",
  synth: "synth/src/index.ts",
  midi: "midi/src/index.ts",
  "midi/web": "midi/src/web.ts",
  effects: "effects/src/index.ts",
};
/** Resolves @audiorective/* to the sources of this repo; `record` keeps the spec of every dsp module. */
export const repo = (record) => ({
  name: "repo",
  setup(b) {
    b.onResolve({ filter: /^@audiorective\// }, (a) => {
      const k = a.path.slice(14);
      if (!src[k]) return;
      return { path: path.join(root, "packages", src[k]), sideEffects: true };
    });
    if (record)
      b.onLoad({ filter: /core\/src\/dsp\.ts$/ }, (a) => ({
        loader: "ts",
        contents: fs
          .readFileSync(a.path, "utf8")
          .replace(
            "const { type, kernel } = spec;",
            'const { type, kernel } = spec; if (name !== "x") (globalThis as any).__specs?.set(type, spec);',
          ),
      }));
  },
});
export async function bundle(entry, out, record) {
  await esbuild.build({
    entryPoints: [path.join(here, entry)],
    bundle: true,
    format: "esm",
    outfile: path.join(here, "build", out),
    logLevel: "error",
    plugins: [repo(record)],
  });
  return path.join(here, "build", out);
}
export async function load(entry = "src/patch.ts", out = "patch.node.mjs") {
  globalThis.__specs = new Map();
  const file = await bundle(entry, out, true);
  const mod = await import(file + "?" + Date.now());
  await esbuild.build({
    entryPoints: [path.join(root, "packages/core/src/dsp.ts")],
    bundle: true,
    format: "esm",
    outfile: path.join(here, "build/dsp.mjs"),
    logLevel: "error",
  });
  const { dspWorkletSource } = await import(path.join(here, "build/dsp.mjs"));
  return { mod, specs: globalThis.__specs, dspWorkletSource };
}
