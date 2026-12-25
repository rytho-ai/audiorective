#!/usr/bin/env node
// Tests on a live AudioContext must not use page time to say how much audio has played: a busy CI runner renders less audio
// than page time passes, and the test then fails on a sound that is not there yet. Pure Node, no dependencies.
//
//   node scripts/check-live-waits.mjs           # check
//   node scripts/check-live-waits.mjs --write   # lower the counts in check-live-waits.allow.json after removing waits
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** A shorter page wait lets a message or a frame through; from here on it usually stands for played audio. */
const LONG_MS = 100;
const LIVE = /\bnew AudioContext\(|\/live-capture"/;
/** `// page time: <reason>` on the line of a wait, or alone on the line above, says why page time is right there. */
const REASON = /\/\/\s*page time:\s*\S/;
const INSTEAD =
  "wait on the audio clock: `played(context, ms)` from tests/helpers/live-capture.ts (daw, player), or poll `context.currentTime`. If page time is right, say why in a `// page time: …` comment on the line";

/** The page waits of one test file: `{ line, kind, text }`, where kind is "derived" (computed from the audio clock) or "fixed". */
export function pageWaits(source) {
  if (!LIVE.test(source)) return [];
  const lines = source.split("\n");
  // `sleep` and its relatives, plus any helper this file defines as a promise around setTimeout
  const names = new Set(["sleep", "delay", "wait", "pause"]);
  for (const [, name] of source.matchAll(/\bconst (\w+) = \(\w+(?:: number)?\)(?:: [\w<>]+)? => new Promise[^;]*?\bsetTimeout\(/g)) names.add(name);
  const call = new RegExp(`\\b(?:${[...names].join("|")})\\((.+?)\\)(?=\\s*(?:[;,)]|\\.then|$))|\\bsetTimeout\\(\\s*\\w+\\s*,\\s*([^)]+)\\)`, "g");
  const found = [];
  lines.forEach((text, i) => {
    const comment = text.search(/(^|\s)\/\//);
    const code = comment < 0 ? text : text.slice(0, comment);
    if (/^\s*(\*|\/\*)/.test(text)) return;
    for (const match of code.matchAll(call)) {
      const ms = (match[1] ?? match[2]).trim();
      const kind = /\bcurrentTime\b/.test(ms) ? "derived" : /^\d[\d_]*$/.test(ms) && Number(ms.replaceAll("_", "")) >= LONG_MS ? "fixed" : undefined;
      if (!kind || REASON.test(text) || (/^\s*\/\//.test(lines[i - 1] ?? "") && REASON.test(lines[i - 1]))) continue;
      found.push({ line: i + 1, kind, text: match[0] });
    }
  });
  return found;
}

/** `files` maps a path to its source, `allowed` a path to the number of fixed waits it may keep. */
export function checkLiveWaits(files, allowed) {
  const problems = [];
  const counts = {};
  for (const [file, source] of Object.entries(files)) {
    const waits = pageWaits(source);
    for (const { line, text } of waits.filter((w) => w.kind === "derived"))
      problems.push(`${file}:${line}  ${text}  — a wait computed from the audio clock must not run on page time; ${INSTEAD}`);
    const fixed = waits.filter((w) => w.kind === "fixed");
    if (fixed.length) counts[file] = fixed.length;
    const limit = allowed[file] ?? 0;
    if (fixed.length > limit)
      problems.push(
        `${file}  has ${fixed.length} fixed page waits of ${LONG_MS} ms or more beside a live AudioContext, ${limit} allowed (lines ${fixed.map((w) => w.line).join(", ")}); ${INSTEAD}`,
      );
  }
  for (const [file, limit] of Object.entries(allowed))
    if ((counts[file] ?? 0) < limit)
      problems.push(`${file}  has ${counts[file] ?? 0} fixed page waits, but ${limit} are listed; run node scripts/check-live-waits.mjs --write`);
  return { problems, counts };
}

const SKIP = new Set(["node_modules", "dist", "__screenshots__", "fixtures"]);
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!SKIP.has(name)) walk(path, out);
    } else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

export function loadTests(root) {
  const files = {};
  for (const group of ["packages", "apps"])
    for (const name of readdirSync(join(root, group))) {
      const tests = join(root, group, name, "tests");
      if (existsSync(tests)) for (const path of walk(tests)) files[relative(root, path).split("\\").join("/")] = readFileSync(path, "utf8");
    }
  return files;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const list = join(root, "scripts/check-live-waits.allow.json");
  const allowed = JSON.parse(readFileSync(list, "utf8"));
  const files = loadTests(root);
  if (process.argv.includes("--write")) {
    // Only ever lower a count: a new wait needs the audio clock or a reason, not a longer list.
    const { counts } = checkLiveWaits(files, allowed);
    const next = Object.fromEntries(
      Object.entries(allowed)
        .map(([file, limit]) => [file, Math.min(limit, counts[file] ?? 0)])
        .filter(([, limit]) => limit > 0),
    );
    writeFileSync(list, JSON.stringify(next, null, 2) + "\n");
    console.log("check-live-waits: wrote check-live-waits.allow.json");
    return;
  }
  const { problems } = checkLiveWaits(files, allowed);
  if (!problems.length) return console.log("check-live-waits: ok");
  for (const problem of problems) console.error(problem);
  console.error(`\ncheck-live-waits: ${problems.length} problem(s)`);
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
