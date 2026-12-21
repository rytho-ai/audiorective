#!/usr/bin/env node
// Release evals: runs the audiorective skill's release set (evals/release-set.json) and compares it with the bars.
//
//   pnpm eval:release                     # the full run, before every release
//   pnpm eval:release --smoke             # 1 functional eval x 1 run and 2 trigger queries, to check the wiring
//   node evals/run_release_evals.mjs --out /tmp/release-evals   # where the raw runner JSON goes (default: a temp directory)
//
// NOT RUN IN CI. It needs a logged-in Claude Code CLI and spends real money (about US$7-8 for the full run, sonnet, 3 runs).
// Run it by hand and attach the printed summary to the release PR (AGENTS.md "Releasing").
//
// It composes the two existing runners (run_trigger_evals.mjs, run_functional_evals.mjs), reads their --json output, prints a
// short verdict with the total cost, and exits non-zero when any bar is missed. The trigger runner records no cost.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Judge the two runners' JSON against the set's bars. Returns `{ lines, failures, cost }`. */
export function judge(set, trigger, functional) {
  const failures = [];
  const lines = [];
  const pct = (xs) => (xs.length ? (100 * xs.filter((r) => r.pass).length) / xs.length : 100);

  const positives = trigger.results.filter((r) => r.should_trigger);
  const negatives = trigger.results.filter((r) => !r.should_trigger);
  const tp = pct(positives);
  const tn = pct(negatives);
  const tbars = set.trigger.bars;
  lines.push(
    `trigger    should ${tp.toFixed(0)}% (bar ${tbars.shouldTriggerPct}%)   shouldn't ${tn.toFixed(0)}% (bar ${tbars.shouldNotTriggerPct}%)`,
  );
  if (tp < tbars.shouldTriggerPct) failures.push(`should-trigger ${tp.toFixed(0)}% < ${tbars.shouldTriggerPct}%`);
  if (tn < tbars.shouldNotTriggerPct) failures.push(`shouldn't-trigger ${tn.toFixed(0)}% < ${tbars.shouldNotTriggerPct}%`);
  for (const r of trigger.results.filter((x) => x.errors?.length)) failures.push(`trigger query errored: ${r.query.slice(0, 60)}`);

  const scored = functional.results.filter((r) => !r.errors.length && r.expectations.some((e) => e.of > 0));
  const met = scored.reduce((n, r) => n + r.score, 0);
  const total = scored.reduce((n, r) => n + r.total, 0);
  const meanPct = total ? (100 * met) / total : 0;
  const routing = functional.results.filter((r) => !r.routingPassed);
  const incomplete = functional.results.filter((r) => r.errors.length);
  const fbars = set.functional.bars;
  lines.push(
    `functional ${meanPct.toFixed(1)}% expectations met (${met.toFixed(1)}/${total}; bar ${fbars.expectationsMetMeanPct}%, probe baseline 82.7%)   routing failures ${routing.length} (bar ${fbars.routingFailures})   incomplete ${incomplete.length}`,
  );
  if (meanPct < fbars.expectationsMetMeanPct) failures.push(`expectations met ${meanPct.toFixed(1)}% < ${fbars.expectationsMetMeanPct}%`);
  if (routing.length > fbars.routingFailures) failures.push(`routing failures on ${routing.map((r) => `#${r.id}`).join(", ")}`);
  if (incomplete.length > fbars.incompleteCalls) failures.push(`incomplete calls on ${incomplete.map((r) => `#${r.id}`).join(", ")}`);
  for (const r of functional.results.filter((x) => x.score < x.total)) lines.push(`  below full: #${r.id} ${r.score.toFixed(1)}/${r.total}`);

  const cost = functional.usage?.costUsd ?? functional.results.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  return { lines, failures, cost };
}

function run(args, label, outDir) {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, args, { cwd: resolve(here, ".."), stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (text += d));
    child.on("close", (code) => resolveRun({ code, text }));
    child.on("error", (e) => resolveRun({ code: 1, text: String(e) }));
  }).then((r) => {
    console.error(`${label}: runner exited ${r.code}`);
    if (!existsSync(join(outDir, `${label}.json`))) console.error(r.text.split("\n").slice(-15).join("\n"));
    return r;
  });
}

/** The argument lists for the two runners. Both measure on `set.model`; a runner left on the CLI's default model would test another model than the release set names. */
export function runnerArgs(set, { ids, runs, outDir, smoke }) {
  const triggerArgs = [
    "evals/run_trigger_evals.mjs",
    set.skill,
    "--runs",
    String(runs),
    "--model",
    set.model,
    "--json",
    join(outDir, "trigger.json"),
    ...(smoke ? ["--limit", "2"] : []),
  ];
  const functionalArgs = [
    "evals/run_functional_evals.mjs",
    set.skill,
    "--ids",
    ids.join(","),
    "--runs",
    String(runs),
    "--model",
    set.model,
    "--json",
    join(outDir, "functional.json"),
  ];
  return { triggerArgs, functionalArgs };
}

async function main() {
  const argv = process.argv.slice(2);
  const smoke = argv.includes("--smoke");
  const outIdx = argv.indexOf("--out");
  const outDir = outIdx >= 0 ? resolve(argv[outIdx + 1]) : mkdtempSync(join(tmpdir(), "release-evals-"));
  mkdirSync(outDir, { recursive: true });
  const set = JSON.parse(readFileSync(join(here, "release-set.json"), "utf8"));
  const runs = smoke ? 1 : set.runs;
  const ids = smoke ? [set.functional.ids[3]] : set.functional.ids; // smoke: eval 114, the cheapest and the routing check
  console.error(
    `${smoke ? "SMOKE " : ""}release evals for ${set.skill}: ${ids.length} functional evals x ${runs} runs (${set.model}), trigger set x ${runs} runs. Raw JSON in ${outDir}`,
  );

  const { triggerArgs, functionalArgs } = runnerArgs(set, { ids, runs, outDir, smoke });
  await Promise.all([run(triggerArgs, "trigger", outDir), run(functionalArgs, "functional", outDir)]);

  let trigger, functional;
  try {
    trigger = JSON.parse(readFileSync(join(outDir, "trigger.json"), "utf8"));
    functional = JSON.parse(readFileSync(join(outDir, "functional.json"), "utf8"));
  } catch (e) {
    console.error(`release evals: a runner wrote no JSON (${e.message}); see its output above.`);
    return 1;
  }
  const { lines, failures, cost } = judge(set, trigger, functional);
  console.log(`\nRelease evals${smoke ? " (SMOKE, not a release result)" : ""}: ${set.skill}, ${set.model}, ${runs} run(s)`);
  for (const l of lines) console.log(l);
  console.log(`cost       $${cost.toFixed(2)} (functional solver and grader; the trigger runner records no cost)`);
  console.log(failures.length ? `VERDICT    FAIL: ${failures.join("; ")}` : "VERDICT    PASS");
  return failures.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
