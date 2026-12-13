import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSkill, parseSkill } from "./check-skill-shape.mjs";

const skill = (body, description = "Does a thing.") => `---\nname: demo\ndescription: ${description}\nlicense: MIT\n---\n\n${body}\n`;

test("a small skill passes", () => {
  assert.deepEqual(checkSkill("demo", skill("# Demo\n\nShort body.")), []);
});

test("more than the line limit fails at the first excess line", () => {
  const problems = checkSkill("demo", skill("a\n".repeat(30)), { maxLines: 20 });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 21);
  assert.match(problems[0].message, /lines; the limit is 20/);
});

test("a body over its byte budget fails at the body start", () => {
  const problems = checkSkill("demo", skill("x".repeat(50) + "\n" + "y".repeat(50) + "\n" + "z".repeat(50)), { bodyBytes: 100 });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 6);
  assert.match(problems[0].message, /body is \d+ bytes \(spaces collapsed\); the budget is 100/);
});

test("a body line over the character limit fails with its file line", () => {
  const problems = checkSkill("demo", skill(`fine\n${"word ".repeat(100)}`), { maxLineChars: 400 });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 8);
});

test("runs of spaces (prettier table padding) do not count", () => {
  const padded = `| a${" ".repeat(600)}| b |`;
  assert.deepEqual(checkSkill("demo", skill(padded)), []);
});

test("the description is exempt from the line limit but has its own limit", () => {
  const long = "word ".repeat(100).trim();
  assert.deepEqual(checkSkill("demo", skill("body", long)), []);
  const problems = checkSkill("demo", skill("body", "word ".repeat(300)));
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /description is \d+ characters; the limit is 1024/);
});

test("a folded description is read as one string", () => {
  const text = "---\nname: demo\ndescription: >\n  first line\n  second line\nlicense: MIT\n---\nbody\n";
  assert.equal(parseSkill(text).description, "first line second line");
  assert.equal(parseSkill(text).bodyStart, 8);
});

test("known skills use their own budgets", () => {
  assert.deepEqual(checkSkill("audiorective", skill("small")), []);
  assert.equal(checkSkill("unknown-skill", skill("x\n".repeat(7_000)), { maxLines: 10_000 }).length, 1);
});
