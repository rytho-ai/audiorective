#!/usr/bin/env node
import { join } from "node:path";
import { setupWindows, prepareWindows, windowsRequest } from "./remote";
import { buildPlugin, checkPlugin, loadPlugin, type PluginFormat } from "./index";

const FORMATS = ["vst3", "au", "clap", "webclap"];
const USAGE = `audiorective-plugin check <plugin.ts>
  says whether it can become a plugin, and if not, why; needs no compiler
audiorective-plugin build <plugin.ts> [--formats vst3,au,clap,webclap] [--out <folder>] [--installer] [--target all]
  builds it; the default is a VST3, and an AU too on a Mac
  --installer also makes an unsigned macOS .pkg or Windows x64 .exe
  --installer --target all builds on Mac and downloads a Windows installer from GitHub Actions
audiorective-plugin setup-windows
  adds the Windows workflow to this repository once`;

async function main([command, entry, ...rest]: string[]): Promise<void> {
  if (command === "setup-windows" && !entry) return setupWindows(join(import.meta.dirname, "audiorective-windows.yml"));
  if (command === "build-windows" && !entry && process.env.GITHUB_ACTIONS === "true" && process.platform === "win32") {
    await buildPlugin({ ...windowsRequest(process.env.GITHUB_REF_NAME ?? "", process.env.RUNNER_TEMP ?? ""), log: console.log });
    return;
  }
  if (!entry || (command !== "check" && command !== "build")) throw new Error(USAGE);
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    if (command === "build" && rest[i] === "--installer") {
      flags.set("--installer", "true");
      continue;
    }
    if (command !== "build" || !["--formats", "--out", "--target"].includes(rest[i]!) || !rest[i + 1] || rest[i + 1]!.startsWith("--"))
      throw new Error(`Unknown or empty option ${rest[i]}\n${USAGE}`);
    flags.set(rest[i]!, rest[i + 1]!);
    i++;
  }
  if (command === "check") {
    const plugin = await checkPlugin(entry);
    return console.log(
      `${plugin.name}: ready. ${Object.keys(plugin.modules).length} modules, ${plugin.params.length} knobs, ${plugin.voices} voices${plugin.window ? ", a window" : ""}`,
    );
  }
  let formats = flags.get("--formats")?.split(",") as PluginFormat[] | undefined;
  const unknown = formats?.find((f) => !FORMATS.includes(f));
  if (unknown !== undefined) throw new Error(`There is no format "${unknown}"; there is ${FORMATS.join(", ")}`);
  const all = flags.has("--target");
  if (all && (flags.get("--target") !== "all" || !flags.has("--installer") || process.platform !== "darwin"))
    throw new Error("Use build --installer --target all on a Mac");
  if (all && !formats) formats = (await loadPlugin(entry)).au ? ["vst3", "au"] : ["vst3"];
  const windows = all ? await prepareWindows(entry, formats!) : undefined;
  const made = await buildPlugin({
    entry,
    installer: flags.has("--installer"),
    outDir: flags.get("--out"),
    formats,
    log: (line) => console.log(line),
  });
  for (const file of made) console.log(`made ${file}`);
  if (windows) console.log("made " + (await windows(made.at(-1)!, console.log)));
}
main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
