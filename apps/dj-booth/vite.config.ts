import { defineConfig } from "vite";
import { ortWasm } from "./vite-ort.mjs";

export default defineConfig({
  // relative asset URLs, so the build also runs under a subpath such as /showroom/apps/dj-booth/
  base: "./",
  plugins: [ortWasm()],
  // several wasm threads for the beat analyser need cross-origin isolation (docs/analysis.md, "Host the ONNX Runtime files")
  server: { headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } },
  // the beat worker imports onnxruntime-web, which splits into chunks: a module worker handles that
  worker: { format: "es", plugins: () => [ortWasm()] },
});
