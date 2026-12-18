// Compare independent replies. Never import or execute solver output.
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { totalInputTokens, toolCallCount } from "./usage.mjs";
import { holdout, comparisonTasks } from "./app-comparison.mjs";

// One-based rubric items that explicitly check toolkit use. Keep the original
// judge's verdicts, including any cleanup required by the same criterion.
const apiCriteria = new Map([
  [39, [1, 2, 3, 4]],
  [44, [1, 2, 3, 4]],
  [49, [1, 2]],
  [60, [1, 3]],
  [70, [1, 2, 3, 4, 5]],
  [76, [1, 2, 3, 4, 5]],
  [78, [1, 2, 3, 5]],
  [80, [1, 2, 3, 4]],
  [111, [1, 2]],
  [114, [2, 4]],
  [120, [1, 2, 3]],
  [136, [1, 2, 3, 4, 5, 6, 7, 8]],
  [157, [1, 2, 3, 5, 6]],
  [201, [1]],
  [203, [3]],
]);
const cases = JSON.parse(readFileSync(new URL("./audiorective/evals.json", import.meta.url), "utf8")).evals;
const panel = comparisonTasks(cases);
function apiChecks(item) {
  const numbers = apiCriteria.get(item.id);
  if (!numbers || !item.expectations) return [];
  const canonical = panel.find((t) => t.id === item.id);
  if (!canonical || numbers.some((n) => !canonical.expectations[n - 1] || canonical.expectations[n - 1] !== item.expectations[n - 1]?.text))
    throw Error("API rubric changed for task " + item.id + ". Review the selected expectations.");
  return numbers;
}

function moduleInfo(answer) {
  const blocks = [...answer.matchAll(/^```(?:ts|typescript)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim)];
  const text = blocks[0]?.[1] ?? "";
  const suppressed = /@ts-(?:nocheck|ignore|expect-error)|^\s*\/\/\/\s*<reference|declare\s+module\s+["']/m.test(text);
  const code = text.trim() && !suppressed ? text : null;
  const singleFence = blocks.length === 1 && !!text.trim() && (answer.match(/^ {0,3}(?:```|~~~)/gm) ?? []).length === 2;
  return { code, singleFence, tsBlocks: blocks.length };
}

export function checkModules(answers) {
  const dir = mkdtempSync(join(tmpdir(), "app-comparison-"));
  try {
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(fileURLToPath(new URL("../packages", import.meta.url)), join(dir, "node_modules", "@audiorective"), "junction");
    const modules = answers.map(moduleInfo);
    const paths = modules.map(({ code }, i) => {
      if (!code) return null;
      const file = join(dir, "answer-" + i + ".ts");
      writeFileSync(file, code);
      return file;
    });
    const program = ts.createProgram(paths.filter(Boolean), {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      moduleDetection: ts.ModuleDetectionKind.Force,
    });
    return paths.map((file, i) => {
      const { singleFence, tsBlocks } = modules[i];
      if (!file) return { singleFence, tsBlocks, mainCompiled: null, compiled: false, diagnostics: ["missing or suppressed first module"] };
      const source = program.getSourceFile(file);
      const errors = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
      const toolkitImport = source.statements.some(
        (node) => ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith("@audiorective/"),
      );
      return {
        toolkitImport,
        singleFence,
        tsBlocks,
        mainCompiled: errors.length === 0,
        compiled: tsBlocks === 1 && errors.length === 0,
        diagnostics: errors.map((d) => "TS" + d.code),
      };
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

const mean = (xs) => (xs.length ? Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(4)) : null);
export function summarize(files) {
  const rows = [];
  const keys = new Set();
  const prompts = new Map();
  for (const { comparison, results } of files) {
    if (!/^[A-M]$/.test(comparison)) throw Error("Expected --comparison output");
    const controlled = ["K", "L", "M"].includes(comparison);
    const expected = controlled ? comparisonTasks(cases, comparison) : [];
    for (const item of results) {
      // K omits the package request. Verify each exact prompt before matching by task.
      const canonical = expected.find((t) => t.id === item.id);
      if (
        controlled &&
        (!canonical ||
          canonical.prompt !== item.prompt ||
          canonical.expectations.some((text, i) => item.expectations?.[i]?.text !== text) ||
          item.total !== canonical.expectations.length)
      )
        throw Error("Mismatched controlled task " + item.id);
      const prompt = controlled ? "controlled:" + item.id : item.prompt;
      if (prompts.has(item.id) && prompts.get(item.id) !== prompt) throw Error("Mismatched task " + item.id);
      prompts.set(item.id, prompt);
      const key = comparison + "-" + item.id;
      if (keys.has(key)) throw Error("Duplicate task " + key);
      keys.add(key);
      const apiItems = apiChecks(item);
      for (const [i, trial] of item.trials.entries()) {
        const usage = trial.solverUsage;
        const reads = usage?.reads ?? [];
        const opened = (pattern) => reads.some((r) => r.via === "Read" && pattern.test(r.path));
        const score = trial.grades ? trial.grades.filter((g) => g.passed).length / item.total : null;
        rows.push({
          variant: comparison,
          id: item.id,
          run: i + 1,
          split: holdout.includes(item.id) ? "holdout" : "pilot",
          score,
          apiItems,
          apiScore: trial.grades ? mean(apiItems.map((n) => Number(trial.grades[n - 1].passed))) : null,
          error: trial.error,
          skill: trial.usedSkill,
          index: opened(/\/references\/apps\.md$/),
          guide: opened(/\/apps\/[^/]+\/README\.md$/),
          source: opened(/\/apps\/[^/]+\/src\/.*\.(?:tsx?|js|css)$/),
          ms: trial.elapsedMs,
          tokens: usage ? totalInputTokens(usage) + usage.tokens.output : null,
          tools: usage ? toolCallCount(usage) : null,
          answer: item.answers[i],
        });
      }
    }
  }
  const checks = checkModules(rows.map((r) => r.answer ?? ""));
  rows.forEach((r, i) => {
    delete r.answer;
    Object.assign(r, checks[i]);
  });
  const summary = [];
  const totals = [];
  for (const split of ["pilot", "holdout", "all"])
    for (const variant of "ABCDEFGHIJKLM") {
      const runs = rows.filter((r) => (split === "all" || r.split === split) && r.variant === variant);
      if (!runs.length) continue;
      const done = runs.filter((r) => r.score !== null);
      const count = (k) => done.filter((r) => r[k]).length;
      const api = done.filter((r) => r.apiScore !== null);
      (split === "all" ? totals : summary).push({
        split,
        variant,
        attempts: runs.length,
        graded: done.length,
        score: mean(done.map((r) => r.score)),
        perfect: done.filter((r) => r.score === 1).length,
        apiGraded: api.length,
        apiScore: mean(api.map((r) => r.apiScore)),
        mainChecked: done.filter((r) => r.mainCompiled !== null).length,
        mainCompiled: count("mainCompiled"),
        singleFence: count("singleFence"),
        compiled: count("compiled"),
        perfectAndCompiled: done.filter((r) => r.score === 1 && r.compiled).length,
        toolkitImport: count("toolkitImport"),
        skill: count("skill"),
        index: count("index"),
        guide: count("guide"),
        source: count("source"),
        tokens: mean(done.map((r) => r.tokens)),
        tools: mean(done.map((r) => r.tools)),
        ms: mean(done.map((r) => r.ms)),
      });
    }
  return { summary, totals, rows };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputs = process.argv.slice(2);
  if (!inputs.length) throw Error("Supply comparison JSON files");
  console.log(JSON.stringify(summarize(inputs.map((path) => JSON.parse(readFileSync(path, "utf8")))), null, 2));
}
