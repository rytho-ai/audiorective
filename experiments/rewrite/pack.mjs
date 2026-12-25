// node pack.mjs <out.mjs>: compare.mjs in one file, with the converter in it
import { build } from "esbuild";
const here = import.meta.dirname;
await build({
  entryPoints: [here + "/compare.mjs"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: process.argv[2],
  logLevel: "error",
  external: ["esbuild", "playwright", "typescript"],
  alias: { KERNEL_TO_C: here + "/../../packages/plugin/src/build/kernelToC.ts" },
  nodePaths: [here + "/../../packages/plugin/node_modules"],
});
