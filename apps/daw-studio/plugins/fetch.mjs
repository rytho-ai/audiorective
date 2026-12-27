// Puts the catalogue's plug-ins where the studio serves them: public/plugin-catalogue/, which Git ignores.
//   node plugins/fetch.mjs                 all of them (about 200 MB to download, 350 MB unpacked)
//   node plugins/fetch.mjs mno dexed       only these bundles, next to the ones already there
// Every download is pinned by address and sha256 in catalog.json and kept in node_modules/.cache/daw-plugins.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const { bundles, plugins } = JSON.parse(readFileSync(path.join(here, "catalog.json"), "utf8"));
const target = path.join(here, "../public/plugin-catalogue");
const cache = path.join(here, "../node_modules/.cache/daw-plugins");
const MAX_FILE = 25 * 1024 * 1024; // Cloudflare serves no larger static file
const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !bundles[name]);
if (unknown.length) throw new Error(`Not in the catalogue: ${unknown.join(", ")}. Known: ${Object.keys(bundles).join(", ")}`);
const wanted = asked.length ? asked : Object.keys(bundles);

mkdirSync(cache, { recursive: true });
mkdirSync(target, { recursive: true });

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const files = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));

/** One download; a failure is tried twice more, because one of 42 stops the whole site's build. */
async function get(url, tries = 3) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (tries === 1) throw new Error(`${url}: ${error.message}`, { cause: error });
    await new Promise((done) => setTimeout(done, 10_000 / tries));
    return get(url, tries - 1);
  }
}

async function download({ url, sha256: expected }) {
  const kept = path.join(cache, `${expected}.tar.gz`);
  if (existsSync(kept) && sha256(readFileSync(kept)) === expected) return kept;
  const bytes = await get(url);
  const got = sha256(bytes);
  if (got !== expected) throw new Error(`${url}: sha256 is ${got}, the catalogue says ${expected}`);
  writeFileSync(`${kept}.part`, bytes);
  renameSync(`${kept}.part`, kept);
  return kept;
}

async function install(name) {
  const bundle = bundles[name];
  const archive = await download(bundle);
  const work = mkdtempSync(path.join(tmpdir(), "daw-plugin-"));
  try {
    execFileSync("tar", ["-xzf", archive, "-C", work]);
    const from = path.join(work, bundle.folder);
    const size = statSync(path.join(from, "module.wasm")).size;
    if (size !== bundle.moduleBytes) throw new Error(`${name}: module.wasm has ${size} bytes, the catalogue says ${bundle.moduleBytes}`);
    const large = files(from).filter((file) => statSync(file).size > MAX_FILE);
    if (large.length) throw new Error(`${name}: over 25 MiB: ${large.map((file) => path.relative(from, file)).join(", ")}`);
    const to = path.join(target, `${name}.wclap`);
    cpSync(from, to, { recursive: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// Every download first: a failed one leaves the installed plug-ins as they were.
const each = async (work) => {
  const queue = [...wanted];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let name; (name = queue.shift()); ) await work(name);
    }),
  );
};
await each((name) => download(bundles[name]));
const list = path.join(target, "installed.json");
const before = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : {};
rmSync(list, { force: true });
for (const entry of readdirSync(target)) {
  const name = entry.replace(/\.wclap$/, "");
  if (wanted.includes(name) || !bundles[name] || before[name] !== bundles[name].sha256)
    rmSync(path.join(target, entry), { recursive: true, force: true });
}
await each(install);

// What the studio offers, and the page with every licence and source.
const installed = Object.keys(bundles).filter((name) => existsSync(path.join(target, `${name}.wclap`)));
const offered = plugins.filter((plugin) => installed.includes(plugin.bundle));
writeFileSync(list, JSON.stringify(Object.fromEntries(installed.map((name) => [name, bundles[name].sha256]))));
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (url, text) => `<a href="${escape(url)}">${escape(text)}</a>`;
const notices = (name) => {
  const root = path.join(target, `${name}.wclap`);
  return files(root)
    .map((file) => path.relative(root, file))
    .filter((file) => file.split("/").some((part) => /licen|third|notice|copying|^OFL/i.test(part)))
    .sort()
    .map((file) => link(encodeURI(`${name}.wclap/${file}`), file))
    .join(", ");
};
writeFileSync(
  path.join(target, "licences.html"),
  `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plug-in licences and source code</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:1100px;margin:32px auto;padding:0 16px}table{border-collapse:collapse;width:100%}td,th{text-align:left;vertical-align:top;padding:8px 12px 8px 0;border-bottom:1px solid #ccc}</style>
<h1>Plug-in licences and source code</h1>
<p>These plug-ins are the work of their authors and are not covered by the licence of DAW Studio. The files are the published WebCLAP builds, unchanged. Most of them are unofficial ports. They come without any warranty.</p>
<p>Full texts: ${link("../licences/GPL-2.0.txt", "GPL 2.0")}, ${link("../licences/GPL-3.0.txt", "GPL 3.0")}, ${link("../licences/AGPL-3.0.txt", "AGPL 3.0")}. A build is under the AGPL when it contains JUCE, also when the plug-in's own code has another licence.</p>
<table>
<tr><th>Plug-in</th><th>Author</th><th>Licence of these files</th><th>Licence of the plug-in's code</th><th>Source of this build</th><th>Notices in the files</th></tr>
${offered.map((p) => `<tr><td>${link(p.homepage, p.name)}</td><td>${escape(p.author)}</td><td>${escape(p.licence)}</td><td>${escape(p.pluginLicence)}</td><td>${link(p.source, "plug-in")}${p.tools ? `, ${link(p.tools, "build tools")}` : ""}</td><td>${notices(p.bundle)}</td></tr>`).join("\n")}
</table>
</html>
`,
);
const bytes = files(target).reduce((sum, file) => sum + statSync(file).size, 0);
console.log(`plugin-catalogue: ${offered.length} plug-ins from ${installed.length} bundles, ${Math.round(bytes / 1e6)} MB`);
