import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { build } from "esbuild";

/** One HTML file with its scripts and styles inside: a plugin window has no server to ask for more. Pictures and fonts named in CSS or imported in a script become part of it too. */
export async function inlinePage(file: string): Promise<string> {
  return (await bundlePage(file)).html;
}
/** The page as `inlinePage` makes it, and the files it was made from. */
export async function bundlePage(file: string): Promise<{ html: string; files: string[] }> {
  // a window has no tab, so the page's tab icon stays out
  let html = (await readFile(file, "utf8")).replace(/<link\b[^>]*rel="(?:shortcut )?icon"[^>]*>/g, "");
  const files = new Set<string>();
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
    // "(disabled):" is esbuild's name for an empty file in the place of one a package switches off
    for (const input of Object.keys(out.metafile.inputs)) if (!input.startsWith("(disabled):")) files.add(resolve(input));
    return Object.fromEntries(out.outputFiles.map((f) => [f.path.endsWith(".css") ? "css" : "js", f.text])) as { css?: string; js?: string };
  };
  for (const [tag, path] of [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="(\.[^"]+)"[^>]*>/g)]) {
    const { css = "" } = await bundle(path!);
    html = html.replace(tag, () => `<style>${css}</style>`);
  }
  for (const [tag, path] of [...html.matchAll(/<script\b[^>]*src="(\.[^"]+)"[^>]*>\s*<\/script>/g)]) {
    const { js = "", css } = await bundle(path!);
    html = html.replace(tag, "");
    // at the end of the body: an inline script does not wait for the page as a module does
    const script = `${css ? `<style>${css}</style>` : ""}<script>${js.replaceAll("</script", "<\\/script")}</script>`;
    html = html.includes("</body>") ? html.replace("</body>", () => `${script}</body>`) : html + script;
  }
  const left = html.match(/<(?:script|link|img)\b[^>]*(?:src|href)="(?!data:|#)([^"]+)"/);
  if (left)
    throw new Error(
      `${file}: "${left[1]}" stays outside the page, and a plugin window cannot fetch it. Use a relative script or stylesheet, or a data: URL`,
    );
  return { html, files: [...files].sort() };
}
/** Names and license texts of what these files are from: npm packages, and fonts and the like with `<name>-LICENSE.txt` beside them. This project's own packages are left out: they have one license. */
export async function licensesOf(files: readonly string[]): Promise<[string, string][]> {
  const found = new Map<string, string>();
  const packages = new Set<string>();
  for (const file of files) {
    const folder = /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+(?=[\\/])/.exec(file)?.[0];
    if (folder) packages.add(folder);
    else
      for (const beside of await readdir(dirname(file))) {
        // saira-LICENSE.txt is for saira-500.woff2 and saira-700.woff2
        const name = /^(.+)[-.]licen[cs]e(?:\.\w+)?$/i.exec(beside)?.[1];
        if (name && basename(file).startsWith(name)) found.set(name, await readFile(join(dirname(file), beside), "utf8"));
      }
  }
  for (const folder of packages) {
    const { name, version, license } = JSON.parse(await readFile(join(folder, "package.json"), "utf8")) as Record<string, unknown>;
    if (String(name).startsWith("@audiorective/")) continue;
    const texts = (await readdir(folder)).filter((x) => /^(licen[cs]e|copying|notice)/i.test(x)).sort();
    found.set(
      `${String(name)} ${String(version)}`,
      (await Promise.all(texts.map((x) => readFile(join(folder, x), "utf8")))).join("\n") ||
        `No license file; its package.json says: ${JSON.stringify(license ?? null)}`,
    );
  }
  return [...found];
}
