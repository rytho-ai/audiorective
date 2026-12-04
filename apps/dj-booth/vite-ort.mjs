// Vite plugin shared by vite.config.ts and the smoke server. The beat worker imports onnxruntime-web's wasm file and its loader script as URLs
// (`import wasm from "ort-asset:wasm"`, `"ort-asset:loader"`): in dev they are served from the package, in a build they are emitted as
// hashed assets, and Vite writes the URL relative to the worker under `--base ./`, so the app works from any subpath.
// (The package's `exports` do not expose its dist folder, so the files are found next to the entry node resolves.)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

const PREFIX = "ort-asset:";
const FILES = { wasm: "ort-wasm-simd-threaded.wasm", loader: "ort-wasm-simd-threaded.mjs" };

export function ortWasm() {
  const dist = dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
  let building = false;
  return {
    name: "studio-ort-assets",
    config: () => ({ optimizeDeps: { exclude: ["onnxruntime-web"] } }),
    configResolved: (config) => void (building = config.command === "build"),
    resolveId: (id) => (id.startsWith(PREFIX) ? `\0${id}` : undefined),
    load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return undefined;
      const file = join(dist, FILES[id.slice(PREFIX.length + 1)]);
      if (!building) return `export default ${JSON.stringify(`/@fs${file}`)};`;
      const ref = this.emitFile({ type: "asset", name: basename(file), source: readFileSync(file) });
      return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  };
}
