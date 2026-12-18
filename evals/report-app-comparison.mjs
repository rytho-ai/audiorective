// Compare independent replies. Never import or execute solver output.
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { totalInputTokens, toolCallCount } from "./usage.mjs";
import { holdout } from "./app-comparison.mjs";

function moduleText(answer) {
  const blocks = [...answer.matchAll(/^```(?:ts|typescript)[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim)];
  if (blocks.length !== 1 || !blocks[0][1].trim()) return null;
  const text = blocks[0][1];
  if (/@ts-(?:nocheck|ignore|expect-error)|^\s*\/\/\/\s*<reference|declare\s+module\s+["']/m.test(text)) return null;
  return text;
}

export function checkModules(answers) {
  const dir = mkdtempSync(join(tmpdir(), "app-comparison-"));
  try {
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(fileURLToPath(new URL("../packages", import.meta.url)), join(dir, "node_modules", "@audiorective"), "junction");
    const paths = answers.map((answer, i) => {
      const code = moduleText(answer);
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
    return paths.map((file) => {
      if (!file) return { compiled: false, diagnostics: ["missing, multiple or suppressed modules"] };
      const source = program.getSourceFile(file);
      const errors = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
      const toolkitImport = source.statements.some(
        (node) => ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith("@audiorective/"),
      );
      return { toolkitImport, compiled: errors.length === 0, diagnostics: errors.map((d) => "TS" + d.code) };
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
    if (!comparison) throw Error("Expected --comparison output");
    for (const item of results) {
      if (prompts.has(item.id) && prompts.get(item.id) !== item.prompt) throw Error("Mismatched task " + item.id);
      prompts.set(item.id, item.prompt);
      const key = comparison + "-" + item.id;
      if (keys.has(key)) throw Error("Duplicate task " + key);
      keys.add(key);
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
  for (const split of ["pilot", "holdout"])
    for (const variant of "ABCDEFGHIJ") {
      const runs = rows.filter((r) => r.split === split && r.variant === variant);
      if (!runs.length) continue;
      const done = runs.filter((r) => r.score !== null);
      const count = (k) => done.filter((r) => r[k]).length;
      summary.push({
        split,
        variant,
        attempts: runs.length,
        graded: done.length,
        score: mean(done.map((r) => r.score)),
        perfect: done.filter((r) => r.score === 1).length,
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
  return { summary, rows };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputs = process.argv.slice(2);
  if (!inputs.length) throw Error("Supply comparison JSON files");
  console.log(JSON.stringify(summarize(inputs.map((path) => JSON.parse(readFileSync(path, "utf8")))), null, 2));
}
