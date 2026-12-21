import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { judge, runnerArgs } from "./run_release_evals.mjs";

const set = JSON.parse(readFileSync(new URL("./release-set.json", import.meta.url), "utf8"));
const func = (score, extra = {}) => ({
  usage: { costUsd: 1.5 },
  results: [{ id: 1, score, total: 5, errors: [], routingPassed: true, expectations: [{ of: 3 }], ...extra }],
});
const trig = (pass = true) => ({
  results: [
    { should_trigger: true, pass, query: "q1", errors: [] },
    { should_trigger: false, pass: true, query: "q2", errors: [] },
  ],
});

test("meeting every bar passes and reports the cost", () => {
  const v = judge(set, trig(), func(4.5));
  assert.deepEqual(v.failures, []);
  assert.equal(v.cost, 1.5);
});

test("each missed bar is a failure", () => {
  assert.equal(judge(set, trig(false), func(4.5)).failures.length, 1);
  assert.equal(judge(set, trig(), func(3)).failures.length, 1);
  assert.equal(judge(set, trig(), func(4.5, { routingPassed: false })).failures.length, 1);
  assert.equal(judge(set, trig(), func(4.5, { errors: ["timeout"] })).failures.includes("incomplete calls on #1"), true);
});

test("the release set names the probe evals and the bars", () => {
  assert.deepEqual(set.functional.ids.slice(0, 10), [151, 152, 153, 114, 16, 19, 70, 20, 25, 94]);
  assert.equal(set.model, "sonnet");
  assert.equal(set.runs, 3);
});

test("both runners measure on the release set's model", () => {
  const { triggerArgs, functionalArgs } = runnerArgs(
    { skill: "audiorective", model: "pinned" },
    { ids: [1], runs: 3, outDir: "/tmp/x", smoke: false },
  );
  for (const args of [triggerArgs, functionalArgs]) assert.equal(args[args.indexOf("--model") + 1], "pinned");
});
