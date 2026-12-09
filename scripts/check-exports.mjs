// Rule A5: every name a package exports is listed in its guide, and every listed name is exported.
// Each package's guide (`docs/<package>.md`) has an "## Exports" section with one "### `@audiorective/<package>[/entry]`" block per public entry
// (the entries in `package.json` `exports`), holding a fenced `text` list of `values:` and `types:`. The names come from the built `.d.ts`
// through the TypeScript checker, so bundler chunks and `export *` are followed. An entry that re-exports whole sibling entries (the `daw` root)
// says so with `includes: ./project, ./selection` instead of repeating their names.
//
//   node scripts/check-exports.mjs           check every package; exit 1 and name the missing and extra names per entry
//   node scripts/check-exports.mjs --write   rewrite the "## Exports" section of every guide from the built declarations
//
// Requires built output: run `pnpm build` first.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPackage, root, ts } from "./lib/entries.mjs";

/** The guide that lists a package's exports. */
export const guideFor = (pkgName) => `docs/${pkgName}.md`;

/** Exported names of every entry: `Map<entry, { values: string[], types: string[] }>`, sorted. A name with a runtime value counts as a value, the rest as types. */
export function entryNames(pkgDir) {
  const { exports, entries } = loadPackage(pkgDir);
  const out = new Map(entries.map((e) => [e.entry, { values: new Set(), types: new Set() }]));
  for (const { entry, name, symbol } of exports) {
    const isValue = (symbol.flags & ts.SymbolFlags.Value) !== 0;
    out.get(entry)[isValue ? "values" : "types"].add(name);
  }
  return new Map([...out].map(([entry, g]) => [entry, { values: [...g.values].sort(), types: [...g.types].sort() }]));
}

/** `@audiorective/core` + `./peaks` -> `@audiorective/core/peaks`. */
export const specifier = (packageName, entry) => packageName + entry.slice(1);

/** Entries whose every name another, larger entry also exports are written as `includes` of that larger entry (the daw root). */
function includesFor(entry, names) {
  const own = new Set([...names.get(entry).values, ...names.get(entry).types]);
  const included = [];
  for (const [other, g] of names) {
    if (other === entry) continue;
    const all = [...g.values, ...g.types];
    if (all.length > 0 && all.length < own.size && all.every((n) => own.has(n))) included.push(other);
  }
  return included.sort();
}

function wrapList(label, items) {
  const lines = [];
  let line = `${label}: `;
  items.forEach((item, i) => {
    const piece = item + (i < items.length - 1 ? "," : "");
    if (line.trim().length > label.length + 1 && line.length + piece.length + 1 > 120) {
      lines.push(line.trimEnd());
      line = "  ";
    }
    line += (line.endsWith(" ") ? "" : " ") + piece;
  });
  lines.push(line);
  return lines.join("\n");
}

/** The generated "## Exports" section for one package. */
export function renderSection(packageName, names) {
  const parts = [
    "## Exports",
    "",
    "Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.",
  ];
  for (const [entry, g] of names) {
    const body = [];
    const included = includesFor(entry, names);
    const includedNames = new Set(included.flatMap((e) => [...names.get(e).values, ...names.get(e).types]));
    if (included.length) body.push(`includes: ${included.join(", ")}`);
    const values = g.values.filter((n) => !includedNames.has(n));
    const types = g.types.filter((n) => !includedNames.has(n));
    if (values.length) body.push(wrapList("values", values));
    if (types.length) body.push(wrapList("types", types));
    const note = entry === "./internal" ? ["For the toolkit's own packages only; apps do not import it. It may change without notice.", ""] : [];
    parts.push("", `### \`${specifier(packageName, entry)}\``, "", ...note, "```text", body.join("\n"), "```");
  }
  return parts.join("\n") + "\n";
}

/** Line range `[start, end)` of the "## Exports" section: up to the next `## ` heading or `---` rule, else the end of the file. Null when absent. */
export function sectionRange(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === "## Exports");
  if (start < 0) return null;
  let end = lines.length;
  let fenced = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("```")) fenced = !fenced;
    if (!fenced && (lines[i].startsWith("## ") || lines[i] === "---")) {
      end = i;
      break;
    }
  }
  return { lines, start, end };
}

/** Parse the section into `Map<specifier, { values: Set, types: Set, includes: string[] }>`. */
export function parseSection(text) {
  const range = sectionRange(text);
  const out = new Map();
  if (!range) return out;
  let spec = null;
  let inFence = false;
  let logical = [];
  const flush = () => {
    const entry = { values: new Set(), types: new Set(), includes: [] };
    for (const line of logical) {
      const m = /^(values|types|includes):\s*(.*)$/.exec(line);
      if (!m) continue;
      const items = m[2]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (m[1] === "includes") entry.includes.push(...items);
      else for (const item of items) entry[m[1]].add(item);
    }
    out.set(spec, entry);
    logical = [];
  };
  for (const line of range.lines.slice(range.start + 1, range.end)) {
    const heading = /^### `([^`]+)`\s*$/.exec(line);
    if (!inFence && heading) {
      spec = heading[1];
      continue;
    }
    if (line.startsWith("```")) {
      if (inFence && spec) flush();
      inFence = !inFence;
      continue;
    }
    if (inFence && spec) {
      if (/^\s/.test(line) && logical.length) logical[logical.length - 1] += ` ${line.trim()}`;
      else if (line.trim()) logical.push(line.trim());
    }
  }
  return out;
}

/** Problems for one package: one line per entry and direction, naming the names. Empty when the guide matches. */
export function compareExports(packageName, names, docText, guide = "the guide") {
  const doc = parseSection(docText);
  const problems = [];
  if (!sectionRange(docText)) return [`${guide}: no "## Exports" section (run: node scripts/check-exports.mjs --write)`];
  const expected = new Set();
  for (const [entry, g] of names) {
    const spec = specifier(packageName, entry);
    expected.add(spec);
    const listed = doc.get(spec);
    if (!listed) {
      problems.push(`${guide}: no "### \`${spec}\`" block in Exports; the entry exports ${g.values.length + g.types.length} name(s)`);
      continue;
    }
    for (const kind of ["values", "types"]) {
      const actual = new Set(g[kind]);
      const have = new Set(listed[kind]);
      for (const inc of listed.includes) {
        const sub = names.get(inc);
        if (!sub) problems.push(`${guide}: \`${spec}\` includes ${inc}, which is not an entry of ${packageName}`);
        else for (const n of sub[kind]) have.add(n);
      }
      const missing = [...actual].filter((n) => !have.has(n)).sort();
      const extra = [...have].filter((n) => !actual.has(n)).sort();
      if (missing.length) problems.push(`${guide}: \`${spec}\` exports ${kind} that Exports does not list: ${missing.join(", ")}`);
      if (extra.length) problems.push(`${guide}: \`${spec}\` lists ${kind} it does not export: ${extra.join(", ")}`);
    }
  }
  for (const spec of doc.keys()) {
    if (!expected.has(spec)) problems.push(`${guide}: Exports has a block for \`${spec}\`, which is not an entry of ${packageName}`);
  }
  return problems;
}

/** Replace (or insert before "## Common errors", else append) the Exports section of a guide's text. */
export function withSection(text, section) {
  const range = sectionRange(text);
  const lines = text.split("\n");
  if (range) {
    const rest = lines.slice(range.end);
    return [...lines.slice(0, range.start), ...section.split("\n").slice(0, -1), "", ...rest].join("\n");
  }
  const errors = lines.findIndex((l) => l === "## Common errors");
  if (errors >= 0) return [...lines.slice(0, errors), ...section.split("\n").slice(0, -1), "", ...lines.slice(errors)].join("\n");
  return text.replace(/\n*$/, "\n\n") + section;
}

function packages() {
  const dir = join(root, "packages");
  return readdirSync(dir)
    .filter((n) => existsSync(join(dir, n, "package.json")))
    .sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes("--write");
  const problems = [];
  let names = 0;
  let checked = 0;
  for (const dirName of packages()) {
    const dir = join(root, "packages", dirName);
    const packageName = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
    const guide = guideFor(dirName);
    if (!existsSync(join(dir, "dist"))) {
      problems.push(`packages/${dirName}: not built. Run \`pnpm build\` first.`);
      continue;
    }
    if (!existsSync(join(root, guide))) {
      problems.push(`packages/${dirName}: no guide at ${guide} to hold the Exports list`);
      continue;
    }
    const entries = entryNames(dir);
    checked++;
    for (const g of entries.values()) names += g.values.length + g.types.length;
    const text = readFileSync(join(root, guide), "utf8");
    if (write) writeFileSync(join(root, guide), withSection(text, renderSection(packageName, entries)));
    else problems.push(...compareExports(packageName, entries, text, guide));
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    console.error(`check:exports: ${problems.length} problem(s). Fix the list, or regenerate it with \`node scripts/check-exports.mjs --write\`.`);
    process.exit(1);
  }
  console.log(`check:exports: ${checked} package(s), ${names} exported name(s) ${write ? "written to" : "match"} their guides.`);
}
