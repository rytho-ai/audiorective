#!/usr/bin/env node
// Chooses which packages CI tests for a pull request, says why, and runs their tests. Pure Node, no dependencies.
//
//   node scripts/ci-test-scope.mjs --base <rev> [--dry-run]
//
// Without `--base` every package is tested. With it, only committed changes between the base and HEAD determine the scope.
// Changes inside a workspace select it and its dependents, plus the workspaces READ_BY names for the file. Shared files under apps/ or packages/ select every package.
// A lockfile change selects workspaces whose resolved dependencies changed and their dependents.
// Docs, check tooling and lint settings alone need no package tests. Other changes select every package.
//
// `--dry-run` prints the decision and the packages without running their tests.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { relative, sep } from "node:path";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------- what a changed file means

const DOCS = /^(docs\/|evals\/|skills\/|notes\/|\.claude-plugin\/|[^/]+\.md$)/;

/**
 * Repo tooling that no build or package test reads: the `check:*` scripts with their tests and allow lists, the API doc generator, and their shared helpers.
 * `pnpm check` is its own CI step and runs all of them, so a change here is judged there. (`scripts/tracking-coverage.mjs` is not here: eight packages'
 * tests import it. This file and its test are here: `pnpm check:ci-scope` runs the test.)
 */
const TOOLING = /^scripts\/(check-[^/]+|gen-api(\.test)?\.mjs|ci-test-scope(\.test)?\.mjs|lib\/[^/]+)$/;

/** Root files that configure only lint, format, git hooks, hosting or the license: the lint job and `pnpm check` cover them. */
const INERT_ROOT = /^(\.editorconfig|\.gitignore|\.oxlintrc\.json|\.prettierignore|\.prettierrc|lefthook\.yml|LICENSE)$/;

const LOCKFILE = "pnpm-lock.yaml";

/** Files whose reader is a workspace that does not depend on their owner, so the dependents filter cannot find it. */
const READ_BY = [
  // Browser tests load these plug-in bundles through /@fs URLs.
  { files: "apps/daw-studio/public/plugin/", reader: "packages/daw" },
];

/** @returns {"scoped" | "nothing" | "lockfile" | "everything"} */
export function classify(file) {
  if (file === LOCKFILE) return "lockfile";
  if (/^(packages|apps)\//.test(file)) return "scoped";
  if (DOCS.test(file) || TOOLING.test(file) || INERT_ROOT.test(file)) return "nothing";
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

function workspaceDirs() {
  return ["packages", "apps"].flatMap((root) =>
    existsSync(root)
      ? readdirSync(root)
          .map((name) => `${root}/${name}`)
          .filter((dir) => existsSync(`${dir}/package.json`))
      : [],
  );
}

export function decide(changed, lockfiles, workspaces) {
  if (!changed.length) return { all: true, reasons: ["no changed file was found: testing every package to be safe"], dirs: [] };
  const reasons = [];
  const forcing = changed.filter((file) => classify(file) === "everything");
  if (forcing.length) {
    const shown = forcing.slice(0, 5).join(", ") + (forcing.length > 5 ? `, and ${forcing.length - 5} more` : "");
    return { all: true, reasons: [`a change outside the package, docs and tooling paths: ${shown}`], dirs: [] };
  }
  const dirs = new Set();
  for (const file of changed) {
    if (classify(file) !== "scoped") continue;
    const owner = workspaces.find((dir) => file.startsWith(`${dir}/`));
    if (!owner) return { all: true, reasons: [`${file} is outside any current workspace`], dirs: [] };
    dirs.add(owner);
  }
  if (dirs.size) reasons.push(`Changed workspaces: ${[...dirs].join(", ")}`);
  for (const { files, reader } of READ_BY) {
    if (dirs.has(reader) || !changed.some((file) => file.startsWith(files))) continue;
    dirs.add(reader);
    reasons.push(`${reader} reads ${files}`);
  }
  if (changed.some((file) => classify(file) === "nothing")) reasons.push("These docs, tooling or configuration files do not affect package tests");
  if (changed.includes(LOCKFILE)) {
    const { base, head } = lockfiles();
    const impact = lockfileImpact(base, head);
    if (impact.everything) return { all: true, reasons: [...reasons, `${LOCKFILE}: ${impact.everything}`], dirs: [] };
    for (const dir of impact.dirs) dirs.add(dir);
    reasons.push(
      impact.dirs.length
        ? `${LOCKFILE}: resolved dependencies changed for ${impact.dirs.join(", ")}: those packages and their dependents`
        : `${LOCKFILE}: no package's resolved dependencies changed`,
    );
  }
  return { all: false, reasons, dirs: [...dirs] };
}

function listPackages(select, required) {
  const listed = spawnSync("pnpm", [...select, "list", "--depth", "-1", "--json"], { encoding: "utf8" });
  if (listed.error) throw listed.error;
  if (listed.status !== 0)
    throw new Error([listed.stderr, listed.stdout].filter(Boolean).join("\n") || `pnpm list exited with ${listed.signal ?? listed.status}`);
  const dirs = JSON.parse(listed.stdout)
    .map(({ path }) => relative(process.cwd(), path).split(sep).join("/"))
    .filter(Boolean);
  const missing = required.filter((dir) => !dirs.includes(dir));
  if (missing.length) throw new Error(`Missing workspaces: ${missing.join(", ")}`);
  if (!dirs.length) throw new Error("No workspaces listed");
  return dirs.map((dir) => JSON.parse(readFileSync(`${dir}/package.json`, "utf8"))).sort((a, b) => a.name.localeCompare(b.name));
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
  const workspaces = workspaceDirs();
  let dirs = [];
  if (!base) {
    all = true;
    console.log("Not a pull request: testing every package.");
  } else {
    const changed = gitOut("diff", "--name-only", "--no-renames", "-z", base, "HEAD").split("\0").filter(Boolean);
    console.log(`Changed files (${changed.length}):\n${changed.map((file) => `  ${classify(file).padEnd(10)} ${file}`).join("\n")}`);
    const decision = decide(changed, () => ({ base: gitOut("show", `${base}:${LOCKFILE}`), head: gitOut("show", `HEAD:${LOCKFILE}`) }), workspaces);
    all = decision.all;
    dirs = decision.dirs;
    console.log(
      `\n${all ? "Testing every package" : !dirs.length ? "No package tests needed" : "Testing the changed packages and their dependents"}:\n${decision.reasons.map((reason) => `  - ${reason}`).join("\n")}`,
    );
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `all=${all}\n`);

  if (!all && !dirs.length) return 0;
  const select = all ? ["-r"] : dirs.flatMap((dir) => ["--filter", `...{./${dir}}`]);
  let packages;
  try {
    packages = listPackages(select, all ? workspaces : dirs);
  } catch (error) {
    console.error(`Failed to list packages: ${error.message}\nFull run: node scripts/ci-test-scope.mjs`);
    return 1;
  }
  console.log(
    `\nPackages (${packages.length}):\n${packages.map(({ name, scripts }) => `  ${name}${scripts?.test ? "" : " (no test script)"}`).join("\n")}`,
  );
  if (!packages.some(({ scripts }) => scripts?.test)) {
    console.log("No selected package has a test script.");
    return 0;
  }
  if (dryRun) return 0;
  // --no-bail: every selected package's tests run and report even when one fails, so one failure does not hide the rest
  return spawnSync("pnpm", [...select, "--no-bail", "run", "test", "--", "--run"], { stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
