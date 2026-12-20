import assert from "node:assert/strict";
import { test } from "node:test";
import { clean, fill, parseSpec, pick, render, renderBlock } from "./gen-api.mjs";
import { loadPackage } from "./lib/entries.mjs";
import { fixturePackage } from "./lib/fixture.mjs";

const files = {
  "index.d.ts": [
    "/** A knob value. */",
    "export declare class Knob<T$1> {",
    "  /** Current value. */",
    "  get value(): T$1;",
    "  /** Writes the default back. */",
    "  reset(): void;",
    "  private _hidden;",
    "}",
    "/** Options of a knob. */",
    "export interface KnobOptions {",
    "  /** Lowest value; a write below it is kept. */",
    "  min?: number;",
    "}",
    "declare class Base<P> {",
    "  readonly params: P;",
    "}",
    "/** A processor with typed params. */",
    "export declare class Gain extends Base<{",
    "  /** Linear output level. */",
    "  volume: number;",
    "}> {}",
    "/** A pair of numbers. */",
    "export type Pair = readonly [number, number];",
    "/** Shared name, root meaning. */",
    "export declare const shared: number;",
    "",
  ].join("\n"),
  "web.d.ts": "/** Shared name, web meaning. */\nexport declare const shared: string;\nexport { Knob } from './index';\n",
};
const loaded = () => loadPackage(fixturePackage({ ".": "index.d.ts", "./web": "web.d.ts" }, files));

test("clean restores renamed type parameters, drops declare and uses two-space indent", () => {
  assert.equal(clean("declare class A<T$1> {\n    get value(): T$1;\n}"), "class A<T> {\n  get value(): T;\n}");
});

test("parseSpec reads a package and an optional entry", () => {
  assert.deepEqual(parseSpec("core"), { pkg: "core", entry: null });
  assert.deepEqual(parseSpec("core/automation"), { pkg: "core", entry: "./automation" });
});

test("fill replaces only block bodies, including empty and adjacent blocks", () => {
  const text = "intro\n<!-- api: core A -->\n<!-- /api -->\nmiddle\n<!-- api: core/web B C -->\nold\n<!-- /api -->\nend";
  const out = fill(text, (spec, names) => `[${spec}|${names}]`);
  assert.equal(out, "intro\n<!-- api: core A -->\n[core|A]\n<!-- /api -->\nmiddle\n<!-- api: core/web B C -->\n[core/web|B C]\n<!-- /api -->\nend");
  assert.equal(
    fill(out, (spec, names) => `[${spec}|${names}]`),
    out,
  );
});

test("clean drops bundler import namespaces whose numbers change between builds", () => {
  assert.equal(clean("ranges: readonly _audiorective_score4.RangeMark[];"), "ranges: readonly RangeMark[];");
  assert.equal(clean("x: _audiorective_score0.KeyMode;"), "x: KeyMode;");
});

test("render writes the doc, a clean signature without private members, and a member table", () => {
  const md = render(loaded(), "Knob", null, "@audiorective/fixture");
  assert.match(md, /^A knob value\./);
  assert.match(md, /class Knob<T> \{/);
  assert.doesNotMatch(md, /_hidden|T\$1/);
  assert.match(md, /\| `value` \| Current value\. \|/);
  assert.match(md, /\| `reset\(\)` \| Writes the default back\. \|/);
  assert.match(render(loaded(), "KnobOptions", null, "@audiorective/fixture"), /\| `min` \| Lowest value; a write below it is kept\. \|/);
});

test("a name re-exported from another entry is the same export, so no entry is needed", () => {
  assert.equal(pick(loaded().exports, "Knob", null, "@audiorective/fixture").entry, ".");
});

test("a name with two meanings asks for its entry, and the entry picks one", () => {
  const { exports } = loaded();
  assert.throws(
    () => pick(exports, "shared", null, "@audiorective/fixture"),
    /exported by @audiorective\/fixture, @audiorective\/fixture\/web with different meanings/,
  );
  assert.match(render(loaded(), "shared", "./web", "@audiorective/fixture"), /web meaning/);
});

test("a missing name and an empty marker fail with the name", () => {
  assert.throws(() => pick(loaded().exports, "Nope", null, "@audiorective/fixture"), /does not export Nope/);
  assert.throws(() => renderBlock("fixture", "  ", () => loaded()), /names no export/);
});

test("a subclass lists the params it declares as a type argument of its base, with their JSDoc", () => {
  assert.match(render(loaded(), "Gain", null, "@audiorective/fixture"), /\| `params\.volume` \| Linear output level\. \|/);
});

test("an array or tuple alias lists no member rows", () => {
  assert.doesNotMatch(render(loaded(), "Pair", null, "@audiorective/fixture"), /\| Member \|/);
});
