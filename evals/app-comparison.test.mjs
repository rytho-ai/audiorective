import test from "node:test";
import { anchors, slug as headingSlug } from "../scripts/lib/markdown.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { comparisonTasks, holdout, stageVariant } from "./app-comparison.mjs";
import { checkModules, summarize } from "./report-app-comparison.mjs";
import { createSkillReader } from "./codex-reader.mjs";
import { assertNoSymlinks, copyResolved } from "./stage_skill.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const skill = join(repo, "skills/audiorective");
const read = (path) => readFileSync(path, "utf8");
const apps = JSON.parse(read(join(repo, "apps/web/src/data/apps.json")));
function stage(t, variant) {
  const root = mkdtempSync(join(tmpdir(), "variant-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dest = join(root, "audiorective");
  let input = skill;
  if (!["H", "I", "J", "K", "L", "M"].includes(variant)) {
    // Exercise the old layout even in a shallow checkout without the baseline commit.
    input = mkdtempSync(join(tmpdir(), "baseline-"));
    t.after(() => rmSync(input, { recursive: true, force: true }));
    copyResolved(skill, input);
    const oldSections = [
      "Quick start",
      "Packages",
      "Easy to miss",
      "Choosing a capability",
      "Rules that always apply",
      "Common errors",
      "References",
    ];
    writeFileSync(
      join(input, "SKILL.md"),
      read(join(skill, "SKILL.md")).split("## Choose what to read")[0] + oldSections.map((x) => "## " + x + "\n").join(""),
    );
  }
  stageVariant(variant, input, dest);
  assertNoSymlinks(root);
  return dest;
}

test("the comparison has one fixed task set and no reference prerequisites", () => {
  const items = comparisonTasks(JSON.parse(read(join(repo, "evals/audiorective/evals.json"))).evals);
  assert.equal(new Set(items.map((x) => x.id)).size, 20);
  assert.equal(items.filter((x) => holdout.includes(x.id)).length, 5);
  for (const item of items) assert(!item.required_references && item.expectations.length);
});

test("A has no skill, B through D have distinct guides and E has app guides only", (t) => {
  assert(!existsSync(stage(t, "A")));
  const bodies = new Set();
  for (const variant of "BCDE") {
    const dest = stage(t, variant);
    bodies.add(read(join(dest, "SKILL.md")));
    assert(existsSync(join(dest, "references", "daw.md")));
    assert.equal(existsSync(join(dest, "references", "apps.md")), variant === "E");
    for (const { slug } of apps) {
      const app = join(dest, "references", "apps", slug);
      assert.equal(existsSync(join(app, "README.md")), variant === "E");
      assert(!existsSync(join(app, "src")));
    }
  }
  assert.equal(bodies.size, 4);
});

test("The installed skill includes each guide and resolves every source link to the actual implementation", (t) => {
  const dest = stage(t, "J");
  const reader = createSkillReader({ root: join(dest, "..") });
  const index = read(join(dest, "references/apps.md"));
  assert.deepEqual(readdirSync(join(dest, "references/apps")).sort(), apps.map((a) => a.slug).sort());
  function verifyLinks(dir, markdown) {
    for (const [, target, anchor] of markdown.matchAll(/\]\(([^)#]+)(?:#([^)]+))?\)/g)) {
      if (target.startsWith("https://")) continue;
      const path = posix.join(dir, target);
      const result = reader.call("read_file", { path });
      assert(!result.isError, path);
      if (anchor) assert(anchors(result.content[0].text).has(decodeURIComponent(anchor)), path + "#" + anchor);
    }
  }
  verifyLinks("audiorective/references", index);
  for (const { title, slug } of apps) {
    const guide = read(join(dest, "references/apps", slug, "README.md"));
    verifyLinks("audiorective/references/apps/" + slug, guide);
    const row = index.split("\n").find((line) => line.startsWith("- [" + title + "](./apps/" + slug + "/README.md)"));
    assert(row, slug);
    const patterns = guide.split("## Patterns to Explore")[1].split("\n## ")[0].split(/^### /m).slice(1);
    assert(patterns.length, slug);
    for (const pattern of patterns) {
      const heading = pattern.split("\n")[0].trim();
      assert(row.includes("[" + heading + "](./apps/" + slug + "/README.md#" + headingSlug(heading) + ")"), heading);
      const links = pattern.trimEnd().split("\n").at(-1);
      assert.match(
        links,
        /^\[[^\]]+\]\(\.\.\/\.\.\/[^/)]*\.md(?:#[^)]*)?\) · .*\]\(\.\/src\//,
        slug + " needs package then source links for " + heading,
      );
    }
    const flow = guide.match(/^## How it works\n([\s\S]+?)^## Patterns to Explore$/m)?.[1];
    assert(flow, slug);
    const sources = new Set([...flow.matchAll(/\]\(\.\/(src\/[^)#]+)/g)].map((match) => match[1]));
    assert(sources.size >= 2, slug + " needs a source and its collaborator");
    const links = [...guide.matchAll(/\]\(\.\/(src\/[^)#]+)(?:#[^)]*)?\)/g)];
    assert(links.length > 0, slug);
    for (const [, file] of links) {
      const path = "audiorective/references/apps/" + slug + "/" + file;
      const result = reader.call("read_file", { path });
      assert(!result.isError, path);
      assert.equal(result.content[0].text, read(join(repo, "apps", slug, file)), path);
    }
  }
});

test("strict type checks reject invented APIs, missing code and suppressed errors", () => {
  const block = (code) => "```ts\n" + code + "\n```";
  const good = block('import {Project} from "@audiorective/daw"; export const project=new Project();');
  const bad = block('import {Project} from "@audiorective/daw"; new Project().invented();');
  const checks = checkModules([good, bad, "", block("// @ts-nocheck\nlet x: string = 0;"), good + "\n" + bad]);
  assert.deepEqual(
    checks.map((x) => x.compiled),
    [true, false, false, false, false],
  );
  assert(checks[1].diagnostics.includes("TS2339"));
});

test("incomplete grades are counted separately and cannot inflate pass counts", () => {
  const trial = {
    solverUsage: { tokens: { input: 1, cacheCreation: 2, cacheRead: 3, output: 4 }, reads: [], toolCalls: {} },
    elapsedMs: 10,
    grades: [{ passed: true }],
  };
  const file = { comparison: "A", results: [{ id: 39, total: 1, trials: [trial, { error: "timeout" }], answers: ["", null] }] };
  const {
    summary: [result],
  } = summarize([file]);
  assert.equal(result.attempts, 2);
  assert.equal(result.graded, 1);
  assert.equal(result.score, 1);
  assert.equal(result.tokens, 10);
  assert.equal(result.compiled, 0);
  assert.throws(() => summarize([file, file]), /Duplicate/);
});

test("the skill and capabilities route DJ cueing to the actual mixer recipes", (t) => {
  const dest = stage(t, "J");
  const guide = read(join(dest, "references/effects-mixing.md"));
  assert(anchors(guide).has("dj-mixer-recipes"));
  assert(anchors(guide).has("headphone-cue-a-second-output-device"));
  assert(read(join(dest, "SKILL.md")).includes("(references/effects-mixing.md#dj-mixer-recipes)"));
  const dj = read(join(dest, "references/capabilities.md"))
    .split("\n")
    .find((line) => line.includes("DJ mixer recipes"));
  assert(dj?.includes("effects-mixing.md"));
});

test("the main skill routes to references without embedding app catalogs", (t) => {
  const dest = stage(t, "J");
  const body = read(join(dest, "SKILL.md"));
  assert.match(body, /references\/apps\.md/);
  assert.match(body, /references\/capabilities\.md/);
  for (const [, target] of body.matchAll(/\]\((references\/[^)#]+)/g)) assert(existsSync(join(dest, target)), target);
  assert.doesNotMatch(body, /references\/apps\/[a-z-]+\/README\.md/);
  assert(!read(join(stage(t, "H"), "SKILL.md")).includes("## Interaction examples"));
  for (const { slug } of apps) assert(!body.includes("references/apps/" + slug + "/src/"), slug);
  assert(checkModules([body])[0].compiled);
});
test("the extra inline comparison and source comparison both expose files", (t) => {
  for (const variant of ["F", "G"]) {
    const dest = stage(t, variant);
    assert(existsSync(join(dest, "references/apps/dj-booth/src/engine/phones.ts")));
    assert.equal(read(join(dest, "SKILL.md")).includes("references/apps/dj-booth/README.md"), variant === "G");
  }
});

test("first-module TypeScript, fence compliance and the original gate are independent", () => {
  const block = (code) => "```ts\n" + code + "\n```";
  const good = block("export function start() {}");
  const bad = block("export const x: number = 'wrong';");
  const checks = checkModules([
    good,
    good + "\n" + bad,
    bad + "\n" + good,
    bad,
    good + "\n```js\nstart()\n```",
    block("// @ts-ignore\n" + "missing()"),
    "",
    block(""),
  ]);
  assert.deepEqual(
    checks.map((c) => [c.mainCompiled, c.singleFence, c.compiled]),
    [
      [true, true, true],
      [true, false, false],
      [false, false, false],
      [false, true, false],
      [true, false, true],
      [null, true, false],
      [null, false, false],
      [null, false, false],
    ],
  );
  assert.deepEqual(checks[2].diagnostics, ["TS2322"]);
});

test("API scores use explicit toolkit criteria, never import presence or unrelated behavior", () => {
  const panel = comparisonTasks(JSON.parse(read(join(repo, "evals/audiorective/evals.json"))).evals);
  const results = panel.map(({ id, expectations }) => ({
    id,
    total: expectations.length,
    expectations: expectations.map((text) => ({ text })),
    trials: [{ grades: expectations.map((_, i) => ({ passed: id === 203 && i === 2 })) }, { error: "timeout" }],
    answers: ["```ts\nexport const x=1;\n```", null],
  }));
  const input = [{ comparison: "J", results }];
  const {
    totals: [all],
    rows,
  } = summarize(input);
  assert.equal(all.graded, 20);
  assert.equal(all.apiGraded, 15);
  assert.equal(all.apiScore, 0.0667);
  assert.equal(all.mainChecked, 20);
  assert.equal(all.singleFence, 20);
  const cue = rows.find((r) => r.id === 203);
  assert.equal(cue.apiScore, 1);
  assert.equal(cue.score, 1 / 3);
  assert.equal(rows.find((r) => r.id === 202).apiScore, null);
  assert.equal(rows.find((r) => r.id === 203 && r.run === 2).apiScore, null);
  results.find((r) => r.id === 203).expectations[2].text = "New criterion";
  assert.throws(() => summarize(input), /API rubric changed/);
});

test("discovery varies only the package request and app access varies only the references and their routes", (t) => {
  const cases = JSON.parse(read(join(repo, "evals/audiorective/evals.json"))).evals;
  const [k, l, m] = ["K", "L", "M"].map((v) => comparisonTasks(cases, v));
  assert.deepEqual(l, m);
  assert.equal(k.length, 20);
  for (const [i, task] of k.entries()) {
    assert.doesNotMatch(task.prompt, /audiorective|self-contained/i);
    assert.match(task.prompt, /Package imports are allowed/);
    assert.equal(
      l[i].prompt,
      task.prompt.replace(
        " Package imports are allowed.",
        " Use public @audiorective/* packages for the audio implementation. Package imports are allowed.",
      ),
    );
    assert.deepEqual(task.expectations, l[i].expectations);
  }
  const [discovery, api, full] = ["K", "L", "M"].map((v) => stage(t, v));
  assert.equal(read(join(discovery, "SKILL.md")), read(join(api, "SKILL.md")));
  assert.equal(read(join(full, "SKILL.md")), read(join(skill, "SKILL.md")));
  for (const dir of [discovery, api]) {
    assert.doesNotMatch(read(join(dir, "SKILL.md")), /references\/apps/);
    for (const name of ["apps", "apps.md"]) assert(!existsSync(join(dir, "references", name)));
    for (const name of readdirSync(join(full, "references"))) {
      if (name === "apps.md" || name === "apps") continue;
      assert.equal(read(join(dir, "references", name)), read(join(full, "references", name)), name);
    }
  }
  const files = ["K", "L", "M"].map((comparison, i) => {
    const { id, prompt, expectations } = [k, l, m][i][0];
    return {
      comparison,
      results: [
        {
          id,
          prompt,
          total: expectations.length,
          expectations: expectations.map((text) => ({ text })),
          trials: [{ error: "timeout" }],
          answers: [null],
        },
      ],
    };
  });
  assert.deepEqual(
    summarize(files).totals.map((s) => s.variant),
    ["K", "L", "M"],
  );
  files[2].results[0].prompt = k[0].prompt;
  assert.throws(() => summarize(files), /Mismatched controlled task/);
});
