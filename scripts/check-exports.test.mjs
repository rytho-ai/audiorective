import assert from "node:assert/strict";
import { test } from "node:test";
import { compareExports, entryNames, parseSection, renderSection, withSection } from "./check-exports.mjs";
import { fixturePackage } from "./lib/fixture.mjs";

const pkg = (files) => fixturePackage({ ".": "index.d.ts", "./web": "web.d.ts" }, files);
const files = {
  "chunk.d.ts": "export declare const shared: number;\nexport interface Shape {}\n",
  "index.d.ts": 'export * from "./chunk";\nexport declare class Take {}\nexport type Mode = "a" | "b";\n',
  "web.d.ts": "export declare function webOnly(): void;\n",
};
const guide = (names) => `# Guide\n\nintro\n\n${renderSection("fixture", names)}\n## Common errors\n`;

test("reads values and types of each entry through export * and chunks", () => {
  const names = entryNames(pkg(files));
  assert.deepEqual(names.get("."), { values: ["Take", "shared"], types: ["Mode", "Shape"] });
  assert.deepEqual(names.get("./web"), { values: ["webOnly"], types: [] });
});

test("a guide generated from the declarations matches", () => {
  const names = entryNames(pkg(files));
  assert.deepEqual(compareExports("fixture", names, guide(names)), []);
});

test("an exported name missing from the list is named, per entry and kind", () => {
  const names = entryNames(pkg(files));
  const text = guide(names).replace("webOnly", "").replace("Take, shared", "shared");
  assert.deepEqual(compareExports("fixture", names, text, "docs/fixture.md"), [
    "docs/fixture.md: `fixture` exports values that Exports does not list: Take",
    "docs/fixture.md: `fixture/web` exports values that Exports does not list: webOnly",
  ]);
});

test("a listed name that is not exported, and a type listed as a value, are named", () => {
  const names = entryNames(pkg(files));
  const text = guide(names).replace("values: Take, shared", "values: Take, Ghost, shared, Mode");
  assert.deepEqual(compareExports("fixture", names, text, "g.md"), ["g.md: `fixture` lists values it does not export: Ghost, Mode"]);
});

test("an entry without a block and a block without an entry both fail", () => {
  const names = entryNames(pkg(files));
  const text = guide(names).replace("### `fixture/web`", "### `fixture/gone`");
  const problems = compareExports("fixture", names, text, "g.md");
  assert.equal(problems.length, 2);
  assert.match(problems[0], /no "### `fixture\/web`" block/);
  assert.match(problems[1], /block for `fixture\/gone`/);
});

test("a guide without an Exports section fails", () => {
  const names = entryNames(pkg(files));
  assert.match(compareExports("fixture", names, "# Guide\n", "g.md")[0], /no "## Exports" section/);
});

test("an entry that includes sibling entries lists only its own names", () => {
  const names = entryNames(pkg({ ...files, "index.d.ts": files["index.d.ts"] + 'export * from "./web";\n' }));
  const section = renderSection("fixture", names);
  assert.match(section, /includes: \.\/web/);
  assert.deepEqual(compareExports("fixture", names, `# G\n\n${section}`), []);
  assert.deepEqual(compareExports("fixture", names, `# G\n\n${section.replace("includes: ./web\n", "")}`).length, 1);
});

test("long lists wrap and parse back", () => {
  const many = Array.from({ length: 60 }, (_, i) => `export declare const name${i}: number;`).join("\n");
  const names = entryNames(pkg({ "index.d.ts": many, "web.d.ts": "export declare const w: number;\n" }));
  const section = renderSection("fixture", names);
  assert.ok(
    section
      .split("```text")[1]
      .split("\n")
      .every((l) => l.length <= 124),
  );
  assert.equal(parseSection(section).get("fixture").values.size, 60);
});

test("withSection replaces in place, inserts before Common errors, and appends", () => {
  const names = entryNames(pkg(files));
  const section = renderSection("fixture", names);
  const replaced = withSection(`# G\n\n## Exports\n\nold\n\n---\n\n## Next\n`, section);
  assert.match(replaced, /### `fixture`[\s\S]*---\n\n## Next/);
  assert.doesNotMatch(replaced, /old/);
  assert.match(withSection("# G\n\n## Common errors\n", section), /### `fixture`[\s\S]*\n## Common errors/);
  assert.match(withSection("# G\n", section), /^# G\n\n## Exports/);
});
