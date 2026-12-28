import { expect, test } from "vitest";
import { renderer, rate } from "../../mochi-fx/tests/render";
const create = await renderer(() => import("../src/processor.js"));
const tone = Float32Array.from({ length: rate / 2 }, (_, i) => 0.3 * Math.sin(i / 10));
test.each([0, 1, 2])("texture %i affects sound without leaking across channels, and bypass removes the delay", (mode) => {
  const { send, render } = create();
  const params = { tone: mode, air: 0.5, warm: 0.6, wow: 0.8, wear: 0.4, hiss: 0.3, mix: 1 };
  send(params);
  const { left, right } = render(tone);
  expect(left.every(Number.isFinite)).toBe(true);
  expect(left.some((v, i) => Math.abs(v - tone[i]) > 0.1)).toBe(true);
  expect(right.every((v) => v === 0)).toBe(true);
  send({ ...params, mix: 0 });
  const dry = render(tone).left;
  expect(dry.slice(rate / 4)).toEqual(tone.slice(rate / 4));
});
