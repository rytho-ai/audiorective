// Fails when `@audiorective/mcp/page` could not run in a browser: its source must import only the other browser-safe files, and its built
// entry must reach no bare package (`ws`, the MCP SDK) and no `node:` module, however many chunks it follows. Run `pnpm build` first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "mcp");
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bimport\s+)(["'])([^"'\n]+)\1/g;

const specifiers = (file) => [...readFileSync(file, "utf8").matchAll(IMPORT)].map((m) => m[2]);

/** Every specifier reached from `entry` through relative imports, with the file that imported it. */
function reach(entry) {
  const seen = new Set();
  const found = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of specifiers(file)) {
      found.push({ file, spec });
      if (spec.startsWith(".")) visit(join(dirname(file), spec.replace(/\.js$/, ".js")));
    }
  };
  visit(entry);
  return { found, files: [...seen] };
}

test("the page entry's source imports only browser-safe sibling files", () => {
  const files = ["page.ts", "param-tools.ts", "protocol.ts"].map((name) => join(root, "src", name));
  for (const file of files) {
    for (const spec of specifiers(file))
      assert.match(
        spec,
        /^\.\/(page|param-tools|protocol)$/,
        `${file} imports "${spec}"; the page entry may import only ./page, ./param-tools and ./protocol`,
      );
  }
});

test("the built page entry reaches no bare package and no node: module", () => {
  const entry = join(root, "dist", "page.js");
  assert.ok(existsSync(entry), "packages/mcp/dist/page.js is missing; run `pnpm build` first");
  const { found } = reach(entry);
  const bad = found.filter(({ spec }) => !spec.startsWith("."));
  assert.deepEqual(bad, [], `the page build imports ${bad.map(({ spec }) => spec).join(", ")}`);
});

test("the built declarations of the page entry import no bare package either", () => {
  const { found } = reach(join(root, "dist", "page.d.ts"));
  assert.deepEqual(
    found.filter(({ spec }) => !spec.startsWith(".")),
    [],
  );
});

test("the package exposes the page entry", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.exports["./page"].import, "./dist/page.js");
});
