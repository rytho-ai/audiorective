import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { build } from "esbuild";

/** One HTML file with its scripts and styles inside: a plugin window has no server to ask for more. Pictures and fonts named in CSS or imported in a script become part of it too. */
export async function inlinePage(file: string): Promise<string> {
  let html = await readFile(file, "utf8");
  const bundle = async (path: string) => {
    const out = await build({
      entryPoints: [join(dirname(file), path)],
      bundle: true,
      minify: true,
      write: false,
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
  return html;
}
