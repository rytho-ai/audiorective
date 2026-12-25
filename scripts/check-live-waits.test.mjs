import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkLiveWaits, loadTests, pageWaits } from "./check-live-waits.mjs";

const LIVE = "const context = new AudioContext();\n";
const kinds = (code) => pageWaits(LIVE + code).map((w) => w.kind);
const problems = (code, limit) =>
  checkLiveWaits({ "packages/x/tests/a.test.ts": LIVE + code }, limit ? { "packages/x/tests/a.test.ts": limit } : {}).problems;

test("a wait computed from the audio clock is refused, whatever the list says", () => {
  const code = "await sleep((startTime - context.currentTime + 1.4) * 1000);";
  assert.deepEqual(kinds(code), ["derived"]);
  assert.match(problems(code, 1)[0], /a\.test\.ts:2 .*must not run on page time/);
});

test("fixed waits of 100 ms or more count, in every usual spelling", () => {
  assert.deepEqual(kinds("await sleep(700);\nawait wait(1_000);\nawait new Promise((r) => setTimeout(r, 300));"), ["fixed", "fixed", "fixed"]);
  assert.deepEqual(kinds("const later = (ms: number) => new Promise((r) => setTimeout(r, ms));\nawait later(250);"), ["fixed"]);
  assert.deepEqual(kinds("await Promise.race([take, sleep(150).then(() => null)]);"), ["fixed"]);
});

test("short waits, the audio clock, comments and tests without a live context pass", () => {
  assert.deepEqual(kinds("await sleep(40);\nawait played(context, 700);\n// it slept with sleep(700) before\nawait sleep(delay);"), []);
  assert.deepEqual(pageWaits("const context = new OfflineAudioContext(1, 1, 48000);\nawait sleep(700);"), []);
});

test("a reason on the line or alone above it exempts one wait; an empty reason does not", () => {
  assert.deepEqual(kinds("await sleep(300); // page time: the file read takes 250 ms"), []);
  assert.deepEqual(kinds("// page time: nothing may happen while stopped\nawait sleep(300);\nawait sleep(400);"), ["fixed"]);
  assert.deepEqual(kinds("await sleep(300); // page time:"), ["fixed"]);
});

test("a file may keep its listed waits, not add one; a count that fell has to be lowered", () => {
  assert.deepEqual(problems("await sleep(700);", 1), []);
  assert.match(problems("await sleep(700);\nawait sleep(700);", 1)[0], /has 2 fixed page waits .* 1 allowed \(lines 2, 3\)/);
  assert.match(problems("await sleep(700);")[0], /0 allowed/);
  assert.match(problems("await played(context, 700);", 1)[0], /--write/);
});

test("repository at HEAD is clean", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  assert.deepEqual(checkLiveWaits(loadTests(root), JSON.parse(readFileSync(join(root, "scripts/check-live-waits.allow.json"), "utf8"))).problems, []);
});
