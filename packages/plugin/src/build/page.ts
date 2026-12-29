import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { build } from "esbuild";

/** One HTML file with its scripts and styles inside: a plugin window has no server to ask for more. Pictures and fonts named in CSS or imported in a script become part of it too. */
export async function inlinePage(file: string): Promise<string> {
  return (await bundlePage(file)).html;
}
/** The tags of one name, with their attributes. A quoted value may hold a ">", as the picture of an icon does. */
function tagsOf(html: string, name: string): { tag: string; at: Record<string, string> }[] {
  return [...html.matchAll(new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, "gi"))].map(([tag, inside]) => ({
    tag,
    at: Object.fromEntries(
      [...inside!.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""]),
    ),
  }));
}
/** A file beside the page, not an address and not a place on a server. */
const isFile = (path: string | undefined): path is string => !!path && !/^(?:[a-z][a-z\d+.-]*:|[/#])/i.test(path);
/** The page as `inlinePage` makes it, and the files it was made from. */
export async function bundlePage(file: string): Promise<{ html: string; files: string[] }> {
  let html = await readFile(file, "utf8");
  const files = new Set<string>();
  const stays = (what: string) =>
    new Error(
      `${file}: "${what}" stays outside the page, and a plugin window cannot fetch it. Use a relative script or stylesheet, or a data: URL`,
    );
  const bundle = async (path: string) => {
    const out = await build({
      entryPoints: [join(dirname(file), path)],
      bundle: true,
      minify: true,
      write: false,
      metafile: true,
      outdir: "out",
      format: "iife",
      target: "safari16",
      logLevel: "silent",
      loader: {
        ".html": "text",
        ".woff2": "dataurl",
        ".woff": "dataurl",
        ".ttf": "dataurl",
        ".png": "dataurl",
        ".jpg": "dataurl",
        ".svg": "dataurl",
        ".webp": "dataurl",
        ".wav": "dataurl",
        ".mp3": "dataurl",
      },
    });
    for (const { imports } of Object.values(out.metafile.outputs))
      for (const { path: address, external } of imports) if (external && !/^(?:data:|#)/.test(address)) throw stays(address);
    // "(disabled):" is esbuild's name for an empty file in the place of one a package switches off
    for (const input of Object.keys(out.metafile.inputs)) if (!input.startsWith("(disabled):")) files.add(resolve(input));
    return Object.fromEntries(out.outputFiles.map((f) => [f.path.endsWith(".css") ? "css" : "js", f.text])) as { css?: string; js?: string };
  };
  for (const { tag, at } of tagsOf(html, "link")) {
    const kinds = (at.rel ?? "").toLowerCase().split(/\s+/);
    // a window has no tab, so the page's tab icon stays out
    if (kinds.some((k) => /(?:^|-)icon$/.test(k))) html = html.replace(tag, "");
    else if (kinds.includes("stylesheet") && isFile(at.href)) {
      const { css = "" } = await bundle(at.href);
      html = html.replace(tag, () => `<style>${css}</style>`);
    }
  }
  for (const { tag, at } of tagsOf(html, "script")) {
    if (at.src === undefined) {
      const inside = html.slice(html.indexOf(tag) + tag.length).split(/<\/script/i, 1)[0]!;
      const imported = /(?:^|[;\s])import\s*(?:[^"'()]*from\s*)?\(?\s*["']([^"']+)["']/.exec(inside)?.[1];
      if (at.type === "module" && imported)
        throw new Error(`${file}: a script written in the page imports "${imported}". Move it to a file and name that with <script src>`);
      continue;
    }
    if (!isFile(at.src)) continue;
    const { js = "", css } = await bundle(at.src);
    html = html.replace(new RegExp(tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*</script\\s*>", "i"), "");
    // at the end of the body: an inline script does not wait for the page as a module does
    const script = `${css ? `<style>${css}</style>` : ""}<script>${js.replaceAll("</script", "<\\/script")}</script>`;
    html = html.includes("</body>") ? html.replace("</body>", () => `${script}</body>`) : html + script;
  }
  // what the bundled code holds in its strings is not looked at
  const page = html.replace(/(<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>)[^]*?(<\/\2)/gi, "$1$3");
  for (const name of ["link", "script", "img", "source", "audio", "video"])
    for (const { at } of tagsOf(page, name)) {
      const address = at.src ?? at.href;
      if (address && !/^(?:data:|#)/i.test(address)) throw stays(address);
    }
  return { html, files: [...files].sort() };
}
/** Names and license texts of what these files are from: npm packages, and fonts and the like with `<name>-LICENSE.txt` beside them. This project's own packages are left out: they have one license. */
export async function licensesOf(files: readonly string[]): Promise<[string, string][]> {
  const found: [string, string][] = [];
  const add = (name: string, text: string) => void (found.some(([n, t]) => n === name && t === text) || found.push([name, text]));
  const packages = new Set<string>();
  for (const file of files) {
    const folder = /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+(?=[\\/])/.exec(file)?.[0];
    if (folder) packages.add(folder);
    else
      for (const beside of await readdir(dirname(file))) {
        // saira-LICENSE.txt is for saira-500.woff2 and saira-700.woff2
        const name = /^(.+)[-.]licen[cs]e(?:\.\w+)?$/i.exec(beside)?.[1];
        if (name && basename(file).startsWith(name)) add(name, await readFile(join(dirname(file), beside), "utf8"));
      }
  }
  for (const folder of packages) {
    const { name, version, license } = JSON.parse(await readFile(join(folder, "package.json"), "utf8")) as Record<string, unknown>;
    if (String(name).startsWith("@audiorective/")) continue;
    const texts = (await readdir(folder)).filter((x) => /^(licen[cs]e|copying|notice)/i.test(x)).sort();
    add(
      `${String(name)} ${String(version)}`,
      (await Promise.all(texts.map((x) => readFile(join(folder, x), "utf8")))).join("\n") ||
        `No license file; its package.json says: ${JSON.stringify(license ?? null)}`,
    );
  }
  return found;
}
