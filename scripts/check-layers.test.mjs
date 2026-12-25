import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLayers, loadWorkspace, parseImports } from "./check-layers.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dep = (...names) => ({ dependencies: Object.fromEntries(names.map((n) => [`@audiorective/${n}`, "workspace:^"])) });

/** Manifests that declare exactly what the clean fixture imports. */
const manifests = {
  core: {},
  clock: dep("core"),
  player: dep("core"),
  sequencer: dep("core"),
  widgets: dep("core", "midi", "player"),
  daw: dep("core", "midi", "effects", "player", "score"),
  score: dep(),
};

const clean = {
  "packages/core/src/index.ts": `export const x = 1;`,
  "packages/clock/src/index.ts": `import { x } from "@audiorective/core";`,
  "packages/player/src/WavePlayer.ts": `import "@audiorective/core"; import { s } from "./source";`,
  "packages/player/src/source.ts": `export const s = 1;`,
  "packages/sequencer/src/StepSequencer.ts": `import "@audiorective/core"; import "./notation";`,
  "packages/sequencer/src/notation.ts": `export const n = 1;`,
  "packages/widgets/src/a.ts": `import type { P } from "@audiorective/player";\nimport "@audiorective/core"; import "@audiorective/midi";`,
  "packages/daw/src/project.ts": `import "./model"; import "@audiorective/core"; import "@audiorective/midi";`,
  "packages/daw/src/model.ts": `import "@audiorective/effects/equalizer-bands";`,
  "packages/daw/src/dawproject.ts": `import "./project"; import "fflate";`,
  "packages/daw/src/runtime.ts": `import "./project"; import "@audiorective/player";`,
  "packages/daw/src/compose.ts": `import "./runtime"; import "./dawproject";`,
  "packages/daw/src/index.ts": `export * from "./compose";`,
  "packages/daw/src/score/index.ts": `import "@audiorective/score"; import "../project";`,
  "packages/score/src/index.ts": `export * from "./meter";`,
  "packages/score/src/meter.ts": `export const m = 1;`,
};

const run = (overrides, m = manifests) => checkLayers({ files: { ...clean, ...overrides }, manifests: m });
const rules = (vs) => vs.map((x) => x.rule);

test("an app importing an /internal entry is a violation; a sibling package may", () => {
  const vs = run({ "apps/studio/src/main.ts": `import { leadPoints } from "@audiorective/core/internal";` });
  assert.equal(vs.length, 1);
  assert.match(vs[0].rule, /apps must not import an \/internal entry/);
  assert.deepEqual(run({ "packages/widgets/src/b.ts": `import { leadPoints } from "@audiorective/core/internal";` }), []);
});

test("clean fixture passes", () => {
  assert.deepEqual(run({}), []);
});

test("parser handles multi-line, type-only, export-from and dynamic imports", () => {
  const imps = parseImports(
    `// import "nope"\nimport {\n a,\n b\n} from "x";\nimport type { T } from "y";\nimport { type U } from "z";\nexport * from "w";\nconst m = await import("v");`,
  );
  assert.deepEqual(
    imps.map((i) => [i.specifier, i.line, i.typeOnly]),
    [
      ["x", 2, false],
      ["y", 6, true],
      ["z", 7, true],
      ["w", 8, false],
      ["v", 9, false],
    ],
  );
});

const cases = [
  ["1 core imports a package", { "packages/core/src/index.ts": `import "@audiorective/clock";` }, /core imports no/],
  ["2 clock imports effects", { "packages/clock/src/index.ts": `import "@audiorective/effects";` }, /clock may import only/],
  [
    "3 capability imports another package",
    { "packages/sequencer/src/StepSequencer.ts": `import "@audiorective/player";` },
    /sequencer may import only/,
  ],
  ["3 capability helper imports the entry", { "packages/player/src/source.ts": `import "./index";` }, /helpers must not import the package entry/],
  ["3 capability unlisted helper", { "packages/sequencer/src/StepSequencer.ts": `import "./source";` }, /allowlisted private helpers/],
  ["3 capability unclassified file", { "packages/sequencer/src/Extra.ts": `` }, /unclassified sequencer file/],
  ["4 widgets value import from player", { "packages/widgets/src/a.ts": `import { P } from "@audiorective/player";` }, /import type/],
  ["4 widgets imports daw", { "packages/widgets/src/a.ts": `import type { P } from "@audiorective/daw";` }, /never import @audiorective\/daw/],
  ["5 project imports runtime", { "packages/daw/src/project.ts": `import "./runtime";` }, /only other project files/],
  ["5 project imports effects root", { "packages/daw/src/project.ts": `import "@audiorective/effects";` }, /project files may import only/],
  ["5 codec imports runtime", { "packages/daw/src/dawproject.ts": `import "./runtime";` }, /codec files may import only/],
  ["5 runtime imports codec", { "packages/daw/src/runtime.ts": `import "./dawproject";` }, /must not import the DAWproject codec/],
  ["5 daw imports widgets", { "packages/daw/src/runtime.ts": `import "@audiorective/widgets";` }, /never imports @audiorective\/widgets/],
  ["5 mcp imports codec", { "packages/daw/src/mcp.ts": `import "./dawproject";` }, /mcp files must not import the DAWproject codec/],
  ["5 mcp imports midi", { "packages/daw/src/mcp.ts": `import "@audiorective/midi";` }, /mcp files may import only/],
  ["5 mcp page imports ws", { "packages/mcp/src/page.ts": `import { WebSocket } from "ws";` }, /mcp page entry files/],
  ["5 mcp page imports node", { "packages/mcp/src/protocol.ts": `import { createHash } from "node:crypto";` }, /mcp page entry files/],
  ["5 mcp page imports security", { "packages/mcp/src/page.ts": `import "./security";`, "packages/mcp/src/security.ts": `` }, /mcp page entry files/],
  ["5 mcp imports audiorective", { "packages/mcp/src/index.ts": `import "@audiorective/core";` }, /mcp imports no @audiorective/],
  ["5 unclassified daw file", { "packages/daw/src/new-thing.ts": `` }, /unclassified daw file/],
  ["6 score imports a package", { "packages/score/src/meter.ts": `import "@audiorective/core";` }, /score imports no @audiorective/],
  ["6 score imports midi", { "packages/score/src/meter.ts": `import type { N } from "@audiorective/midi";` }, /score imports no @audiorective/],
  ["6 daw score imports runtime", { "packages/daw/src/score/sync.ts": `import "../runtime";` }, /daw score files may import only project files/],
  ["6 daw score imports the codec", { "packages/daw/src/score/sync.ts": `import "../dawproject";` }, /daw score files may import only project files/],
  [
    "6 daw score imports effects",
    { "packages/daw/src/score/sync.ts": `import "@audiorective/effects";` },
    /daw score files may import only core\* and @audiorective\/score/,
  ],
  [
    "6 project imports score",
    { "packages/daw/src/project.ts": `import "./score/sync";`, "packages/daw/src/score/sync.ts": `` },
    /only other project files/,
  ],
  ["6 runtime imports the score entry", { "packages/daw/src/runtime.ts": `import "@audiorective/score";` }, /DAW_RUNTIME_CAPABILITIES/],
];
for (const [name, files, re] of cases) {
  test(`rule ${name}`, () => {
    const vs = run(files);
    assert.ok(
      rules(vs).some((r) => re.test(r)),
      `expected ${re}, got ${JSON.stringify(vs)}`,
    );
  });
}

test("daw/score may import its own files, project files and @audiorective/score", () => {
  const vs = run({
    "packages/daw/src/score/index.ts": `export * from "./sync";`,
    "packages/daw/src/score/sync.ts": `import { Project } from "../project"; import "@audiorective/score"; import "@audiorective/score/musicxml"; import "./index";`,
  });
  assert.deepEqual(vs, []);
});

test("rule 6 undeclared and unused dependencies", () => {
  const undeclared = run({}, { ...manifests, clock: {} });
  assert.ok(rules(undeclared).some((r) => /missing from dependencies/.test(r)));
  const unused = run({}, { ...manifests, clock: dep("core", "effects") });
  assert.ok(rules(unused).some((r) => /never imported/.test(r)));
});

test("analysis: the beats entry may import the root and its helpers; a helper may not import either entry", () => {
  const analysis = {
    "packages/analysis/src/index.ts": `import "@audiorective/core";`,
    "packages/analysis/src/beats.ts": `import "@audiorective/core"; import "./index"; import "./beat-this/mel";`,
    "packages/analysis/src/beat-this/mel.ts": `import "./tempo";`,
    "packages/analysis/src/beat-this/tempo.ts": `export const t = 1;`,
  };
  const withAnalysis = { ...manifests, analysis: dep("core") };
  assert.deepEqual(run(analysis, withAnalysis), []);
  const helperImportsEntry = run({ ...analysis, "packages/analysis/src/beat-this/tempo.ts": `import "../beats";` }, withAnalysis);
  assert.ok(
    rules(helperImportsEntry).some((r) => /relative imports are limited|must not import the package entry/.test(r)),
    JSON.stringify(helperImportsEntry),
  );
  const stray = run({ ...analysis, "packages/analysis/src/other.ts": `export const o = 1;` }, withAnalysis);
  assert.ok(rules(stray).some((r) => /unclassified analysis file/.test(r)));
});

test("daw runtime may import the listed capability packages (analysis among them) and no other", () => {
  const withDeps = { ...manifests, daw: dep("core", "midi", "effects", "player", "analysis", "sequencer", "score"), analysis: dep() };
  const files = (extra) => ({
    "packages/analysis/src/index.ts": `export const a = 1;`,
    "packages/sequencer/src/StepSequencer.ts": `import "@audiorective/core"; import "./notation";`,
    "packages/daw/src/runtime.ts": `import "./project"; import "@audiorective/player"; ${extra}`,
  });
  assert.deepEqual(
    run(files(`import "@audiorective/analysis";`), { ...withDeps, daw: dep("core", "midi", "effects", "player", "analysis", "score") }),
    [],
  );
  const vs = run(files(`import "@audiorective/sequencer";`), withDeps);
  assert.ok(
    rules(vs).some((r) => /DAW_RUNTIME_CAPABILITIES/.test(r)),
    JSON.stringify(vs),
  );
});

test("apps must not time repeating sound by hand", () => {
  const app = "apps/toy/src/main.js";
  const kinds = (source, file = app) => run({ [file]: source }).map((v) => v.rule.match(/their own (.+) \(docs/)?.[1]);
  const loop = "// steps\nwhile (due < ac.currentTime + 0.065) {\n  pluck(due);\n}";
  assert.deepEqual(kinds(loop), ["look-ahead loop"]);
  assert.equal(run({ [app]: loop })[0].line, 2);
  // as Glass Trumpet, Music Pinball, Glass Piano and Guitar Studio had it
  assert.deepEqual(kinds("next = now + duration;\nsetInterval(advance, 12);"), ["time of the next note", "page timer"]);
  assert.deepEqual(kinds("note.next += period * passes;"), ["time of the next note"]);
  assert.deepEqual(kinds("setInterval(() => {\n  if (playing) schedule();\n}, 30);"), ["page timer"]);
  assert.deepEqual(kinds("demo = window.setInterval(next, 295);"), ["page timer"]);
  // clock reads, meters and hold-to-repeat controls are not notes
  assert.deepEqual(kinds("while (drops.length && drops[0].at < ac.currentTime - 0.94) drops.shift();"), []);
  assert.deepEqual(kinds("setInterval(changeBreath, 16);\nsetInterval(showLatency, 1000);\nconst nextRow = row + 1;"), []);
  // an exception covers one kind in one file
  assert.deepEqual(kinds(loop, "apps/earshot-gallery/src/engine/processors.ts"), []);
  assert.deepEqual(kinds("nextSky = ac.currentTime + 12;\nsetInterval(schedule, 60);", "apps/singing-garden/src/main.js"), ["page timer"]);
});

test("repository at HEAD is clean", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  assert.deepEqual(checkLayers(loadWorkspace(root)), []);
});
