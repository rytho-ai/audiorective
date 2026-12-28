#!/usr/bin/env node
import { buildPlugin, checkPlugin, type PluginFormat } from "./index";

const FORMATS = ["vst3", "au", "clap", "webclap"];
const USAGE = `audiorective-plugin check <plugin.ts>
  says whether it can become a plugin, and if not, why; needs no compiler
audiorective-plugin build <plugin.ts> [--formats vst3,au,clap,webclap] [--out <folder>] [--installer]
  builds it; the default is a VST3, and an AU too on a Mac
  --installer also makes an unsigned macOS .pkg or Windows x64 .exe`;

async function main([command, entry, ...rest]: string[]): Promise<void> {
  if (!entry || (command !== "check" && command !== "build")) throw new Error(USAGE);
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) {
    if (command === "build" && rest[i] === "--installer") {
      flags.set("--installer", "true");
      continue;
    }
    if (!["--formats", "--out"].includes(rest[i]!) || !rest[i + 1] || rest[i + 1]!.startsWith("--")) throw new Error(`Unknown or empty option ${rest[i]}\n${USAGE}`);
    flags.set(rest[i]!, rest[i + 1]!);
    i++;
  }
  if (command === "check") {
    const plugin = await checkPlugin(entry);
    return console.log(
      `${plugin.name}: ready. ${Object.keys(plugin.modules).length} modules, ${plugin.params.length} knobs, ${plugin.voices} voices${plugin.window ? ", a window" : ""}`,
    );
  }
  const formats = flags.get("--formats")?.split(",");
  const unknown = formats?.find((f) => !FORMATS.includes(f));
  if (unknown !== undefined) throw new Error(`There is no format "${unknown}"; there is ${FORMATS.join(", ")}`);
  const made = await buildPlugin({
    entry,
    installer: flags.has("--installer"),
    outDir: flags.get("--out"),
    formats: formats as PluginFormat[] | undefined,
    log: (line) => console.log(line),
  });
  for (const file of made) console.log(`made ${file}`);
}
main(process.argv.slice(2)).catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
