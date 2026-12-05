import { defineConfig } from "tsdown";
export default defineConfig({
  entry: {
    index: "src/index.ts",
    onsets: "src/onsets.ts",
    beats: "src/beats.ts",
    key: "src/key.ts",
    loudness: "src/loudness.ts",
    tags: "src/tags.ts",
    live: "src/live.ts",
    dsp: "src/dsp.ts",
  },
  format: "esm",
  dts: true,
});
