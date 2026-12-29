import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build as bundle } from "esbuild";
import { checkInstaller, makeInstaller } from "./installer";
import type { Plugin } from "../definePlugin";
import { generateSynth, noticesOf } from "./generate";
import { bundlePage, inlinePage, licensesOf } from "./page";
export { KernelError } from "./errors";
export { generateSynth } from "./generate";
export { inlinePage } from "./page";

/** What a build can make. An AU needs a Mac. */
export type PluginFormat = "vst3" | "au" | "clap" | "webclap";
/** What `buildPlugin` takes. */
export interface BuildPluginOptions {
  /** The file whose default export is the plugin. */
  entry: string;
  /** Where the results go. Default: `dist` beside the entry. */
  outDir?: string;
  /** Default: `vst3`, and `au` on a Mac. */
  formats?: readonly PluginFormat[];
  /** Where compiled files are kept between builds. Default: a folder of the system's temporary one. */
  workDir?: string;
  /** Also make an unsigned installer for the selected desktop formats on macOS or Windows x64. */
  installer?: boolean;
  /** Told what happens, one line at a time. */
  log?: (line: string) => void;
}

/** The versions a plugin is built against. The VST3 SDK is the one this clap-wrapper names; a newer one does not compile with it. */
const SDKS = {
  clap: ["free-audio/clap", "e0657772aac32bb40ab383d9bc2e342ee77aab6a", []],
  "clap-wrapper": ["free-audio/clap-wrapper", "c3a2531a5e66572b4246fc64271e2103d0de37bb", []],
  AudioUnitSDK: ["apple/AudioUnitSDK", "53a9a2008aae7fb1b0a9f093dd523b9b12f6c0d9", []],
  vst3sdk: ["steinbergmedia/vst3sdk", "9fad9770f2ae8542ab1a548a68c1ad1ac690abe0", ["base", "pluginterfaces", "public.sdk"]],
} as const;
const exec = promisify(execFile);
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );
/** This package's own folder. */
const home = dirname(createRequire(import.meta.url).resolve("@audiorective/plugin/package.json"));
const native = join(home, "native");

/** Loads the plugin a file defines. */
export async function loadPlugin(entry: string): Promise<Plugin> {
  const out = await bundle({ entryPoints: [resolve(entry)], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
  const file = join(tmpdir(), `audiorective-plugin-${process.pid}-${Date.now()}.mjs`);
  await writeFile(file, out.outputFiles[0]!.text);
  try {
    const plugin = ((await import(pathToFileURL(file).href)) as { default?: Plugin }).default;
    if ((plugin?.kind !== "instrument" && plugin?.kind !== "effect") || !Array.isArray(plugin.cables))
      throw new Error(`${entry}: its default export is not a plugin; write "export default definePlugin({ ... })"`);
    return plugin;
  } finally {
    await rm(file, { force: true });
  }
}

/** Checks that the plugin a file defines can be built, without a compiler. Throws with every reason it cannot. */
export async function checkPlugin(entry: string): Promise<Plugin> {
  const plugin = await loadPlugin(entry);
  generateSynth(plugin);
  if (plugin.window) await inlinePage(join(dirname(resolve(entry)), plugin.window.page));
  return plugin;
}

async function sdks(names: readonly (keyof typeof SDKS)[], log: (line: string) => void): Promise<string> {
  const root = process.env.AUDIORECTIVE_PLUGIN_SDKS ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "audiorective-plugin", "sdks");
  await mkdir(root, { recursive: true });
  for (const name of names) {
    const [repo, commit, submodules] = SDKS[name];
    const at = join(root, name);
    const mark = join(at, `.${commit}`);
    if (await exists(mark)) continue;
    log(`fetching ${name}`);
    await rm(at, { recursive: true, force: true });
    const git = (...args: string[]) => exec("git", ["-C", at, "-c", "advice.detachedHead=false", ...args]);
    await mkdir(at);
    await git("init", "-q");
    await git("remote", "add", "origin", `https://github.com/${repo}`);
    await git("fetch", "-q", "--depth", "1", "origin", commit);
    await git("checkout", "-q", "FETCH_HEAD");
    if (submodules.length) await git("submodule", "update", "-q", "--init", "--depth", "1", ...submodules);
    await writeFile(mark, "");
  }
  return root;
}
/** The licenses of what a built plugin has in it beside its maker's own work: this package, the SDKs, modules that carry a notice, and `more`. */
async function licenses(plugin: Plugin, root: string, names: readonly (keyof typeof SDKS)[], more: readonly [string, string][]): Promise<string> {
  const parts: [string, string][] = [["audiorective", await readFile(join(home, "LICENSE"), "utf8")]];
  for (const name of names) {
    const file = (await readdir(join(root, name))).find((x) => /^licen[cs]e/i.test(x));
    if (!file) throw new Error(`${join(root, name)} has no license file; delete the folder and build again`);
    parts.push([name, await readFile(join(root, name, file), "utf8")]);
  }
  for (const text of noticesOf(plugin)) parts.push([text.split("\n", 1)[0]!, text.slice(text.indexOf("\n") + 1)]);
  parts.push(...more);
  return `${plugin.name} contains the work of others. Keep this file with it when you give it to someone.\n${parts.map(([name, text]) => `\n${"-".repeat(80)}\n${name}\n\n${text.trim()}\n`).join("")}`;
}
async function run(command: string, args: readonly string[], what: string, cwd?: string): Promise<void> {
  const out: string[] = [];
  const code = await new Promise<number | null>((done, fail) => {
    const c = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    c.stdout.on("data", (d) => out.push(String(d)));
    c.stderr.on("data", (d) => out.push(String(d)));
    c.on("error", (e) => fail(new Error(`${what} needs ${command}, which did not start: ${e.message}`)));
    c.on("close", done);
  });
  if (code === 0) return;
  const text = out.join("");
  const errors = text.split("\n").filter((l) => /\berror\b/i.test(l));
  throw new Error(`${what} failed:\n${(errors.length > 1 ? errors : text.trim().split("\n")).slice(-20).join("\n")}`);
}
/** A compiler that has WebAssembly's C library: `zig`, or what `AUDIORECTIVE_ZIG` names, such as "python3 -m ziglang". */
const zig = (): [string, string[]] => {
  const [command, ...first] = (process.env.AUDIORECTIVE_ZIG ?? "zig").split(" ");
  return [command!, first];
};

/** Builds the plugin a file defines and resolves with the files made. Needs cmake and a C++ compiler (`webclap` alone: zig); the SDKs are fetched once into the user's cache. */
export async function buildPlugin(options: BuildPluginOptions): Promise<string[]> {
  const { entry, log = () => {} } = options;
  const mac = process.platform === "darwin";
  const formats = options.formats ?? (mac ? ["vst3", "au"] : ["vst3"]);
  const plugin = await loadPlugin(entry);
  if (formats.includes("au") && !mac) throw new Error("An AU can only be built on a Mac");
  if (formats.includes("au") && !plugin.au)
    throw new Error(`An AU needs its two codes: add au: { manufacturer: "Abcd", subtype: "Efgh" } to the definition of "${plugin.name}"`);
  if (options.installer) checkInstaller(plugin, formats);
  const outDir = resolve(options.outDir ?? join(dirname(entry), "dist"));
  // cmake keeps to the sources a folder was made for, so another copy of this package gets another one
  const work = resolve(options.workDir ?? join(tmpdir(), "audiorective-plugin", `${plugin.id}-${createHash("sha256").update(native).digest("hex").slice(0, 8)}`));
  const gen = join(work, "gen");
  await mkdir(gen, { recursive: true });
  await mkdir(outDir, { recursive: true });
  const put = async (file: string, text: string) => {
    // an unchanged file keeps its date, so the compiler has nothing to do
    if ((await readFile(file, "utf8").catch(() => undefined)) !== text) await writeFile(file, text);
  };
  await put(join(gen, "synth.h"), generateSynth(plugin));
  let webPage: string | undefined;
  let inPage: [string, string][] = [];
  if (plugin.window) {
    const page = await bundlePage(join(dirname(resolve(entry)), plugin.window.page));
    webPage = page.html;
    inPage = await licensesOf(page.files);
    const html = Buffer.from(page.html);
    await put(
      join(gen, "ui.h"),
      `#define UI_W ${plugin.window.width}\n#define UI_H ${plugin.window.height}\nstatic const unsigned char UI_HTML[] = {${html.join(",")}};\n`,
    );
  } else await rm(join(gen, "ui.h"), { force: true });

  const made: string[] = [];
  const place = async (from: string, name = basename(from)) => {
    const to = join(outDir, name);
    await rm(to, { recursive: true, force: true });
    await cp(from, to, { recursive: true });
    made.push(to);
  };
  const desktop = formats.filter((f) => f !== "webclap");
  if (desktop.length) {
    const parts = ["clap", "clap-wrapper", "vst3sdk", ...(mac ? (["AudioUnitSDK"] as const) : [])] as const;
    const root = await sdks(parts, log);
    let notices = await licenses(plugin, root, parts, inPage);
    log(`compiling ${desktop.join(", ")}`);
    const wanted = ["CLAP", ...(desktop.includes("vst3") ? ["VST3"] : []), ...(desktop.includes("au") ? ["AUV2"] : [])];
    const set = {
      GEN: gen.replaceAll("\\", "/"),
      SDKS: root.replaceAll("\\", "/"),
      ...(mac || process.platform === "win32" ? { WRAPPER_REVISION: SDKS["clap-wrapper"][1] } : {}),
      NAME: plugin.name,
      BUNDLE_ID: plugin.id,
      VERSION: plugin.version,
      VENDOR: plugin.vendor || plugin.name,
      FORMATS: wanted.join(";"),
      AU_TYPE: plugin.kind === "effect" ? "aufx" : "aumu",
      AU_VENDOR: plugin.au?.manufacturer ?? "",
      AU_CODE: plugin.au?.subtype ?? "",
      CMAKE_BUILD_TYPE: "Release",
    };
    const cmake = join(work, "cmake");
    const windows = process.platform === "win32";
    const toolchain = windows ? ["-G", "Ninja", "-DCMAKE_C_COMPILER=clang-cl", "-DCMAKE_CXX_COMPILER=clang-cl"] : [];
    await run("cmake", [...toolchain, "-S", native, "-B", cmake, ...Object.entries(set).map(([k, v]) => `-D${k}=${v}`)], "Preparing the build");
    await run("cmake", ["--build", cmake, "--parallel", "8"], "Compiling");
    if (windows && plugin.window) notices += "\n\nMicrosoft WebView2 SDK\n" + await readFile(join(cmake, "webview2", "LICENSE.txt"), "utf8");
    const out = join(cmake, "out");
    if (plugin.window && process.platform === "linux" && !existsSync(join(out, "plugin-webview")))
      log("without a window: WebKitGTK 4.1 is not on this computer, so the DAW will show its own sliders. Install it and build again");
    const suffix = { vst3: ".vst3", au: ".component", clap: ".clap" } as const;
    for (const f of desktop as Exclude<PluginFormat, "webclap">[]) {
      // by its name: the folder may still hold the plugin under an earlier one
      const file = plugin.name + suffix[f];
      if (!(await exists(join(out, file)))) throw new Error(`The build ended without ${file}`);
      // inside where the plugin is a folder, so that it travels with it, and before the signature, which covers it; else beside it
      const folder = (await stat(join(out, file))).isDirectory();
      if (folder) await mkdir(join(out, file, "Contents", "Resources"), { recursive: true });
      const text = folder ? join(out, file, "Contents", "Resources", "LICENSES.txt") : join(out, `${file}.LICENSES.txt`);
      await put(text, notices);
      if (mac) await run("codesign", ["--force", "--deep", "--sign", "-", join(out, file)], "Signing for this Mac");
      await place(join(out, file));
      if (!folder) await place(text);
      // the Linux window's program lies inside a VST3, but a .clap is one file: there it stands beside it, under the plugin's name
      if (f === "clap" && existsSync(join(out, "plugin-webview"))) await place(join(out, "plugin-webview"), `${file}.webview`);
    }
  }
  if (formats.includes("webclap")) {
    const root = await sdks(["clap"], log);
    log("compiling webclap");
    const [command, first] = zig();
    const dir = join(work, `${plugin.name}.wclap`);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    if (webPage !== undefined) {
      await mkdir(join(dir, "ui"));
      await put(join(dir, "ui", "index.html"), webPage.replace(/^(\s*<!doctype[^>]*>)?/i, '$1<meta name="audiorective-webclap">'));
    }
    const flags = [
      "--target=wasm32-wasi",
      "-O3",
      "-ffp-contract=off",
      "-msimd128",
      ...(plugin.window ? ["-DHAS_UI", "-DAR_WEBCLAP"] : []),
      "-w",
      `-I${native}`,
      `-I${gen}`,
      `-I${join(root, "clap", "include")}`,
    ];
    await run(
      command,
      [...first, "cc", ...flags, "-std=gnu11", "-c", "-o", join(work, "plugin.o"), join(native, "plugin.c")],
      "Compiling the WebCLAP",
    );
    await run(
      command,
      [...first, "c++", ...flags, "-std=c++17", "-fno-exceptions", "-c", "-o", join(work, "entry.o"), join(native, "entry.cpp")],
      "Compiling the WebCLAP",
    );
    const exports = ["--export=clap_entry", "--export=malloc", "--export=free", "--export-table", "--growable-table"].map((x) => `-Wl,${x}`);
    await run(
      command,
      [
        ...first,
        "cc",
        "--target=wasm32-wasi",
        "-mexec-model=reactor",
        "-O3",
        "-s",
        "-o",
        join(dir, "module.wasm"),
        join(work, "plugin.o"),
        join(work, "entry.o"),
        ...exports,
      ],
      "Linking the WebCLAP",
    );
    const library: [string, string] = ["The C library of the WebCLAP", await readFile(join(native, "LICENSES-webclap.txt"), "utf8")];
    await put(join(dir, "LICENSES.txt"), await licenses(plugin, root, ["clap"], [...inPage, library]));
    await place(dir);
  }
  if (options.installer) {
    log("packaging installer");
    made.push(await makeInstaller(plugin, desktop, home, outDir, run));
  }
  return made;
}
