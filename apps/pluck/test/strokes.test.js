import test from "node:test";
import assert from "node:assert/strict";
import { strokes } from "../src/spray.js";
test("a single swipe and small jitter do not leak", () => {
  const s = strokes();
  s.reset(0, 0);
  for (const x of [80, 160, 240, 236, 231, 240]) assert.equal(s.move(x, 100, 800), false);
});
test("two quick reversals leak on narrow and wide screens, a rest resets", () => {
  for (const width of [240, 1080]) {
    const s = strokes();
    s.reset(150, 0);
    assert.equal(s.move(60, 100, width), false);
    assert.equal(s.move(150, 200, width), false);
    assert.equal(s.move(60, 300, width), true);
    assert.equal(s.move(150, 900, width), false);
    assert.equal(s.move(60, 1000, width), false);
  }
});
