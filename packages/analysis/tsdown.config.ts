import { defineConfig } from "tsdown";
export default defineConfig({
  entry: {
    index: "src/index.ts",
    onsets: "src/onsets.ts",
    beats: "src/beats.ts",
    key: "src/key.ts",
    loudness: "src/loudness.ts",
    tags: "src/tags.ts",
    chords: "src/chords.ts",
    pitch: "src/pitch.ts",
    live: "src/live.ts",
    dsp: "src/dsp.ts",
  },
  format: "esm",
  // Neutral, not the default node platform: the Soxr loader (Emscripten output, vendored unchanged) has `require("fs")` branches for Node that the browser never takes, and the node
  // platform would turn them into an `import` of `node:module` that a browser bundler cannot resolve. Its two unresolved requires are expected, so the warning is dropped.
  platform: "neutral",
  inputOptions: {
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT" && String(log.message).includes("soxr-factory.mjs")) return;
      handler(level, log);
    },
  },
  dts: true,
  // `/chords` resolves the Soxr resampler (an LGPL-2.1-or-later wasm) beside its own entry, at the same relative path the source tree has, and the notices travel with it.
  // The vendored entry names the same wasm as its own default (`./assets/soxr.wasm`, which `lvChordiaAnalyzer` never uses because it always passes its own URL), and a bundler that
  // sees that path warns when the file is missing, so the wasm is also there; a bundler that emits assets gives both paths one hashed file (same content).
  copy: [
    ...["soxr.wasm", "COPYING.LESSER", "LICENSE.soxr", "LICENSE.wrapper", "DEPENDENCY.txt"].map((file) => ({
      from: `src/vendor/openmirlab/lv-chordia/assets/${file}`,
      to: `dist/vendor/openmirlab/lv-chordia/assets/${file}`,
    })),
    { from: "src/vendor/openmirlab/lv-chordia/assets/soxr.wasm", to: "dist/assets/soxr.wasm" },
    // The bundled madmom source (BSD-2-Clause with MIT parts) travels with its notices; the CC BY-NC-SA weights it downloads are not part of the package.
    ...["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"].map((file) => ({
      from: `src/vendor/openmirlab/madmom/${file}`,
      to: `dist/vendor/openmirlab/madmom/${file}`,
    })),
  ],
});
