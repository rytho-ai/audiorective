#!/usr/bin/env node
// API affordance evals: how well do coding agents guess an API's shape?
//
//   node evals/run_guess_evals.mjs evals/affordance/step-sequencer.json --mode desire --runs 3 --json /tmp/desire.json
//   node evals/run_guess_evals.mjs evals/affordance/step-sequencer.json --mode guess --variant /path/to/variant.d.ts --runs 3
//
// desire: the solver is told a library exists and invents the API it would expect. No compile,
//         no grading; one clustering call per task groups the samples by API shape.
// guess:  the solver gets only a variant's .d.ts. Its code is type-checked with tsc, then a
//         separate grader (never told which variant) scores it against the task's expectations.
//
// Solver, grader and clustering calls use Claude (default) or Codex, with no tools,
// skills or history and a minimal instruction prompt. Requires the selected CLI and login.
// Codex requires explicit --model and --reasoning-effort; USD billing is unavailable.
//
// Options: --mode desire|guess   --variant <file.d.ts> (guess)   --ids T1,T2   --runs <n> (3)
//          --concurrency <n> (4)   --model <id>   --grader-model <id>   --timeout <seconds> (300)
//          --context <file.d.ts> (desire: show the existing API of other packages; the solver invents a NEW package that fits it)
//          --json <out-file>   --md <out-file> (desire: markdown cluster report)
//          --regrade <results.json> (guess: re-grade the stored samples of an earlier run with the
//          current grader and compile check; no solver calls)
//          --checks-only <results.json> (guess: re-run only the deterministic checks on the stored
//          samples; no solver, grader or tsc calls; the stored LLM verdicts are kept for comparison)
//
// Deterministic checks: a task may carry `checks`, each bound to one expectation by index:
//   { "expectation": 1, "label": "...", "all": [re, ...], "any": [re, ...], "none": [re, ...] }
// The check passes when every `all` pattern matches, at least one `any` pattern matches (if any are
// given) and no `none` pattern matches, tested against the sample's code with comments stripped.
// A check overrides the LLM verdict for its expectation (both are recorded). Patterns are regex
// sources with placeholders: `{sN}` is task step N as an index in the variant's numbering, and
// `{call:N}` matches any common call shape addressing step N (`steps[i]`, `.set(i`, `setStep(i`,
// `step(i`, `at(i`, `getStep(i`, `<ar-step step="i"` / `index="i"`). The variant declares its base
// with a first-line `// @step-base 0|1` comment in its .d.ts (stripped before the solver or grader
// sees it). A variant without the declaration gets no checks.

import { spawn, spawnSync } from "node:child_process";
import { createUsageTracker, printUsageReport, usageJson } from "./usage.mjs";
import { callCodex, codexUsageJson, printCodexUsageReport } from "./codex-call.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");

const args = process.argv.slice(2);
const flagsWithValue = new Set([
  "mode",
  "backend",
  "reasoning-effort",
  "variant",
  "context",
  "ids",
  "runs",
  "concurrency",
  "model",
  "grader-model",
  "timeout",
  "json",
  "md",
  "regrade",
  "checks-only",
]);
const suitePath = args.find((a, i) => !a.startsWith("--") && !(args[i - 1]?.startsWith("--") && flagsWithValue.has(args[i - 1].slice(2))));
const usage = (msg) => {
  if (msg) console.error(`error: ${msg}`);
  console.error(
    "usage: node evals/run_guess_evals.mjs <suite.json> --mode desire|guess [--variant f.d.ts] [--context f.d.ts] [--ids T1,T2] [--runs n] [--concurrency n] [--backend claude|codex] [--model m] [--reasoning-effort e] [--grader-model m] [--timeout s] [--json f] [--md f] [--regrade results.json] [--checks-only results.json]",
  );
  process.exit(2);
};
if (!suitePath) usage();
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const positiveInt = (name, fallback) => {
  const raw = opt(name, fallback);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) usage(`--${name} must be a positive integer, got ${JSON.stringify(raw)}`);
  return n;
};
const checksOnlyPath = opt("checks-only", null);
const mode = opt("mode", checksOnlyPath ? "guess" : null);
if (mode !== "desire" && mode !== "guess") usage("--mode must be desire or guess");
const runs = positiveInt("runs", 3);
const concurrency = positiveInt("concurrency", 4);
const timeoutMs = positiveInt("timeout", 300) * 1000;
const jsonOut = opt("json", null);
const mdOut = opt("md", null);
const regradePath = opt("regrade", checksOnlyPath);
if (checksOnlyPath && opt("regrade", null)) usage("use --regrade or --checks-only, not both");
if (regradePath && mode !== "guess") usage("--regrade needs --mode guess");
if (regradePath && !existsSync(regradePath)) usage(`--regrade file not found: ${regradePath}`);
const stored = regradePath ? JSON.parse(readFileSync(regradePath, "utf8")) : null;
const backend = opt("backend", checksOnlyPath ? (stored?.backend ?? "claude") : "claude");
if (backend !== "claude" && backend !== "codex") usage("--backend must be claude or codex");
const model = opt("model", stored?.model ?? null);
const graderModel = opt("grader-model", model);
const reasoningEffort = opt("reasoning-effort", stored?.reasoningEffort ?? null);
if (backend === "codex" && !checksOnlyPath && (!model || !reasoningEffort)) usage("--backend codex requires explicit --model and --reasoning-effort");
if (backend === "claude" && args.includes("--reasoning-effort")) usage("--reasoning-effort is only supported with --backend codex");
if (stored && (stored.backend ?? "claude") !== backend) usage("stored results use a different backend; re-run control and candidate separately");
if (stored?.model && stored.model !== model) usage("regrading cannot relabel the stored solver model");
if (stored?.reasoningEffort && stored.reasoningEffort !== reasoningEffort) usage("regrading cannot relabel the stored solver reasoning effort");
if (jsonOut && existsSync(jsonOut)) {
  let previous;
  try {
    previous = JSON.parse(readFileSync(jsonOut, "utf8"));
  } catch {}
  if (previous?.results && (previous.backend ?? "claude") !== backend)
    usage("refusing to overwrite another backend's results; choose a separate --json file");
}

const ids = opt("ids", null)
  ?.split(",")
  .map((s) => s.trim());
const variantPath = opt("variant", checksOnlyPath && stored?.variant ? resolve(stored.variant) : null);
if (mode === "guess" && (!variantPath || !existsSync(variantPath))) usage("guess mode needs --variant <existing file.d.ts>");
const contextPath = opt("context", null);
if (contextPath && mode !== "desire") usage("--context needs --mode desire");
if (contextPath && !existsSync(contextPath)) usage(`--context file not found: ${contextPath}`);
const contextDts = contextPath ? readFileSync(contextPath, "utf8") : null;
const variantRaw = mode === "guess" ? readFileSync(variantPath, "utf8") : null;
const STEP_BASE_LINE = /^[ \t]*\/\/[ \t]*@step-base[ \t]+([01])[ \t]*\r?\n?/m;
const stepBase = variantRaw ? Number(variantRaw.match(STEP_BASE_LINE)?.[1] ?? NaN) : NaN; // NaN: undeclared
const variantDts = variantRaw?.replace(STEP_BASE_LINE, "") ?? null; // the declaration never reaches the solver

const suite = JSON.parse(readFileSync(resolve(suitePath), "utf8"));
let tasks = suite.tasks;
if (ids) tasks = tasks.filter((t) => ids.includes(t.id));
if (tasks.length === 0) usage("no matching tasks");

// TypeScript from the repo (any workspace package, or the pnpm store).
function findTsc() {
  const candidates = [
    ...["core", "clock", "effects", "player", "midi", "workspace"].map((p) => join(repoRoot, "packages", p, "node_modules/typescript/bin/tsc")),
    join(repoRoot, "node_modules/typescript/bin/tsc"),
    join(repoRoot, "node_modules/.pnpm/typescript@5.9.3/node_modules/typescript/bin/tsc"),
  ];
  return candidates.find(existsSync);
}
const tsc = mode === "guess" && !checksOnlyPath ? findTsc() : null;
if (mode === "guess" && !checksOnlyPath && !tsc) usage("could not find the repo's TypeScript (run pnpm install)");

const env = { ...process.env };
delete env.CLAUDECODE; // allow nesting claude -p inside a Claude Code session

const tmpDirs = [];
const scratch = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};
const emptyDir = scratch("guess-eval-");

const SYSTEM_PROMPT = "You are a helpful assistant. Answer exactly in the format requested.";

// Usage of every completed call, by role, for the token and cost breakdown.
const usageByRole = { solver: [], grader: [], cluster: [] };

// One tool-less `claude -p` call. Resolves to { text, costUsd } or { error }.
function claude(prompt, useModel, role = "solver") {
  return new Promise((done) => {
    const argv = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--max-turns",
      "1",
      "--strict-mcp-config",
      "--tools",
      "",
      "--disable-slash-commands",
      "--setting-sources",
      "",
      "--no-session-persistence",
      "--system-prompt",
      SYSTEM_PROMPT,
    ];
    if (useModel) argv.push("--model", useModel);
    const child = spawn("claude", argv, { cwd: emptyDir, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let result = null;
    let timedOut = false;
    let spawnError = null;
    const tracker = createUsageTracker();
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (e) => (spawnError = e));
    child.stderr.on("data", (c) => (err += c));
    child.stdout.on("data", (chunk) => {
      out += chunk;
      let nl;
      while ((nl = out.indexOf("\n")) !== -1) {
        const line = out.slice(0, nl);
        out = out.slice(nl + 1);
        try {
          const event = JSON.parse(line);
          if (event.type === "result") result = event;
          tracker.feed(event);
        } catch {}
      }
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (spawnError) return done({ error: `could not start claude: ${spawnError.message}` });
      if (timedOut) return done({ error: `timed out after ${timeoutMs / 1000}s` });
      if (!result) return done({ error: `claude exited without a result (code ${code}, signal ${signal}) ${err.slice(0, 200)}` });
      if (result.is_error || result.terminal_reason === "api_error" || result.api_error)
        return done({ error: `claude reported ${result.api_error ?? result.result ?? result.terminal_reason ?? "an error"}` });
      if (result.subtype !== "success") return done({ error: `claude reported ${result.subtype}` });
      const usage = tracker.finish(result);
      usageByRole[role].push(usage);
      done({ text: String(result.result ?? ""), costUsd: result.total_cost_usd ?? 0, usage });
    });
  });
}

// Codex accounting stays separate: its CLI reports tokens but no USD billing.
async function callModel(prompt, useModel, role = "solver") {
  if (backend === "claude") return claude(prompt, useModel, role);
  const result = await callCodex({ prompt, model: useModel, reasoningEffort, systemPrompt: SYSTEM_PROMPT, timeoutMs, env });
  usageByRole[role].push(result.usage);
  return result;
}
const addCost = (a, b) => (a === null || b === null ? null : a + b);

// ---- prompts ---------------------------------------------------------------

const DESIRE_INTRO =
  "Assume a TypeScript library for building web-audio apps exists (packages under `@audiorective/…`). You don't know its API. Write the code you would *expect* to write with it for the task below — invent the API you'd naturally reach for. Reply with one ```ts block (and an ```html block only if your API is markup-based), no explanation.";
const GUESS_INTRO =
  "You are using `@audiorective/*`. Its complete public API is the type declarations below; there are no other docs. Write the code for the task using only this API (plus standard Web Audio/DOM). Reply with one ```ts block (and ```html if needed), no explanation.";

const DESIRE_CONTEXT_INTRO =
  "You are using the TypeScript web-audio toolkit `@audiorective/*`. Its existing API (other packages) is below. The task needs a capability none of these packages offers yet. Write the code you would *expect* to write for the task using a NEW package for that capability that fits with the existing API: invent the new package's API, and reuse the existing packages wherever that is natural. Reply with one ```ts block (and an ```html block only if your API is markup-based), no explanation.";

const solverPrompt = (task) =>
  mode === "desire" && contextDts
    ? `${DESIRE_CONTEXT_INTRO}\n\n## The toolkit's existing API (other packages)\n\`\`\`ts\n${contextDts}\n\`\`\`\n\n## Task\n${task.prompt}`
    : mode === "desire"
      ? `${DESIRE_INTRO}\n\n## Task\n${task.prompt}`
      : `${GUESS_INTRO}\n\n## Type declarations\n\`\`\`ts\n${variantDts}\n\`\`\`\n\n## Task\n${task.prompt}`;

// ---- code extraction and metrics ------------------------------------------

function extractBlocks(text) {
  const blocks = { ts: [], html: [] };
  for (const m of text.matchAll(/```(\w*)[^\n]*\n([\s\S]*?)```/g)) {
    const lang = m[1].toLowerCase();
    if (["ts", "typescript", "tsx", "js", "javascript"].includes(lang)) blocks.ts.push(m[2]);
    else if (lang === "html") blocks.html.push(m[2]);
  }
  return { ts: blocks.ts.join("\n\n"), html: blocks.html.join("\n\n") };
}

// Non-blank, non-comment lines of the ts (and html) code.
function countLoc(code) {
  let n = 0;
  let inBlock = false;
  for (const raw of code.split("\n")) {
    let line = raw.trim();
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end === -1) continue;
      inBlock = false;
      line = line.slice(end + 2).trim();
    }
    if (line.startsWith("<!--")) {
      if (!line.includes("-->")) inBlock = "html";
      continue;
    }
    if (line.startsWith("//")) continue;
    if (line.startsWith("/*")) {
      if (!line.includes("*/")) inBlock = true;
      continue;
    }
    if (line) n++;
  }
  return n;
}

// ---- compile check ---------------------------------------------------------

// React's own types, so a solver's `import ... from "react"` and JSX type-check like in a real app.
const reactTypes = [join(repoRoot, "packages/react/node_modules/@types/react"), join(repoRoot, "node_modules/@types/react")].find(existsSync);
// three.js's own types, so a solver's `import * as THREE from "three"` type-checks like in a real app.
const threeTypes = [join(repoRoot, "packages/threejs/node_modules/@types/three"), join(repoRoot, "node_modules/@types/three")].find(existsSync);
// A JSX tag or fragment, including self-closing tags in variable assignments.
// Valid TypeScript still returns before this hint is consulted.
const JSX_HINT = /<\/?[A-Za-z][\w.-]*(?=[\s/>])|<>/;

// Type-checks as main.ts. Code that fails to parse as .ts and looks like JSX is checked again as
// main.tsx (react-jsx transform) and that result is kept, so valid .ts code keeps its .ts meaning.
function compile(variant, tsCode, hostDeclarations = "") {
  const first = compileAs(variant, tsCode, false, hostDeclarations);
  if (first.error || first.passed || !JSX_HINT.test(tsCode) || !first.all.some((l) => /error TS1\d{3}:/.test(l))) return first;
  return compileAs(variant, tsCode, true, hostDeclarations);
}

function compileAs(variant, tsCode, tsx, hostDeclarations) {
  const dir = scratch("guess-tsc-");
  const main = tsx ? "main.tsx" : "main.ts";
  writeFileSync(join(dir, "variant.d.ts"), variant);
  writeFileSync(join(dir, main), tsCode.trim() ? tsCode : "export {};\n");
  // Only explicit typed host bindings from the task; never infer missing names.
  if (hostDeclarations) writeFileSync(join(dir, "host.d.ts"), hostDeclarations);
  if (reactTypes || threeTypes) mkdirSync(join(dir, "node_modules/@types"), { recursive: true });
  if (reactTypes) symlinkSync(reactTypes, join(dir, "node_modules/@types/react"), "dir");
  if (threeTypes) symlinkSync(threeTypes, join(dir, "node_modules/@types/three"), "dir");
  const r = spawnSync(
    process.execPath,
    [
      tsc,
      "--noEmit",
      "--strict",
      "--target",
      "es2022",
      "--module",
      "esnext",
      "--moduleResolution",
      "bundler",
      "--lib",
      "es2022,dom,dom.iterable",
      "--skipLibCheck",
      "false",
      "--pretty",
      "false",
      ...(tsx ? ["--jsx", "react-jsx"] : []),
      main,
      "variant.d.ts",
      ...(hostDeclarations ? ["host.d.ts"] : []),
    ],
    { cwd: dir, encoding: "utf8", timeout: 120_000 },
  );
  rmSync(dir, { recursive: true, force: true });
  if (r.error) return { error: `tsc failed to run: ${r.error.message}` };
  const lines = `${r.stdout}${r.stderr}`
    .split("\n")
    .filter((l) => /\berror TS\d+:/.test(l))
    .map((l) => l.trim());
  return {
    passed: r.status === 0 && lines.length === 0,
    diagnostics: lines.length,
    first: lines.slice(0, 5),
    all: lines,
    tsx,
    ...(hostDeclarations ? { hostDeclarations } : {}),
  };
}

// ---- grader ----------------------------------------------------------------

const ERROR_KINDS = ["wrong-name", "wrong-signature", "wrong-concept", "invented-api", "platform-misuse", "other"];

function gradePrompt(task, code, html, tscResult) {
  return [
    "You are grading code that an agent wrote for a task, against fixed expectations. Judge only what the code actually does.",
    "An expectation is met only if the code clearly satisfies it; if the code is silent on something the expectation requires, it is not met. Where an expectation says 'or an equivalent', accept any approach that achieves the same thing.",
    "You are not told which library API the agent was given. Use the TypeScript compiler diagnostics as evidence of misused or invented API.",
    ...(mode === "guess"
      ? [
          "The API's type declarations are included below. Judge only against the declared API plus standard Web Audio/DOM. Behaviour that the declarations document as a default counts as met when the code relies on it.",
        ]
      : []),
    "Also list every error you find in the code, each with a kind: wrong-name (identifier does not exist but a similar one probably does), wrong-signature (right thing, wrong arguments/units/order/types), wrong-concept (misunderstands what the API does or how to use it), invented-api (uses something that does not exist at all), platform-misuse (Web Audio/DOM/browser misuse, e.g. autoplay, timing), other.",
    'Reply with JSON only, no prose, no code fence: {"expectations":[{"met":true,"evidence":"short reason"}, ...one per expectation in order], "errors":[{"kind":"wrong-name","detail":"..."}]}. "errors" may be empty.',
    "",
    "## Task",
    task.prompt,
    "",
    "## Expectations",
    ...task.expectations.map((e, i) => `${i}. ${e}`),
    "",
    ...(mode === "guess" ? ["## The API's type declarations", "```ts", variantDts, "```", ""] : []),
    "## Code",
    "```ts",
    code,
    "```",
    ...(html.trim() ? ["", "## Page markup (html block of the same answer)", "```html", html, "```"] : []),
    "",
    "## TypeScript diagnostics",
    tscResult.passed ? "(none: compiled cleanly)" : tscResult.all.slice(0, 40).join("\n"),
  ].join("\n");
}

function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function parseGrade(text, count) {
  const p = extractJson(text);
  if (!p || !Array.isArray(p.expectations) || p.expectations.length !== count) return null;
  return {
    expectations: p.expectations.map((e) => ({ met: e?.met === true, evidence: String(e?.evidence ?? "") })),
    errors: (Array.isArray(p.errors) ? p.errors : []).map((e) => ({
      kind: ERROR_KINDS.includes(e?.kind) ? e.kind : "other",
      detail: String(e?.detail ?? ""),
    })),
  };
}

async function gradeWithRetry(task, code, html, tscResult) {
  let cost = backend === "codex" ? null : 0;
  const calls = [];
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const g = await callModel(gradePrompt(task, code, html, tscResult), graderModel, "grader");
    calls.push({ role: "grader", usage: g.usage, metadata: g.metadata });
    if (g.error) return { error: `grader: ${g.error}`, cost, calls };
    cost = addCost(cost, g.costUsd);
    const grade = parseGrade(g.text, task.expectations.length);
    if (grade) return { grade, cost, calls };
    lastError = "reply was not the requested JSON";
  }
  return { error: `grader: ${lastError}`, cost, calls };
}

// ---- deterministic checks --------------------------------------------------

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
}

// Call shapes that address task step `n` (1-based) with index `i`.
const callShape = (i) =>
  `(?:steps\\[\\s*${i}\\s*\\]|\\.set\\(\\s*${i}\\b|setStep\\(\\s*${i}\\b|\\bstep\\(\\s*${i}\\b|\\bat\\(\\s*${i}\\b|getStep\\(\\s*${i}\\b|<ar-step\\b[^>]*\\b(?:step|index)\\s*=\\s*["']${i}["'])`;

function expandPattern(source) {
  return source
    .replace(/\{call:(\d+)\}/g, (_, n) => callShape(Number(n) - 1 + stepBase))
    .replace(/\{s(\d+)\}/g, (_, n) => String(Number(n) - 1 + stepBase));
}

// -> [{ expectation, label, pass, detail }]; empty when the task has no checks or the variant no base.
function runChecks(task, ts, html) {
  if (!task.checks?.length || Number.isNaN(stepBase)) return [];
  const code = `${stripComments(ts)}\n${stripComments(html)}`;
  return task.checks.map((c) => {
    const test = (src) => new RegExp(expandPattern(src)).test(code);
    const missing = (c.all ?? []).filter((r) => !test(r));
    const anyOk = !c.any?.length || c.any.some(test);
    const forbidden = (c.none ?? []).filter(test);
    const detail = [
      ...missing.map((r) => `missing: ${r}`),
      ...(anyOk ? [] : [`none of any matched: ${c.any.join(" | ")}`]),
      ...forbidden.map((r) => `forbidden matched: ${r}`),
    ].join("; ");
    return { expectation: c.expectation, label: c.label ?? `expectation ${c.expectation}`, pass: !detail, detail };
  });
}

// Deterministic checks override the LLM verdict of their expectation; both stay on record.
function applyChecks(task, ts, html, grade) {
  const checks = runChecks(task, ts, html);
  grade.expectations.forEach((e) => {
    e.llmMet = e.llmMet ?? e.met;
    delete e.deterministic;
    e.met = e.llmMet;
  });
  for (const c of checks) {
    const e = grade.expectations[c.expectation];
    if (!e) continue;
    e.deterministic = { label: c.label, pass: c.pass, detail: c.detail };
    e.met = c.pass;
  }
  return grade;
}

// ---- one solver run --------------------------------------------------------

async function runOne(task, replay) {
  let solved;
  if (replay) {
    if (replay.error && !replay.ts && !replay.html) return { error: replay.error };
    solved = { text: replay.raw ?? "", costUsd: backend === "codex" ? null : 0 };
    if (checksOnlyPath) {
      if (!replay.grade) return { error: replay.error ?? "no stored grade" };
      const { ts = "", html = "" } = replay;
      return {
        ...replay,
        ts,
        html,
        tsc: replay.tsc ?? { passed: false, diagnostics: 0 },
        grade: applyChecks(task, ts, html, structuredClone(replay.grade)),
      };
    }
  } else {
    solved = await callModel(solverPrompt(task), model);
    if (solved.error)
      return {
        error: `solver: ${solved.error}`,
        costUsd: solved.costUsd,
        calls: [{ role: "solver", usage: solved.usage, metadata: solved.metadata }],
      };
  }
  const { ts, html } = replay ? { ts: replay.ts ?? "", html: replay.html ?? "" } : extractBlocks(solved.text);
  if (!ts.trim() && !html.trim()) return { error: "solver: reply contained no code block", raw: solved.text };
  const base = {
    raw: solved.text,
    ts,
    html,
    loc: countLoc(ts) + countLoc(html),
    chars: ts.length + html.length,
    costUsd: solved.costUsd,
    calls: replay ? [] : [{ role: "solver", usage: solved.usage, metadata: solved.metadata }],
  };
  if (mode === "desire") return base;
  const tscResult = compile(variantDts, ts, task.hostDeclarations);
  if (tscResult.error) return { ...base, error: tscResult.error };
  const graded = await gradeWithRetry(task, ts, html, tscResult);
  base.costUsd = addCost(base.costUsd, graded.cost);
  base.calls.push(...graded.calls);
  if (graded.error) return { ...base, tsc: tscResult, error: graded.error };
  return { ...base, tsc: tscResult, grade: applyChecks(task, ts, html, graded.grade) };
}

// ---- desire clustering -----------------------------------------------------

function clusterPrompt(task, samples) {
  return [
    `Below are ${samples.length} independent code samples. Each was written by an agent asked to invent the API it would naturally expect from an unknown TypeScript web-audio library, for the same task.`,
    "Group the samples by API SHAPE (the style of API, e.g. 'class with start(when)', 'pattern string', 'custom element', 'decorator', 'Tone.js-like Transport.scheduleRepeat'), not by surface details.",
    "Reply with JSON only, no prose, no code fence:",
    '{"clusters":[{"shape":"short name","count":N,"samples":[sample numbers],"representative":"a short snippet (<= 12 lines) from one sample"}],',
    ' "recurring":{"names":["method/class/property names that recur across samples, with how many samples"],"signatures":["recurring argument orders / call signatures"],"time_units":"how time/tempo/ms/seconds/beats are expressed","pattern_and_velocity":"how patterns, steps and velocities are expressed","cancellation_cleanup":"how stopping, cancellation and cleanup are done","other":"anything else striking"}}',
    ...(contextDts
      ? [
          "The agents were shown the toolkit's existing API (other packages) and asked to invent a NEW package that fits with it. In the `other` field, report where the invented API REUSES existing concepts (e.g. the existing Clock/transport, cells, events) and where it DUPLICATES them (e.g. its own transport, tempo or timer), with counts of samples for each.",
        ]
      : []),
    "Cluster counts must sum to the number of samples.",
    "",
    `## Task given to the agents\n${task.prompt}`,
    "",
    ...samples.flatMap((s, i) => [`## Sample ${i + 1}`, "```", s.ts + (s.html ? `\n\n<!-- html -->\n${s.html}` : ""), "```", ""]),
  ].join("\n");
}

async function clusterTask(task, samples) {
  if (samples.length === 0) return { error: "no completed samples" };
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await callModel(clusterPrompt(task, samples), graderModel, "cluster");
    if (r.error) return { error: `cluster: ${r.error}` };
    const p = extractJson(r.text);
    if (p && Array.isArray(p.clusters)) return { clusters: p.clusters, recurring: p.recurring ?? {}, costUsd: r.costUsd };
    last = "reply was not the requested JSON";
  }
  return { error: `cluster: ${last}` };
}

// ---- driver ----------------------------------------------------------------

async function pool(jobs, size) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        results[i] = await jobs[i]();
      }
    }),
  );
  return results;
}

console.error(`suite: ${suite.area ?? suitePath}  backend: ${backend}  mode: ${mode}${variantPath ? `  variant: ${variantPath}` : ""}`);
console.error(
  `${tasks.length} tasks × ${runs} runs, concurrency ${concurrency}${model ? `, model ${model}` : ""}${reasoningEffort ? `, reasoning ${reasoningEffort}` : ""}…`,
);

const jobs = [];
for (const [ti, task] of tasks.entries()) {
  if (stored) {
    const old = stored.results.find((x) => x.id === task.id);
    for (const sample of old?.samples ?? []) jobs.push(async () => ({ ti, ...(await runOne(task, sample)) }));
  } else for (let r = 0; r < runs; r++) jobs.push(async () => ({ ti, ...(await runOne(task)) }));
}
const flat = await pool(jobs, concurrency);

const sum = (xs, f) => xs.reduce((n, x) => n + f(x), 0);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(0)}%` : "n/a");

const results = tasks.map((task, ti) => {
  const mine = flat.filter((x) => x.ti === ti);
  const errors = mine.filter((x) => x.error).map((x) => x.error);
  const ok = mine.filter((x) => !x.error);
  const out = {
    id: task.id,
    prompt: task.prompt,
    runs: mine.length,
    errors,
    completed: ok.length,
    meanLoc: mean(ok.map((x) => x.loc)),
    meanChars: mean(ok.map((x) => x.chars)),
  };
  if (mode === "guess") {
    out.compilePassed = ok.filter((x) => x.tsc.passed).length;
    out.meanDiagnostics = mean(ok.map((x) => x.tsc.diagnostics));
    out.expectations = task.expectations.map((text, i) => ({
      text,
      met: ok.filter((x) => x.grade.expectations[i].met).length,
      llmMet: ok.filter((x) => x.grade.expectations[i].llmMet).length,
      deterministic: ok.some((x) => x.grade.expectations[i].deterministic)
        ? ok.filter((x) => x.grade.expectations[i].deterministic?.pass).length
        : null,
      of: ok.length,
      evidence: ok.map((x) => x.grade.expectations[i].evidence),
      checks: ok.map((x) => x.grade.expectations[i].deterministic ?? null),
    }));
    out.errorKinds = Object.fromEntries(ERROR_KINDS.map((k) => [k, sum(ok, (x) => x.grade.errors.filter((e) => e.kind === k).length)]));
  }
  out.samples = mine.map((x) => ({
    error: x.error ?? null,
    ts: x.ts ?? null,
    html: x.html ?? null,
    loc: x.loc ?? null,
    chars: x.chars ?? null,
    raw: x.raw ?? null,
    tsc: x.tsc
      ? {
          passed: x.tsc.passed,
          diagnostics: x.tsc.diagnostics,
          first: x.tsc.first,
          ...(x.tsc.hostDeclarations ? { hostDeclarations: x.tsc.hostDeclarations } : {}),
        }
      : null,
    grade: x.grade ?? null,
    costUsd: backend === "codex" ? null : (x.costUsd ?? 0),
    calls: x.calls ?? [],
  }));
  out._ok = ok;
  return out;
});

let clusterCost = 0;
if (mode === "desire") {
  const clustered = await pool(
    results.map((r, i) => async () => clusterTask(tasks[i], r._ok)),
    concurrency,
  );
  clustered.forEach((c, i) => {
    results[i].cluster = c;
    if (c.error) results[i].errors.push(c.error);
    clusterCost += c.costUsd ?? 0;
  });
}
const costUsd = backend === "codex" ? null : sum(flat, (x) => x.costUsd ?? 0) + clusterCost;
for (const r of results) delete r._ok;
for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });

// ---- report ----------------------------------------------------------------

function clusterMarkdown(r) {
  const lines = [`## ${r.id}`, "", r.prompt, ""];
  if (r.cluster.error) return [...lines, `Error: ${r.cluster.error}`, ""].join("\n");
  lines.push(`${r.completed} samples, mean LOC ${r.meanLoc.toFixed(1)}.`, "", "### Shapes", "");
  for (const c of [...r.cluster.clusters].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))) {
    lines.push(
      `- **${c.shape}** (${c.count}; samples ${(c.samples ?? []).join(", ")})`,
      "",
      "  ```ts",
      ...String(c.representative ?? "")
        .split("\n")
        .map((l) => `  ${l}`),
      "  ```",
      "",
    );
  }
  lines.push("### Recurring", "");
  for (const [k, v] of Object.entries(r.cluster.recurring)) lines.push(`- **${k}**: ${Array.isArray(v) ? v.join("; ") : v}`);
  return [...lines, ""].join("\n");
}

for (const r of results) {
  const mark = r.errors.length ? "ERROR" : "OK   ";
  if (mode === "guess") {
    const met = sum(r.expectations, (e) => e.met);
    const of = sum(r.expectations, (e) => e.of);
    const kinds =
      Object.entries(r.errorKinds)
        .filter(([, n]) => n)
        .map(([k, n]) => `${k}:${n}`)
        .join(" ") || "none";
    const det = r.expectations.filter((e) => e.deterministic !== null);
    const detCol = det.length ? `${sum(det, (e) => e.deterministic)}/${sum(det, (e) => e.of)}` : "-";
    console.log(
      `${mark} ${r.id.padEnd(20)} compile ${r.compilePassed}/${r.completed}  expectations ${pct(met, of)}  deterministic ${detCol}  LOC ${r.meanLoc.toFixed(1)}  errors ${kinds}`,
    );
    for (const e of r.expectations) if (e.of && e.met < e.of) console.log(`        x ${e.met}/${e.of}  ${e.text.slice(0, 100)}`);
    r.expectations.forEach((e, i) => {
      if (e.deterministic === null) return;
      console.log(`        deterministic [${i}] ${e.deterministic}/${e.of} pass (LLM said ${e.llmMet}/${e.of})  ${e.text.slice(0, 70)}`);
      r.samples.forEach((smp, k) => {
        const g = smp.grade?.expectations[i];
        if (g?.deterministic && g.deterministic.pass !== g.llmMet)
          console.log(
            `          disagree sample ${k + 1}: check ${g.deterministic.pass ? "pass" : "FAIL"} (${g.deterministic.detail || "matched"}), LLM ${g.llmMet ? "met" : "unmet"}: ${g.evidence}`,
          );
      });
    });
  } else {
    console.log(`${mark} ${r.id.padEnd(20)} ${r.completed}/${r.runs} samples  LOC ${r.meanLoc.toFixed(1)}`);
  }
  for (const e of new Set(r.errors)) console.log(`        ${e}`);
}

const scored = results.filter((r) => r.completed > 0);
if (mode === "guess") {
  const done = sum(scored, (r) => r.completed);
  const met = sum(scored, (r) => sum(r.expectations, (e) => e.met));
  const of = sum(scored, (r) => sum(r.expectations, (e) => e.of));
  const kinds = {};
  for (const r of scored) for (const [k, n] of Object.entries(r.errorKinds)) kinds[k] = (kinds[k] ?? 0) + n;
  console.log(
    `\ncompile pass rate: ${sum(scored, (r) => r.compilePassed)}/${done} (${pct(
      sum(scored, (r) => r.compilePassed),
      done,
    )})`,
  );
  console.log(`expectations met:  ${met}/${of} (${pct(met, of)})`);
  const detAll = scored.flatMap((r) => r.expectations.filter((e) => e.deterministic !== null));
  if (detAll.length)
    console.log(
      `deterministic:     ${sum(detAll, (e) => e.deterministic)}/${sum(detAll, (e) => e.of)} checked expectations pass (LLM said ${sum(detAll, (e) => e.llmMet)})`,
    );
  console.log(`mean LOC:          ${mean(scored.map((r) => r.meanLoc)).toFixed(1)}`);
  console.log(
    `error kinds:       ${
      Object.entries(kinds)
        .map(([k, n]) => `${k}:${n}`)
        .join(" ") || "none"
    }`,
  );
} else {
  console.log(`\nmean LOC: ${mean(scored.map((r) => r.meanLoc)).toFixed(1)}`);
  const md = [`# Desire clusters: ${suite.area ?? suitePath}`, "", ...results.map(clusterMarkdown)].join("\n");
  if (mdOut) writeFileSync(mdOut, md);
  console.log(`\n${md}`);
}
const failed = results.filter((r) => r.errors.length);
if (failed.length) console.log(`\n${sum(failed, (r) => r.errors.length)} error(s) occurred; erroring runs are excluded from the totals.`);
console.log(
  costUsd === null ? "cost: unavailable (Codex CLI reports tokens only; excluded from Claude eval budget)" : `cost: $${costUsd.toFixed(2)}`,
);
const usageRows = Object.entries(usageByRole).map(([label, runs]) => ({ label, runs }));
if (backend === "codex") printCodexUsageReport(usageRows);
else printUsageReport(usageRows, { title: "Token and cost breakdown by call role (no tools, so no per-file attribution)" });

if (jsonOut)
  writeFileSync(
    jsonOut,
    JSON.stringify(
      {
        suite: suite.area,
        mode,
        variant: variantPath,
        ...(stored
          ? {
              replay: { source: resolve(regradePath), solverVariant: stored.variant, kind: checksOnlyPath ? "checks-only" : "regrade-and-recompile" },
            }
          : {}),
        backend,
        model,
        graderModel,
        reasoningEffort,
        runs,
        costUsd,
        accounting: backend === "codex" ? "actual tokens; USD unavailable; excluded from Claude budget" : "Claude CLI reported USD",
        usage: backend === "codex" ? codexUsageJson(usageRows) : usageJson(usageRows),
        results,
      },
      null,
      2,
    ) + "\n",
  );
process.exit(failed.length ? 1 : 0);
