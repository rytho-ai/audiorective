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
  copy: ["soxr.wasm", "COPYING.LESSER", "LICENSE.soxr", "LICENSE.wrapper", "DEPENDENCY.txt"].map((file) => ({
    from: `src/vendor/openmirlab/lv-chordia/assets/${file}`,
    to: `dist/vendor/openmirlab/lv-chordia/assets/${file}`,
  })),
});
