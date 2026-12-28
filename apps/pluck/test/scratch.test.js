import test from "node:test";
import assert from "node:assert/strict";
import { scratch } from "../src/scratch.js";

test("rapid reversals scratch in both directions and release resumes playback", () => {
  const rates = [];
  const player = { positionAt: () => 15, duration: 60, scrub: (rate) => rates.push(rate), cells: { playing: { value: true } } };
  const jog = scratch(player, { clientHeight: 500 }, { resume() {} });
  const hand = { target: 0 };
  jog.begin({ clientX: 200, clientY: 250 }, 400);
  for (const clientX of [80, 320, 80, 320]) {
    jog.move({ clientX, clientY: 250 }, hand);
    jog.tick(performance.now(), hand, 1, 400);
    assert.equal(hand.scratching, true);
  }
  jog.end(false);
  assert.deepEqual(
    rates.map((rate) => (rate === null ? null : Math.sign(rate))),
    [0, -1, 1, -1, 1, null],
  );
});
