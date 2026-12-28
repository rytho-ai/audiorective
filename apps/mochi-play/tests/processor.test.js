import { expect, test } from "vitest";
import { patterns } from "../src/patterns";
import { renderer, rate } from "../../mochi-fx/tests/render";
const create = await renderer(() => import("../src/processor.js"));
const params = { bpm: 120, beats: 1, bend: 0, grain: 0.25, release: 0.1, mix: 1, echo: 0, tone: 1 };
test.each(["freeze", "repeat", "reverse"])("%s holds its original slice beyond a tape wrap, then returns to live input", (fx) => {
  const { send, render } = create();
  const beat = rate / 2;
  const ramp = Float32Array.from({ length: beat }, (_, i) => 0.1 + (0.4 * i) / beat);
  send({ preroll: [ramp, new Float32Array(beat)] });
  send({ ...params, fx, pulse: 1 });
  const { left, right } = render(new Float32Array(beat * 35));
  expect(left.every(Number.isFinite)).toBe(true);
  expect(right.every((v) => v === 0)).toBe(true);
  expect(left.at(-beat / 4)).toBeGreaterThan(0.09);
  if (fx !== "freeze") {
    const point = fx === "reverse" ? (3 * beat) / 4 - 1 : beat / 4;
    expect(left[beat / 4]).toBeCloseTo(ramp[point], 5);
    expect(left.at((-3 * beat) / 4)).toBeCloseTo(ramp[point], 5);
  }
  send({ ...params, fx: "" });
  expect(render(ramp).left.slice(512)).toEqual(ramp.slice(512));
});
test("pull changes the read speed but does not shift the live beat", () => {
  const { send, render } = create();
  const data = Float32Array.from({ length: rate / 2 }, (_, i) => Math.sin(i / 47));
  send({ ...params, fx: "", bend: 0.8 });
  expect(render(data).left.some((v, i) => Math.abs(v - data[i]) > 0.2)).toBe(true);
  send({ ...params, fx: "" });
  expect(render(data).left.slice(rate / 4)).toEqual(data.slice(rate / 4));
});

test.each([
  ["half speed", 0, 0.75, 0.375],
  ["stutter", 1, 0.8125, 0.0625],
  ["second half reversed", 2, 0.875, 0.125],
  ["tape stop", 3, 0.75, 0.46875],
])("%s reads the intended position every cycle", (_, index, at, expected) => {
  const { send, render } = create();
  const beat = rate / 2;
  send({ ...params, time: patterns.time[index] });
  const ramp = Float32Array.from({ length: beat * 3 }, (_, i) => i / (3 * beat));
  const { left, right } = render(ramp);
  for (let n = 0; n < 3; n++) expect(left[(n + at) * beat]).toBeCloseTo((n + expected) / 3, 5);
  expect(right.every((v) => v === 0)).toBe(true);
});
test("gain follows tempo and stacks with time, pads release on phase, bypass stays dry", () => {
  const { send, render } = create();
  const beat = rate / 2;
  const input = Float32Array.from({ length: beat }, (_, i) => 0.5 + (0.5 * i) / beat);
  const both = { ...params, level: patterns.level[1], time: patterns.time[0] };
  send(both);
  const { left } = render(input);
  expect(left[beat / 16]).toBeCloseTo(input[beat / 32], 4);
  expect(left[(3 * beat) / 16]).toBeCloseTo(0, 4);
  send({ ...both, fx: "reverse", pulse: 1 });
  render(input.slice(0, beat / 4));
  send(both);
  expect(render(input.slice(beat / 4)).left[beat / 16]).toBeCloseTo(input[(5 * beat) / 32], 4);
  send({ ...both, mix: 0 });
  expect(render(input).left).toEqual(input);
  send({ ...params, beats: 2, level: patterns.level[1] });
  expect(render(input).left[(3 * beat) / 16]).toBeCloseTo(input[(3 * beat) / 16], 4);
});
