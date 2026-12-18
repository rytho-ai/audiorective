import { defineConfig } from "vite";
import { ortWasm } from "./vite-ort.mjs";

export default defineConfig({
  // relative asset URLs, so the build also runs under a subpath such as /showroom/apps/daw-studio/
  base: "./",
  plugins: [ortWasm()],
  // the beat worker imports onnxruntime-web, which splits into chunks: a module worker handles that, the default iife format does not
  worker: { format: "es", plugins: () => [ortWasm()] },
});
