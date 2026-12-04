import { dirname } from "node:path";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
// The end-to-end test of `@audiorective/analysis/beat-this` needs a model file: download beat_this_small0.onnx from huggingface.co/openmirlab/beat-this-onnx (pinned revision and sha256 in docs/analysis.md); BEAT_THIS_MODEL is its absolute path.
const model = process.env.BEAT_THIS_MODEL ?? "";
// The end-to-end test of `ddcOnsetsAnalyzer` needs ddc.onnx from huggingface.co/openmirlab/ddc-onset-onnx (pinned revision and sha256 in docs/analysis.md); DDC_MODEL is its absolute path.
const ddc = process.env.DDC_MODEL ?? "";

export default defineConfig({
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  define: { __BEAT_THIS_MODEL__: JSON.stringify(model), __DDC_MODEL__: JSON.stringify(ddc) },
  server: { fs: { allow: [".", "../..", ...(model ? [dirname(model)] : []), ...(ddc ? [dirname(ddc)] : [])] } },
  test: {
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
