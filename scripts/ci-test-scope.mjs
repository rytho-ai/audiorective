#!/usr/bin/env node
// Chooses which packages CI tests for a pull request, says why, and runs their tests. Pure Node, no dependencies.
//
//   node scripts/ci-test-scope.mjs --base <rev> [--dry-run]
//
// Without `--base` (a push to main) every package is tested. With it, the files that changed between `base` and the checked-out commit decide (pnpm's own
// `...[base]` filter also compares with the working tree, so to try another commit, check it out, for instance with `git worktree add --detach`):
//
//   packages/ apps/ docs/ evals/ skills/ notes/ .claude-plugin/ root *.md   the changed packages and their dependents (pnpm's `...[base]`)
//   pnpm-lock.yaml                                                            the packages whose resolved dependencies changed, and their dependents
//   scripts/check-*, scripts/gen-api*, scripts/lib/, lint and format settings   nothing: `pnpm check` and the lint job run them
//   anything else (root package.json, tsconfig, vitest or vite base config, .github/, other scripts/)   every package
//
// `--dry-run` prints the decision and the packages without running their tests.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------- what a changed file means

/** Paths whose packages `pnpm --filter "...[base]"` picks by directory. */
const PACKAGE_OR_DOCS = /^(packages\/|apps\/|docs\/|evals\/|skills\/|notes\/|\.claude-plugin\/|[^/]+\.md$)/;

/**
 * Repo tooling that no build or package test reads: the `check:*` scripts with their tests and allow lists, the API doc generator, and their shared helpers.
 * `pnpm check` is its own CI step and runs all of them, so a change here is judged there. (`scripts/tracking-coverage.mjs` is not here: eight packages'
 * tests import it. This file and its test are here: `pnpm check:ci-scope` runs the test.)
 */
const TOOLING = /^scripts\/(check-[^/]+|gen-api(\.test)?\.mjs|ci-test-scope(\.test)?\.mjs|lib\/[^/]+)$/;

/** Root files that configure only lint, format, git hooks, hosting or the license: the lint job and `pnpm check` cover them. */
const INERT_ROOT = /^(\.editorconfig|\.gitignore|\.oxlintrc\.json|\.prettierignore|\.prettierrc|lefthook\.yml|vercel\.json|LICENSE)$/;

const LOCKFILE = "pnpm-lock.yaml";

/** @returns {"scoped" | "nothing" | "lockfile" | "everything"} */
export function classify(file) {
  if (file === LOCKFILE) return "lockfile";
  if (PACKAGE_OR_DOCS.test(file)) return "scoped";
  if (TOOLING.test(file) || INERT_ROOT.test(file)) return "nothing";
  return "everything";
}

// ---------------------------------------------------------------- the lockfile

/**
 * The top-level sections of a pnpm v9 lockfile as `{ name: { key: bodyText } }`. The format is regular: sections start at column 0, their entries at column 2,
 * and an entry's body is every deeper line below it.
 */
export function parseLockfile(text) {
  const sections = {};
  let section = null;
  let entry = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      const [name, value] = [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()];
      section = sections[name] = value ? { "": value } : {};
      entry = null;
    } else if (section && /^ {2}\S/.test(line)) {
      // `key:` with the body below, or `key: {}` with the value inline; the key is quoted when it holds `@` and `/` or `(`.
      const match = line.match(/^ {2}('[^']*'|"[^"]*"|[^:]+?):(?:\s+(.*))?$/);
      entry = unquote(match ? match[1] : line.trim());
      section[entry] = match?.[2] ? match[2] + "\n" : "";
    } else if (section && entry !== null) {
      section[entry] += line + "\n";
    }
  }
  return sections;
}

const unquote = (value) => value.replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");

/** The `name: version` lines of one dependency group of a snapshot (`dependencies:` or `optionalDependencies:`). */
function snapshotDependencies(body) {
  const refs = [];
  let inGroup = false;
  for (const line of body.split("\n")) {
    if (/^ {4}\S/.test(line)) inGroup = /^ {4}(dependencies|optionalDependencies):/.test(line);
    else if (inGroup && /^ {6}\S/.test(line)) refs.push(refKey(...splitPair(line)));
  }
  return refs;
}

/** An importer's direct dependencies as `name@version` keys; `link:` ones are workspace packages, whose dependents pnpm's filter finds by itself. */
function importerDependencies(body) {
  const refs = [];
  let name = null;
  for (const line of body.split("\n")) {
    if (/^ {6}\S/.test(line)) name = unquote(line.trim().replace(/:$/, ""));
    else if (name && /^ {8}version:/.test(line)) refs.push(refKey(name, unquote(line.split(":").slice(1).join(":").trim())));
  }
  return refs;
}

const splitPair = (line) => {
  const at = line.indexOf(": ");
  return [unquote(line.slice(0, at).trim()), unquote(line.slice(at + 2).trim())];
};
/** The snapshot key of a dependency; an alias is written as `name: real-name@version`. */
const refKey = (name, version) => (version.startsWith("link:") ? null : /^(@[^/]+\/)?[a-z][^@/(]*@/i.test(version) ? version : `${name}@${version}`);

/**
 * One fingerprint per importer (a workspace package directory): a hash of its own dependency lines and of every package it reaches, each with its resolution
 * and its own dependency lines. It changes when a direct dependency, a transitive one, a peer suffix or an integrity hash changes, and for no other reason.
 */
export function importerFingerprints(sections) {
  const { importers = {}, packages = {}, snapshots = {} } = sections;
  const out = {};
  for (const [dir, body] of Object.entries(importers)) {
    const seen = new Set();
    const queue = importerDependencies(body).filter(Boolean);
    while (queue.length) {
      const key = queue.pop();
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(...snapshotDependencies(snapshots[key] ?? "").filter(Boolean));
    }
    const hash = createHash("sha1").update(body);
    for (const key of [...seen].sort()) hash.update(`\0${key}\0${snapshots[key] ?? ""}\0${packages[key.replace(/\(.*$/, "")] ?? ""}`);
    out[dir] = hash.digest("hex");
  }
  return out;
}

/**
 * Compares two lockfiles. Returns `{ everything: reason }` when something that can touch every package changed (settings, overrides, patches, catalogs, the
 * format) or a lockfile cannot be read, else `{ dirs }`: the importers whose fingerprint changed or that are new. The root importer (lint, format and release
 * tools) is not a tested package and is left out.
 */
export function lockfileImpact(baseText, headText) {
  let base, head;
  try {
    base = parseLockfile(baseText);
    head = parseLockfile(headText);
  } catch (error) {
    return { everything: `the lockfile could not be read (${error.message})` };
  }
  if (!base.importers || !head.importers || !base.snapshots || !head.snapshots)
    return { everything: "the lockfile has no importers and snapshots sections" };
  for (const name of new Set([...Object.keys(base), ...Object.keys(head)])) {
    if (["importers", "packages", "snapshots"].includes(name)) continue;
    if (JSON.stringify(base[name]) !== JSON.stringify(head[name])) return { everything: `the lockfile's \`${name}\` changed` };
  }
  const before = importerFingerprints(base);
  const after = importerFingerprints(head);
  const dirs = Object.keys(after).filter((dir) => dir !== "." && before[dir] !== after[dir]);
  return { dirs };
}

// ---------------------------------------------------------------- the decision

/**
 * @param {string[]} changed  paths changed between base and head
 * @param {() => { base: string; head: string }} lockfiles  reads both lockfiles, only called when the lockfile changed
 * @returns {{ all: boolean; reasons: string[]; lockDirs: string[] }}
 */
export function decide(changed, lockfiles) {
  if (!changed.length) return { all: true, reasons: ["no changed file was found: testing every package to be safe"], lockDirs: [] };
  const reasons = [];
  const forcing = changed.filter((file) => classify(file) === "everything");
  if (forcing.length) {
    const shown = forcing.slice(0, 5).join(", ") + (forcing.length > 5 ? `, and ${forcing.length - 5} more` : "");
    return { all: true, reasons: [`a change outside the package, docs and tooling paths: ${shown}`], lockDirs: [] };
  }
  const count = (kind) => changed.filter((file) => classify(file) === kind).length;
  if (count("scoped")) reasons.push(`${count("scoped")} file(s) in package and docs paths: the changed packages and their dependents`);
  if (count("nothing"))
    reasons.push(
      `${count("nothing")} file(s) of check tooling or lint and format settings: run by \`pnpm check\` and the lint job, no package tests`,
    );
  let lockDirs = [];
  if (changed.includes(LOCKFILE)) {
    const { base, head } = lockfiles();
    const impact = lockfileImpact(base, head);
    if (impact.everything) return { all: true, reasons: [...reasons, `${LOCKFILE}: ${impact.everything}`], lockDirs: [] };
    lockDirs = impact.dirs;
    reasons.push(
      lockDirs.length
        ? `${LOCKFILE}: resolved dependencies changed for ${lockDirs.join(", ")}: those packages and their dependents`
        : `${LOCKFILE}: no package's resolved dependencies changed`,
    );
  }
  return { all: false, reasons, lockDirs };
}

/** The `pnpm` filter arguments of a decision: the git-diff selection plus one dependents selection per lockfile-affected directory. */
export function filterArgs(base, lockDirs) {
  return ["--filter", `...[${base}]`, ...lockDirs.flatMap((dir) => ["--filter", `...{./${dir}}`])];
}

// ---------------------------------------------------------------- the command line

const git = (...args) => spawnSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const gitOut = (...args) => {
  const result = git(...args);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout;
};

function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const base = option("--base");
  const dryRun = argv.includes("--dry-run");
  let all;
  let filters = [];
  if (!base) {
    all = true;
    console.log("Not a pull request: testing every package.");
  } else {
    const changed = gitOut("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean);
    console.log(`Changed files (${changed.length}):\n${changed.map((file) => `  ${classify(file).padEnd(10)} ${file}`).join("\n")}`);
    const decision = decide(changed, () => ({ base: gitOut("show", `${base}:${LOCKFILE}`), head: gitOut("show", `HEAD:${LOCKFILE}`) }));
    all = decision.all;
    console.log(
      `\n${all ? "Testing every package" : "Testing the changed packages and their dependents"}:\n${decision.reasons.map((reason) => `  - ${reason}`).join("\n")}`,
    );
    filters = filterArgs(base, decision.lockDirs);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `all=${all}\n`);

  const select = all ? ["-r"] : filters;
  const listed = spawnSync("pnpm", [...select, "exec", "sh", "-c", 'echo "$PNPM_PACKAGE_NAME"'], { encoding: "utf8" });
  // pnpm prints "No projects matched ..." when the selection is empty; a package name has no spaces.
  const names = listed.stdout
    .split("\n")
    .filter((line) => /^\S+$/.test(line))
    .sort();
  console.log(`\nPackages (${names.length}):\n${names.map((name) => `  ${name}`).join("\n") || "  none"}`);
  if (!names.length) {
    console.log("No package has tests to run for this change.");
    return 0;
  }
  if (dryRun) return 0;
  // --no-bail: every selected package's tests run and report even when one fails, so one failure does not hide the rest
  return spawnSync("pnpm", [...select, "--no-bail", "run", "test", "--", "--run"], { stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
