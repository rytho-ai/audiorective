// The first screen's JavaScript must not carry what only a later action uses. This builds the app (or reads `--dist <dir>` built with
// `--sourcemap`), follows the entry script's static imports (what the browser must fetch before the page can start) and fails when
// one of them contains the playback engine, the agent bridge or the file formats. It prints the chunks and the biggest packages.
//
//   pnpm --filter @audiorective/staffroom check:bundle
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const given = process.argv.indexOf("--dist");
let dist;
if (given > 0) dist = resolve(process.argv[given + 1]);
else {
  dist = mkdtempSync(join(tmpdir(), "staffroom-bundle-"));
  const build = spawnSync("pnpm", ["exec", "vite", "build", "--sourcemap", "--outDir", dist, "--emptyOutDir"], { cwd: root, encoding: "utf8" });
  if (build.status !== 0) {
    console.error(build.stdout, build.stderr);
    process.exit(build.status ?? 1);
  }
}

/** Source paths (in the sourcemaps) that must stay out of the first screen, and what each one is. */
const FORBIDDEN = [
  [/@xmldom\/xmldom/, "@xmldom/xmldom (DAWproject files)"],
  [/@toon-format\/toon/, "@toon-format/toon (the agent bridge)"],
  [/node_modules\/(\.pnpm\/fflate[^/]*\/node_modules\/)?fflate\//, "fflate (zip files)"],
  [/packages\/daw\/dist\/(runtime|runtime-entry|exchange|dawproject|compose|mcp)[-.]/, "@audiorective/daw/runtime and /mcp (the playback engine)"],
  [/packages\/mcp\//, "@audiorective/mcp (the agent bridge)"],
  [/packages\/(launcher|host|recorder|analysis)\//, "launcher, WebCLAP host, recorder or analysis"],
  [/(^|\/)src\/(export\/|pdf\.ts|print\.ts)/, "the print pages, PDF and zip writers (Download menu)"],
  [/packages\/core\/(src|dist)\/wav/, "the WAV encoder (Download menu)"],
  [/packages\/effects\/dist\/index\.js/, "@audiorective/effects (the reverb and the other effects)"],
];

const html = readFileSync(join(dist, "index.html"), "utf8");
const entry = html.match(/<script[^>]+src="\.\/(assets\/[^"]+\.js)"/)?.[1];
if (!entry) throw new Error("index.html has no entry script");
const preloaded = [...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\.\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
const graph = new Set();
const visit = (file) => {
  if (graph.has(file)) return;
  graph.add(file);
  const code = readFileSync(join(dist, file), "utf8");
  for (const m of code.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) visit(`assets/${m[1]}`);
};
[entry, ...preloaded].forEach(visit);

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const digit = Object.fromEntries([...B64].map((c, i) => [c, i]));
const decode = (s) => {
  const out = [];
  let shift = 0;
  let v = 0;
  for (const ch of s) {
    const d = digit[ch];
    v += (d & 31) << shift;
    if (d & 32) shift += 5;
    else {
      out.push(v & 1 ? -(v >> 1) : v >> 1);
      v = 0;
      shift = 0;
    }
  }
  return out;
};

/** Minified bytes of a chunk by source file, from its sourcemap's mappings. */
function bytesBySource(file) {
  if (!existsSync(join(dist, `${file}.map`))) return { sources: [], bytes: {} }; // the bundler's own runtime helper has no map
  const map = JSON.parse(readFileSync(join(dist, `${file}.map`), "utf8"));
  const lines = readFileSync(join(dist, file), "utf8").split("\n");
  const bytes = {};
  let src = 0;
  map.mappings.split(";").forEach((line, y) => {
    let x = 0;
    const points = [];
    for (const seg of line.split(",").filter(Boolean).map(decode)) {
      x += seg[0];
      if (seg.length >= 4) {
        src += seg[1];
        points.push([x, src]);
      } else points.push([x, -1]);
    }
    points.forEach(([from, at], i) => {
      if (at < 0) return;
      const to = i + 1 < points.length ? points[i + 1][0] : (lines[y]?.length ?? 0);
      bytes[map.sources[at]] = (bytes[map.sources[at]] ?? 0) + Math.max(0, to - from);
    });
  });
  return { sources: map.sources, bytes };
}
const packageOf = (source) => {
  const path = source.replace(/\\/g, "/");
  const own = path.match(/(?:^|\/)(packages\/[^/]+|apps\/[^/]+)\//);
  if (own) return own[1].startsWith("apps/") ? "staffroom/src" : own[1];
  const parts = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length).split("/");
  return parts.slice(0, parts[0].startsWith("@") ? 2 : 1).join("/");
};

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
const bad = new Map();
const perPackage = {};
let rawTotal = 0;
let gzTotal = 0;
console.log(`first screen (entry ${entry} and what it imports):`);
for (const file of graph) {
  const code = readFileSync(join(dist, file));
  rawTotal += code.length;
  gzTotal += gzipSync(code).length;
  console.log(`  ${file.padEnd(46)} ${kb(code.length).padStart(8)}  gzip ${kb(gzipSync(code).length).padStart(7)}`);
  const { sources, bytes } = bytesBySource(file);
  for (const [source, n] of Object.entries(bytes)) perPackage[packageOf(source)] = (perPackage[packageOf(source)] ?? 0) + n;
  for (const source of sources)
    for (const [pattern, what] of FORBIDDEN)
      if (pattern.test(source.replace(/\\/g, "/"))) bad.set(what, `${file} <- ${source.replace(/^(\.\.\/)+/, "")}`);
}
console.log(`  total ${kb(rawTotal)}, gzip ${kb(gzTotal)}`);
console.log(
  "  by package (minified): " +
    Object.entries(perPackage)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, v]) => `${k} ${kb(v)}`)
      .join(", "),
);
const later = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js") && !graph.has(`assets/${f}`));
console.log(`loaded later (${later.length} chunks): ${later.map((f) => f.replace(/-[\w-]{8}\.js$/, "")).join(", ")}`);

if (bad.size) {
  console.error("\nThese are in the first screen's JavaScript but belong to a later action (a static import pulled them back):");
  for (const [what, where] of bad) console.error(`  ${what}\n    ${where}`);
  process.exit(1);
}
console.log("ok: none of @xmldom/xmldom, @toon-format/toon, fflate, the daw runtime, the print/PDF code or the WAV encoder is in the first screen");
