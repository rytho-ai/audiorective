import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, decide, filterArgs, importerFingerprints, lockfileImpact, parseLockfile } from "./ci-test-scope.mjs";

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
  assert.equal(classify("docs/daw.md"), "scoped");
  assert.equal(classify("README.md"), "scoped");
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
  assert.equal(decide(["packages/daw/src/a.ts", "docs/a.md"], unused).all, false);
  assert.equal(decide(["scripts/check-layers.mjs"], unused).all, false);
  assert.equal(decide(["scripts/check-layers.mjs", "package.json"], unused).all, true);
  assert.equal(decide(["scripts/tracking-coverage.mjs"], unused).all, true);
  const decision = decide(["pnpm-lock.yaml", "scripts/check-layers.mjs"], () => ({ base: lock(), head: lock({ leafVersion: "1.1.0" }) }));
  assert.deepEqual([decision.all, decision.lockDirs], [false, ["packages/core"]]);
  assert.equal(decide(["pnpm-lock.yaml"], () => ({ base: lock(), head: lock({ settings: "autoInstallPeers: false" }) })).all, true);
  assert.equal(decide(["pnpm-lock.yaml"], () => ({ base: lock(), head: lock() })).all, false);
});

test("the pnpm filter adds one dependents selection per affected directory", () => {
  assert.deepEqual(filterArgs("abc", ["packages/core", "apps/web"]), [
    "--filter",
    "...[abc]",
    "--filter",
    "...{./packages/core}",
    "--filter",
    "...{./apps/web}",
  ]);
});
