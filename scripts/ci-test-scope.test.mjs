import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { classify, decide, importerFingerprints, lockfileImpact, parseLockfile } from "./ci-test-scope.mjs";

const lock = ({ coreVersion = "1.0.0", leafVersion = "1.0.0", settings = "autoInstallPeers: true", extra = "" } = {}) => `lockfileVersion: '9.0'

settings:
  ${settings}

importers:

  .:
    devDependencies:
      prettier:
        specifier: 3.6.2
        version: 3.6.2

  packages/core:
    dependencies:
      '@scope/lib':
        specifier: ^1.0.0
        version: ${coreVersion}(peer@2.0.0)
      shared:
        specifier: ^1.0.0
        version: 1.0.0

  packages/daw:
    dependencies:
      '@audiorective/core':
        specifier: workspace:*
        version: link:../core
      shared:
        specifier: ^1.0.0
        version: 1.0.0
${extra}
packages:

  '@scope/lib@${coreVersion}':
    resolution: {integrity: sha512-lib${coreVersion}}

  leaf@${leafVersion}:
    resolution: {integrity: sha512-leaf${leafVersion}}

  prettier@3.6.2:
    resolution: {integrity: sha512-prettier}

  shared@1.0.0:
    resolution: {integrity: sha512-shared}

snapshots:

  '@scope/lib@${coreVersion}(peer@2.0.0)':
    dependencies:
      leaf: ${leafVersion}

  leaf@${leafVersion}: {}

  prettier@3.6.2: {}

  shared@1.0.0: {}
`;

test("a changed file is classified by what reads it", () => {
  assert.equal(classify("packages/daw/src/runtime.ts"), "scoped");
  assert.equal(classify("docs/daw.md"), "nothing");
  assert.equal(classify("README.md"), "nothing");
  assert.equal(classify("pnpm-lock.yaml"), "lockfile");
  assert.equal(classify("scripts/check-layers.mjs"), "nothing");
  assert.equal(classify("scripts/check-layers.test.mjs"), "nothing");
  assert.equal(classify("scripts/check-vocabulary.exceptions.json"), "nothing");
  assert.equal(classify("scripts/gen-api.mjs"), "nothing");
  assert.equal(classify("scripts/lib/entries.mjs"), "nothing");
  assert.equal(classify("scripts/ci-test-scope.mjs"), "nothing");
  assert.equal(classify(".oxlintrc.json"), "nothing");
  // The package tests import it, so it forces every package.
  assert.equal(classify("scripts/tracking-coverage.mjs"), "everything");
  assert.equal(classify("package.json"), "everything");
  assert.equal(classify("tsconfig.json"), "everything");
  assert.equal(classify("vitest.config.ts"), "everything");
  assert.equal(classify("vite.config.ts"), "everything");
  assert.equal(classify("pnpm-workspace.yaml"), "everything");
  assert.equal(classify(".github/workflows/ci.yml"), "everything");
});

test("the lockfile parser reads sections and entries, quoted or not", () => {
  const sections = parseLockfile(lock());
  assert.deepEqual(Object.keys(sections), ["lockfileVersion", "settings", "importers", "packages", "snapshots"]);
  assert.deepEqual(Object.keys(sections.importers), [".", "packages/core", "packages/daw"]);
  assert.ok("@scope/lib@1.0.0(peer@2.0.0)" in sections.snapshots);
});

test("only the packages that reach a changed dependency change fingerprint", () => {
  const before = importerFingerprints(parseLockfile(lock()));
  // A transitive dependency of core's @scope/lib moves: core changes, daw (which has only `shared` and a workspace link) does not.
  const transitive = importerFingerprints(parseLockfile(lock({ leafVersion: "1.1.0" })));
  assert.notEqual(before["packages/core"], transitive["packages/core"]);
  assert.equal(before["packages/daw"], transitive["packages/daw"]);
  assert.equal(before["."], transitive["."]);
  // A direct dependency moves.
  const direct = importerFingerprints(parseLockfile(lock({ coreVersion: "1.2.0" })));
  assert.notEqual(before["packages/core"], direct["packages/core"]);
  assert.equal(before["packages/daw"], direct["packages/daw"]);
});

test("a lockfile impact names the packages whose resolution changed, never the root, and falls back to everything for settings", () => {
  assert.deepEqual(lockfileImpact(lock(), lock()), { dirs: [] });
  assert.deepEqual(lockfileImpact(lock(), lock({ leafVersion: "1.1.0" })), { dirs: ["packages/core"] });
  const added = lock({ extra: "\n  packages/new:\n    dependencies:\n      shared:\n        specifier: ^1.0.0\n        version: 1.0.0\n" });
  assert.deepEqual(lockfileImpact(lock(), added), { dirs: ["packages/new"] });
  assert.match(lockfileImpact(lock(), lock({ settings: "autoInstallPeers: false" })).everything, /`settings` changed/);
  assert.match(lockfileImpact("", lock()).everything, /no importers/);
});

test("the decision follows the files", () => {
  const unused = () => assert.fail("the lockfile was not changed, so it is not read");
  assert.equal(decide([], unused).all, true);
  assert.equal(decide(["packages/daw/src/a.ts", "docs/a.md"], unused, ["packages/daw"]).all, false);
  assert.equal(decide(["scripts/check-layers.mjs"], unused).all, false);
  assert.equal(decide(["scripts/check-layers.mjs", "package.json"], unused).all, true);
  assert.equal(decide(["scripts/tracking-coverage.mjs"], unused).all, true);
  const decision = decide(["pnpm-lock.yaml", "scripts/check-layers.mjs"], () => ({ base: lock(), head: lock({ leafVersion: "1.1.0" }) }));
  assert.deepEqual([decision.all, decision.dirs], [false, ["packages/core"]]);
  assert.equal(decide(["pnpm-lock.yaml"], () => ({ base: lock(), head: lock({ settings: "autoInstallPeers: false" }) })).all, true);
  assert.equal(decide(["pnpm-lock.yaml"], () => ({ base: lock(), head: lock() })).all, false);
});

test("a plug-in bundle of the studio selects packages/daw, whose tests load it", () => {
  const workspaces = ["apps/daw-studio", "packages/daw"];
  const scope = (file) => decide([file], undefined, workspaces).dirs;
  assert.deepEqual(scope("apps/daw-studio/src/main.ts"), ["apps/daw-studio"]);

  const tests = new URL("../packages/daw/tests/", import.meta.url);
  const loaded = new Set();
  // Vitest keeps the screenshots of a failed test in a directory named after its file.
  const files = readdirSync(tests, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".ts"));
  for (const { parentPath, name } of files) {
    for (const [, path] of readFileSync(join(parentPath, name), "utf8").matchAll(/"(?:\.\.\/)+(apps\/[^"]+)"/g)) loaded.add(path);
  }
  assert.ok(loaded.size > 0);
  for (const bundle of loaded) {
    assert.ok(existsSync(new URL(`../${bundle}`, import.meta.url)), bundle);
    assert.deepEqual(scope(`${bundle}/module.wasm`), workspaces, bundle);
  }
});

const script = fileURLToPath(new URL("./ci-test-scope.mjs", import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ci-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const env = { ...process.env };
  delete env.GITHUB_OUTPUT;
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { cwd, env });
  function write(file, text) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  }
  function commit(file, text) {
    write(file, text);
    git("add", ".");
    git("commit", "-qm", "fixture");
  }
  function run({ dir = cwd, base = "HEAD^", dry = true, fail = "", path = env.PATH } = {}) {
    return spawnSync(process.execPath, [script, ...(base ? ["--base", base] : []), ...(dry ? ["--dry-run"] : [])], {
      cwd: dir,
      env: { ...env, PATH: path, FAIL: fail },
      encoding: "utf8",
    });
  }
  git("init", "-q");
  write(
    "package.json",
    JSON.stringify({ private: true, packageManager: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).packageManager }),
  );
  write("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n  - 'apps/*'\n");
  for (const name of ["core", "consumer"]) {
    write(
      `packages/${name}/package.json`,
      JSON.stringify({
        name,
        version: "1.0.0",
        dependencies: name === "consumer" ? { core: "workspace:*" } : {},
        scripts: { test: "node test.cjs" },
      }),
    );
    write(`packages/${name}/test.cjs`, `console.log("ran ${name}"); if (process.env.FAIL === "${name}") process.exit(1);`);
  }
  write("apps/other/package.json", JSON.stringify({ name: "other", version: "1.0.0" }));
  commit("pnpm-lock.yaml", lock());
  return { root, git, commit, run };
}

function selected(result, count) {
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(result.stdout.includes(`Packages (${count}):`), result.stdout);
  assert.match(result.stdout, /^  core$/m);
  assert.match(result.stdout, /^  consumer$/m);
  if (count === 3) assert.match(result.stdout, /other \(no test script\)/);
}

test("a source change selects the same package and dependent in normal and linked checkouts", (t) => {
  const { root, git, commit, run } = fixture(t);
  commit("packages/core/source.ts", "source");
  selected(run(), 2);
  const dir = join(root, "linked");
  git("worktree", "add", "-q", "--detach", dir);
  selected(run({ dir }), 2);
  for (const fail of ["", "core", "consumer"]) {
    const result = run({ dir, dry: false, fail });
    assert.equal(result.status, fail ? 1 : 0, result.stdout + result.stderr);
    assert.match(result.stdout, /ran core/);
    assert.match(result.stdout, /ran consumer/);
  }
});

test("moving a file selects both workspaces and the original dependents", (t) => {
  const { git, commit, run } = fixture(t);
  commit("packages/core/source.ts", "source");
  git("mv", "packages/core/source.ts", "apps/other/source.ts");
  git("commit", "-qm", "move");
  selected(run(), 3);
  commit("apps/other/source.ts", "changed");
  const result = run({ dry: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No selected package has a test script/);
});

test("lockfile changes select dependents, shared inputs force full runs, and docs skip", (t) => {
  const { commit, run } = fixture(t);
  selected(run({ base: null }), 3);
  commit("pnpm-lock.yaml", lock({ leafVersion: "1.2.0" }));
  selected(run(), 2);
  for (const file of ["apps/play-guide.ts", "packages/shared/config.ts", "tsconfig.json"]) {
    commit(file, "{}");
    selected(run(), 3);
  }
  commit("README.md", "docs");
  const result = run({ dry: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No package tests needed/);
  assert.doesNotMatch(result.stdout, /ran core/);
});

test("a failed or partial listing cannot pass a scoped or full run", (t) => {
  const { root, commit, run } = fixture(t);
  commit("packages/core/source.ts", "source");
  const path = root + ":" + process.env.PATH;
  for (const [body, reason] of [
    ["echo listing-failed >&2; exit 3", /listing-failed/],
    ['echo "[{\\"path\\":\\"$PWD/packages/consumer\\"}]"', /Missing workspaces: .*packages\/core/],
    ["echo '[]'", /Missing workspaces/],
  ]) {
    writeFileSync(join(root, "pnpm"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    for (const base of ["HEAD^", null]) {
      const result = run({ path, base });
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, reason);
      assert.match(result.stderr, /node scripts\/ci-test-scope.mjs/);
    }
  }
});
