import { dirname } from "node:path";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";
// The end-to-end test of `beatThisAnalyzer` (`@audiorective/analysis/beats`) needs a model file: download beat_this_small0.onnx from huggingface.co/openmirlab/beat-this-onnx (pinned revision and sha256 in docs/analysis.md); BEAT_THIS_MODEL is its absolute path.
const model = process.env.BEAT_THIS_MODEL ?? "";
// The end-to-end test of `ddcOnsetsAnalyzer` needs ddc.onnx from huggingface.co/openmirlab/ddc-onset-onnx (pinned revision and sha256 in docs/analysis.md); DDC_MODEL is its absolute path.
const ddc = process.env.DDC_MODEL ?? "";
// The end-to-end test of `efficientAtAnalyzer` needs efficientat-mn04.onnx from huggingface.co/openmirlab/efficientat-onnx (pinned revision and sha256 in docs/analysis.md); EFFICIENTAT_MODEL is its absolute path.
const efficientat = process.env.EFFICIENTAT_MODEL ?? "";
// The end-to-end test of `lvChordiaAnalyzer` needs lv_chordia.onnx from huggingface.co/openmirlab/lv-chordia-onnx (pinned revision and sha256 in docs/analysis.md); LV_MODEL is its absolute path.
const lv = process.env.LV_MODEL ?? "";
// The end-to-end test of the madmom analyzers needs the ten files of huggingface.co/openmirlab/madmom-onnx (pinned revision in docs/analysis.md) in one directory: they are madmom's own weights (CC BY-NC-SA 4.0) and are not in this repository. MADMOM_MODELS is that directory's absolute path.
const madmom = process.env.MADMOM_MODELS ?? "";

export default defineConfig({
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  define: {
    __BEAT_THIS_MODEL__: JSON.stringify(model),
    __DDC_MODEL__: JSON.stringify(ddc),
    __EFFICIENTAT_MODEL__: JSON.stringify(efficientat),
    __LV_MODEL__: JSON.stringify(lv),
    __MADMOM_MODELS__: JSON.stringify(madmom),
  },
  server: {
    fs: {
      allow: [
        ".",
        "../..",
        ...(model ? [dirname(model)] : []),
        ...(ddc ? [dirname(ddc)] : []),
        ...(efficientat ? [dirname(efficientat)] : []),
        ...(lv ? [dirname(lv)] : []),
        ...(madmom ? [madmom] : []),
      ],
    },
  },
  test: {
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { args: chromiumArgs, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
