import { existsSync } from "node:fs";
import { cp, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin } from "../definePlugin";
import type { PluginFormat } from "./index";

type Desktop = Exclude<PluginFormat, "webclap">;
type Run = (command: string, args: readonly string[], what: string, cwd?: string) => Promise<void>;

export function checkInstaller(plugin: Plugin, formats: readonly PluginFormat[], platform = process.platform) {
  if (!formats.some((f) => f !== "webclap")) throw new Error("An installer needs at least one desktop format");
  if (platform !== "darwin" && platform !== "win32") throw new Error("Installers require macOS or Windows");
  // Both the receipt and the uninstall key must identify this plugin alone.
  if (!/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/i.test(plugin.id) || !/^\d+\.\d+\.\d+$/.test(plugin.version))
    throw new Error("The installer needs a reverse-domain plugin id and a numeric x.y.z version");
  // Metadata is also used in filenames, XML and NSIS preprocessor arguments.
  const unsafe = /[\p{Cc}"$`]/u;
  if (!plugin.name.trim() || unsafe.test(plugin.name) || unsafe.test(plugin.vendor) || /[\\/:*?<>|]|[. ]$/.test(plugin.name))
    throw new Error("The plugin name or vendor contains unsupported installer characters");
}

const escapeXml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// No author-controlled strings are interpolated into the PowerShell program.
const bootstrapper = `
$ErrorActionPreference = 'Stop'
$path = Join-Path $PWD 'MicrosoftEdgeWebview2Setup.exe'
Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $path
$signature = Get-AuthenticodeSignature $path
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,') { throw 'Invalid WebView2 installer signature' }
`;

export async function makeInstaller(plugin: Plugin, desktop: readonly Desktop[], home: string, out: string, run: Run) {
  const { id, name, version, vendor } = plugin;
  const mac = process.platform === "darwin";
  const file = name + "-" + version + (mac ? "-macOS.pkg" : "-Windows-x64.exe");
  // Stage outside the scan paths and never publish a partially written installer.
  const stage = await mkdtemp(join(out, ".installer-"));
  try {
    const scripts = join(home, "installers");
    if (mac) {
      const title = escapeXml(vendor ? vendor + " — " + name : name);
      await run("/bin/bash", [join(scripts, "mac.sh"), out, stage, id, name, version, title, ...desktop], "Building the macOS installer");
    } else {
      const compiler = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "NSIS", "makensis.exe");
      const definitions = ["/DPLUGIN_ID=" + id, "/DPRODUCT=" + name, "/DPUBLISHER=" + (vendor || name), "/DVERSION=" + version];
      await cp(join(scripts, "windows.nsi"), join(stage, "windows.nsi"));
      for (const format of new Set(desktop)) {
        definitions.push("/D" + format.toUpperCase());
        for (const suffix of ["", ".LICENSES.txt"]) {
          const part = name + "." + format + suffix;
          await cp(join(out, part), join(stage, part));
        }
      }
      if (plugin.window) {
        definitions.push("/DWEBVIEW");
        await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", bootstrapper], "Fetching the WebView2 bootstrapper", stage);
      }
      await run(existsSync(compiler) ? compiler : "makensis.exe", ["/WX", ...definitions, "windows.nsi"], "Building the Windows installer with NSIS 3", stage);
    }
    const result = join(out, file);
    await rename(join(stage, mac ? "installer.pkg" : "installer.exe"), result);
    return result;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
